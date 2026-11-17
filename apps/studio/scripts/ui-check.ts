/**
 * Drives the studio UI in one headless browser against `pnpm dev:fake` (the fake
 * model and the fake voice, on 127.0.0.1) and records what it sees: screenshots
 * under out/t23/, an axe-core pass over each page state, and a keyboard-only walk
 * with a check that every control shows a focus ring. Nothing here reaches a
 * real provider: the page can only talk to the origin it is given, and the
 * browser resolves no other host name.
 *
 *   pnpm -F @omni/studio dev:fake -- --password <p>      (in one terminal)
 *   node scripts/ui-check.ts --password <p> [--origin http://127.0.0.1:8788] [--out out/t23] [--only name,name]
 *
 * The scenarios are in scripts/ui/: pages.ts (sign-in, the shell, themes) and
 * lessons.ts (live lessons in both languages and every error state) and studio.ts (the studio canvas), library.ts and themes.ts (the render library and the theme gallery).
 * Exits 1 when a scenario fails or axe reports a serious or critical issue.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findChromium, gpuModes, launch, type Page } from '@omni/parity';
import { axeIssues, failures, ONLY, ORIGIN, OUT, report, say, scenarios, Ui } from './ui/harness.ts';
import './ui/pages.ts';
import './ui/lessons.ts';
import './ui/studio.ts';
import './ui/library.ts';
import './ui/themes.ts';

async function main(): Promise<void> {
  const mode = gpuModes().find((m) => m.id === 'swiftshader') ?? (gpuModes()[0] as ReturnType<typeof gpuModes>[number]);
  const profile = join(process.env.KIROCREW_SCRATCH ?? '/tmp', 'omni-ui-check-profile');
  const browser = await launch({
    binary: findChromium('/usr/lib/brave-browser/brave'),
    profile,
    // A fake microphone (a beep) that the page may use without asking: the check never needs a real one.
    flags: [...mode.flags, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    ...(mode.env === undefined ? {} : { env: mode.env }),
  });
  say(`browser ${browser.version} (${mode.id})`);
  try {
    for (const s of scenarios) {
      if (ONLY.length > 0 && !ONLY.includes(s.name)) continue;
      const pages: Page[] = [];
      try {
        await s.run(async (w, h, path = '/') => {
          const page = await browser.open(`${ORIGIN}${path}`, w, h);
          pages.push(page);
          return new Ui(page, w, h);
        }, browser);
        say(`done ${s.name}`);
      } catch (error) {
        failures.push(`${s.name}: ${(error as Error).message}`);
        say(`FAIL ${s.name}: ${(error as Error).message}`);
      } finally {
        for (const p of pages) await p.close().catch(() => undefined);
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(OUT, 'report.txt'), `${report.join('\n')}\n`);
  writeFileSync(join(OUT, 'axe.json'), `${JSON.stringify(axeIssues, null, 2)}\n`);
  console.log(failures.length === 0 ? 'ui-check: all scenarios passed' : `ui-check: ${failures.length} failure(s)`);
  process.exit(failures.length === 0 ? 0 : 1);
}

await main();
