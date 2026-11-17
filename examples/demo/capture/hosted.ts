/**
 * Captures one real hosted lesson for the demo (T35b): a numbered PNG clip of the studio's live page, taken by one
 * headless browser on `pnpm -F @omni/studio dev:hosted` (127.0.0.1) whose Worker mints the session through the
 * hosted-engine adapter, also on 127.0.0.1. The page then joins the platform's call room, which is the one place
 * the browser may go beyond this machine (the room's own domain, never shown on screen). It opens the lesson the way
 * a person does (topic, language, engine, Start) with a fake microphone, types the opening line like the page does,
 * and takes a frame as fast as the page allows until the lesson ends or `--seconds` runs out (at most 100).
 *
 * Next to the frames it writes `frames.json` (the time of each frame) and `events.json`: every `omni-lesson` line the
 * page logged (cues with the phrase that fired them, steps, tool calls, states, transcript chunks), each stamped with
 * the clip time at which it was first seen, so a scene can say what really happened and when.
 *
 *   DEMO_STUDIO_PASSWORD=<judge password> node examples/demo/capture/hosted.ts --lang en|ar [--topic triangle] [--seconds 100]
 *
 * The call costs money by the minute (about USD 0.035): it is the demo's budgeted real call, run once per language.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Clip, Driver, FRAME, ORIGIN, openBrowser, signIn, sleep } from './drive.ts';

const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
};
const lang = opt('lang', 'en');
const topic = opt('topic', 'triangle');
const seconds = Math.min(100, Number(opt('seconds', '100')));
const password = process.env.DEMO_STUDIO_PASSWORD ?? '';
if (password === '') throw new Error('Set DEMO_STUDIO_PASSWORD to the judge password printed by dev:hosted.');
if (lang !== 'en' && lang !== 'ar') throw new Error('--lang is en or ar.');
const out = fileURLToPath(new URL(`../../../out/demo/footage/hosted-${lang}/`, import.meta.url));
const scratch = process.env.KIROCREW_SCRATCH ?? '/tmp';

type Event = { kind: string; [field: string]: unknown };
/** The `omni-lesson` lines the page logged (with `?debug`), parsed. */
const lessonEvents = (log: readonly string[]): Event[] =>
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

const browser = await openBrowser({
  profile: `${scratch}/demo-hosted-profile`,
  // Only this machine and the call's room (its own domain) resolve.
  rooms: ['livekit.cloud', '*.livekit.cloud'],
});
let code = 0;
const page = await browser.open(`${ORIGIN}/live?debug=1`, FRAME.width, FRAME.height);
const d = new Driver(page);
const clip = new Clip(out);
try {
  await signIn(d, password);
  await d.see('.setup');
  await d.eval(`document.documentElement.style.zoom = '0.8', true`);
  await sleep(400);
  const budget = () => d.eval<number>(`fetch('/api/budget').then((r) => r.json()).then((b) => b.user.spentUsd)`);
  const before = await budget();
  clip.notes.lang = lang;
  clip.notes.topic = topic;
  clip.start();
  const marks: Record<string, number> = {};
  // The setup, as a person fills it in: a frame after each choice.
  await clip.shot(d, 'setup');
  await d.click(`.setup label:has(input[name="topic"][value="${topic}"])`);
  await sleep(250);
  await clip.shot(d, 'setup');
  await d.click(`.setup label:has(input[name="lang"][value="${lang}"])`);
  await sleep(350);
  await clip.shot(d, 'setup');
  await d.click('.setup label:has(input[name="engine"][value="hosted"])');
  await sleep(250);
  await clip.shot(d, 'setup');
  await clip.shot(d, 'setup');
  marks.start = clip.now();
  await d.click('.setup button[type=submit]');
  await clip.shot(d, 'joining');

  // Frames as fast as the page allows, until the lesson has ended, a notice appears, or the time is up.
  let seen = 0;
  const events: (Event & { at: number })[] = [];
  let quietSince: number | null = null;
  let problem = '';
  for (;;) {
    await clip.shot(d, 'lesson');
    const now = clip.now();
    const fresh = lessonEvents(page.log);
    for (const e of fresh.slice(seen)) events.push({ ...e, at: Math.round(now * 1000) / 1000 });
    seen = fresh.length;
    const ended = fresh.some(
      (e) =>
        (e.kind === 'step' && e.id === 'end') || (e.kind === 'tool' && JSON.stringify(e.arguments).includes('end')),
    );
    // The state attribute, not the label: an Arabic lesson's label is in Arabic.
    const ready = await d.eval<boolean>(`document.querySelector('.state-pill')?.dataset.state === 'idle'`);
    quietSince = ended && ready ? (quietSince ?? now) : null;
    if (quietSince !== null && now - quietSince >= 3) break;
    if (now - marks.start >= seconds) break;
    if (await d.has('.notice')) {
      problem = (await d.text('.notice')).replace(/\s+/g, ' ').slice(0, 200);
      break;
    }
  }
  marks.end = clip.now();
  const transcript = await d.eval<{ role: string; text: string }[]>(
    `[...document.querySelectorAll('.line[data-role]')].map((l) => ({ role: l.getAttribute('data-role'), text: l.textContent.trim().replace(/\\s+/g, ' ') }))`,
  );
  const ranFor = marks.end - marks.start;
  // End the lesson as a person does, which settles the call in the studio's ledger.
  await d.click('.end');
  await d.see('.setup', 30_000);
  await sleep(1500);
  const after = await budget();
  clip.notes.marks = marks;
  clip.notes.ranSeconds = Math.round(ranFor * 10) / 10;
  clip.notes.studioLedgerUsd = Math.round((after - before) * 1e6) / 1e6;
  clip.notes.problem = problem;
  clip.save();
  writeFileSync(join(out, 'events.json'), `${JSON.stringify({ events, transcript }, null, 1)}\n`);
  const cues = events.filter((e) => e.kind === 'cue' && e.status === 'fired');
  console.log(
    `hosted-${lang}: ${clip.frames.length} frames, ${ranFor.toFixed(1)} s, ${cues.length} cues fired, ledger $${clip.notes.studioLedgerUsd}${problem === '' ? '' : `, NOTICE: ${problem}`}`,
  );
  if (problem !== '') code = 1;
} catch (error) {
  console.log(`FAIL: ${(error as Error).message}`);
  for (const line of page.log.slice(-8)) console.log(`  page log: ${line.slice(0, 240)}`);
  code = 1;
  clip.save();
} finally {
  await page.close().catch(() => undefined);
  await browser.close();
}
process.exit(code);
