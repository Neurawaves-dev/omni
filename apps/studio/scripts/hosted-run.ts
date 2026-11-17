/**
 * T21d's real run, from the page's side: one headless browser with a fake microphone signs in to `pnpm dev:hosted`,
 * starts a hosted lesson on the platform's own model, lets the lesson open itself by typed input (the page sends
 * "Please begin the lesson."), and records what happens until the plan ends or the time is up: the tutor's words,
 * each cue with the phrase that fired it and how long after the phrase it fired, each `goto_step` call, the steps and
 * the agent's states. Then it ends the lesson as a user does, which settles the call in the studio's ledger.
 *
 *   node scripts/hosted-run.ts --password <p> [--origin http://127.0.0.1:8788] [--lang en|ar] [--topic triangle]
 *     [--seconds 100] [--out out/t21d]
 *
 * The browser resolves only 127.0.0.1 and the call's room host (`livekit.cloud`). A lesson of at most two minutes is
 * the budget this run is held to, so `--seconds` is capped at 110.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findChromium, gpuModes, launch } from '@omni/parity';
import { check, failures, login, ORIGIN, OUT, say, Ui } from './ui/harness.ts';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
};
const lang = opt('lang', 'en');
const topic = opt('topic', 'triangle');
const seconds = Math.min(110, Number(opt('seconds', '100')));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Event = { kind: string; session: number; page: number; [field: string]: unknown };

/** The `omni-lesson` lines the page logged (with `?debug`), parsed. */
const events = (log: readonly string[]): Event[] =>
  log
    .filter((l) => l.includes('omni-lesson '))
    .map((l) => {
      try {
        return JSON.parse(l.slice(l.indexOf('omni-lesson ') + 'omni-lesson '.length)) as Event;
      } catch {
        return null;
      }
    })
    .filter((e): e is Event => e !== null);

const percentile = (values: number[], p: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
};

async function main(): Promise<number> {
  const mode = gpuModes().find((m) => m.id === 'swiftshader') ?? (gpuModes()[0] as ReturnType<typeof gpuModes>[number]);
  const browser = await launch({
    binary: findChromium('/usr/lib/brave-browser/brave'),
    profile: join(process.env.KIROCREW_SCRATCH ?? '/tmp', 'omni-hosted-run-profile'),
    flags: [
      ...mode.flags,
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      // Only this machine and the call's room (LiveKit's own domain) resolve.
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE livekit.cloud, EXCLUDE *.livekit.cloud',
    ],
    ...(mode.env === undefined ? {} : { env: mode.env }),
  });
  say(`browser ${browser.version} (${mode.id}); lesson ${topic} in ${lang}, at most ${seconds} s`);
  const page = await browser.open(`${ORIGIN}/live?debug=1`, 1440, 900);
  const ui = new Ui(page, 1440, 900);
  let code = 0;
  try {
    await login(ui);
    await ui.see('.setup');
    const budget = () =>
      ui.page.evaluate<number>(`fetch('/api/budget').then((r) => r.json()).then((b) => b.user.spentUsd)`);
    const before = await budget();
    await ui.click(`.setup label:has(input[name="topic"][value="${topic}"])`);
    await ui.click(`.setup label:has(input[name="lang"][value="${lang}"])`);
    await ui.click('.setup label:has(input[name="engine"][value="hosted"])');
    const started = Date.now();
    await ui.click('.setup button[type=submit]');
    await ui.page
      .waitFor(`document.querySelector('.state-pill') !== null || document.querySelector('.notice') !== null`, 90_000)
      .catch(() => undefined);
    const problem = await ui.has('.notice');
    if (problem) {
      say(`the lesson did not start: ${(await ui.text('.notice')).replace(/\s+/g, ' ').slice(0, 300)}`);
      for (const line of ui.page.log.slice(-8)) say(`  page log: ${line.slice(0, 300)}`);
      failures.push('the lesson did not start');
    } else {
      say(`joined after ${((Date.now() - started) / 1000).toFixed(1)} s`);
      let shot = false;
      let quietSince: number | null = null;
      for (;;) {
        await sleep(1000);
        const elapsed = (Date.now() - started) / 1000;
        const ev = events(ui.page.log);
        const ended =
          ev.some((e) => e.kind === 'step' && e.id === 'end') ||
          ev.some((e) => e.kind === 'tool' && JSON.stringify(e.arguments).includes('end'));
        const ready = await ui.eval<boolean>(
          `document.querySelector('.state-pill')?.textContent?.includes('Ready') === true`,
        );
        if (!shot && ev.filter((e) => e.kind === 'cue').length >= 2) {
          await ui.shot(`hosted-${lang}-mid`);
          shot = true;
        }
        quietSince = ended && ready ? (quietSince ?? elapsed) : null;
        if (quietSince !== null && elapsed - quietSince >= 4) break;
        if (elapsed >= seconds) break;
        if (await ui.has('.notice')) {
          say(`a notice appeared: ${(await ui.text('.notice')).replace(/\s+/g, ' ').slice(0, 200)}`);
          break;
        }
      }
      await ui.shot(`hosted-${lang}-end`);
      const lines = await ui.eval<{ role: string; text: string }[]>(
        `[...document.querySelectorAll('.line[data-role]')].map((l) => ({ role: l.getAttribute('data-role'), text: l.textContent.trim().replace(/\\s+/g, ' ') }))`,
      );
      const cues = await ui.eval<number>(`document.querySelectorAll('.mark').length`);
      const ranFor = (Date.now() - started) / 1000;
      await ui.click('.end');
      await ui.see('.setup', 30_000);
      await sleep(1500);
      const after = await budget();
      const ev = events(ui.page.log);
      const fired = ev.filter((e) => e.kind === 'cue' && e.status === 'fired');
      const delays = fired.map((e) => Number(e.errorMs));
      const phrase = fired.filter((e) => String(e.reason).startsWith('phrase'));
      const summary = {
        lang,
        topic,
        ranSeconds: Math.round(ranFor * 10) / 10,
        spentUsd: Math.round((after - before) * 1e6) / 1e6,
        transcript: lines,
        steps: ev.filter((e) => e.kind === 'step').map((e) => ({ session: e.session, index: e.index, id: e.id })),
        toolCalls: ev
          .filter((e) => e.kind === 'tool')
          .map((e) => ({ session: e.session, name: e.name, arguments: e.arguments, error: e.error ?? null })),
        cues: fired.map((e) => ({
          session: e.session,
          verb: e.verb,
          args: e.args,
          reason: e.reason,
          delayMs: e.errorMs,
        })),
        cueCounts: {
          fired: fired.length,
          byPhrase: phrase.length,
          atStepEnd: fired.length - phrase.length,
          marks: cues,
        },
        cueDelayMs: {
          n: delays.length,
          p50: percentile(delays, 50),
          p95: percentile(delays, 95),
          max: percentile(delays, 100),
        },
        states: ev.filter((e) => e.kind === 'state').map((e) => `${e.session}:${e.state}`),
        firstText: ev.find((e) => e.kind === 'transcript')?.session ?? null,
        chunks: ev.filter((e) => e.kind === 'transcript').map((e) => [e.session, e.length]),
        problems: ui.problems(),
      };
      writeFileSync(join(OUT, `hosted-run-${lang}.json`), `${JSON.stringify(summary, null, 2)}\n`);
      say(`wrote ${join(OUT, `hosted-run-${lang}.json`)}`);
      say(
        `${summary.cueCounts.fired} visuals fired (${summary.cueCounts.byPhrase} by phrase, ${summary.cueCounts.atStepEnd} at a step end), ${summary.toolCalls.length} tool calls, delay after the phrase p50 ${summary.cueDelayMs.p50} ms, p95 ${summary.cueDelayMs.p95} ms; ${summary.ranSeconds} s, studio ledger $${summary.spentUsd}`,
      );
      check(
        summary.cueCounts.fired >= 3,
        `at least three visuals fired from phrases or step ends (${summary.cueCounts.fired})`,
      );
      check(
        summary.toolCalls.some((t) => t.name === 'goto_step'),
        'at least one goto_step call',
      );
    }
  } catch (error) {
    say(`FAIL: ${(error as Error).message}`);
    for (const line of ui.page.log.slice(-10)) say(`  page log: ${line.slice(0, 300)}`);
    failures.push((error as Error).message);
  } finally {
    await page.close().catch(() => undefined);
    await browser.close();
  }
  if (failures.length > 0) code = 1;
  return code;
}

process.exit(await main());
