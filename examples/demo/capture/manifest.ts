/**
 * Compacts what the captures wrote to `out/demo/footage/<clip>/` (`frames.json`, and for a lesson `events.json`) into
 * `data/footage.json`, which is committed: the list of frames with their times, and for each real lesson what the page
 * logged (cues with the phrase that fired each and its delay, steps, tool calls, the tutor's words). The PNG frames
 * themselves stay in `out/` and are rebuilt by the capture scripts. The scenes read this file, so they know the clip
 * times of real events without opening a frame.
 *
 *   node examples/demo/capture/manifest.ts
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const footage = fileURLToPath(new URL('../../../out/demo/footage/', import.meta.url));
const target = fileURLToPath(new URL('../data/footage.json', import.meta.url));

type RawEvent = { kind: string; at: number; [field: string]: unknown };
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const clips: Record<string, unknown> = {};
for (const name of readdirSync(footage).sort()) {
  if (!existsSync(`${footage}${name}/frames.json`)) continue;
  const { frames, ...notes } = read(`${footage}${name}/frames.json`) as {
    frames: { file: string; at: number }[];
    [note: string]: unknown;
  };
  const clip: Record<string, unknown> = {
    size: [1280, 800],
    frames: frames.map((f) => [f.file, f.at]),
    ...notes,
  };
  if (existsSync(`${footage}${name}/events.json`)) {
    const { events, transcript } = read(`${footage}${name}/events.json`) as {
      events: RawEvent[];
      transcript: { role: string; text: string }[];
    };
    const of = (kind: string) => events.filter((e) => e.kind === kind);
    clip.cues = of('cue')
      .filter((e) => e.status === 'fired')
      .map((e) => ({ at: e.at, verb: e.verb, args: e.args, reason: e.reason, delayMs: e.errorMs }));
    clip.steps = of('step').map((e) => ({ at: e.at, index: e.index, id: e.id }));
    clip.tools = of('tool').map((e) => ({ at: e.at, name: e.name, arguments: e.arguments }));
    clip.states = of('state').map((e) => ({ at: e.at, state: e.state }));
    clip.tutor = transcript
      .filter((l) => l.role === 'assistant')
      .map((l) => l.text.replace(/^Tutor/, '').trim())
      .join(' ');
  }
  clips[name] = clip;
}
writeFileSync(target, `${JSON.stringify({ clips })}\n`);
console.log(`${Object.keys(clips).join(', ')} -> ${target}`);
