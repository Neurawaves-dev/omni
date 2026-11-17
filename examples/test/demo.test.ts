/**
 * Checks of the demo film's sources (T35b): the brief passes `omni brief check`, the storyboard agrees with the
 * timeline and with the narration, the film's length is inside the budget, the agent-loop scene's draft fails with the
 * two problems the film shows and its fixed card passes, the footage manifest holds what the real calls measured, and
 * no file names the voice company. Where the captured footage is on disk (`out/demo/`, not committed) every scene also
 * passes `omni check`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEAD, narrationData, schedule, TAIL, UNITS, unitDuration } from '../demo/timeline.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const demo = `${root}examples/demo/`;
const omni = `${root}packages/agent/bin/omni.ts`;

/** Run an `omni` command in the repository and return what it printed and its exit code. */
function cli(args: string[]): { text: string; status: number } {
  const run = spawnSync(process.execPath, [omni, ...args], { cwd: root, encoding: 'utf8' });
  return { text: `${run.stdout}${run.stderr}`, status: run.status ?? -1 };
}

type StoryScene = {
  id: string;
  duration: number;
  scene?: string;
  anchors: { kind: string; ref: string }[];
};
const storyboard = JSON.parse(readFileSync(`${demo}storyboard.json`, 'utf8')) as {
  format: { durationSeconds: number };
  scenes: StoryScene[];
};

describe('the demo film (T35b)', () => {
  it('has a brief with all nine layers', () => {
    const run = cli(['brief', 'check', 'examples/demo/brief.json']);
    expect(run.status, run.text).toBe(0);
  });

  it('is inside the length the owner set: 150 to 175 seconds, never over 3 minutes', () => {
    const { total } = schedule();
    expect(total).toBeGreaterThanOrEqual(150);
    expect(total).toBeLessThanOrEqual(175);
    expect(total).toBeLessThan(180);
    expect(storyboard.scenes.reduce((sum, s) => sum + s.duration, 0)).toBeCloseTo(total, 1);
  });

  it('gives every scene its narration plus the lead and the tail', () => {
    for (const { id } of UNITS) {
      expect(unitDuration(id), id).toBeGreaterThanOrEqual(LEAD + narrationData(id).duration + TAIL - 1e-9);
    }
  });

  it('lists the timeline scenes, in order, in the storyboard, each with a scene module', () => {
    expect(storyboard.scenes.map((s) => s.id)).toEqual(UNITS.map((u) => u.id));
    for (const s of storyboard.scenes) {
      expect(s.duration, s.id).toBeCloseTo(unitDuration(s.id as (typeof UNITS)[number]['id']), 1);
      expect(s.scene, s.id).toBe(`scenes/${s.id}.ts`);
      expect(existsSync(`${demo}${s.scene}`), s.id).toBe(true);
    }
  });

  it('pins every storyboard cue to a cue the narration has, and every script cue to a narrated one', () => {
    for (const s of storyboard.scenes) {
      const narrated = new Set(
        (
          JSON.parse(readFileSync(`${demo}data/narration/${s.id}.json`, 'utf8')) as { cues: { args: string[] }[] }
        ).cues.map((c) => c.args[0]),
      );
      for (const a of s.anchors.filter((x) => x.kind === 'cue'))
        expect(narrated.has(a.ref), `${s.id}: ${a.ref}`).toBe(true);
      const script = readFileSync(`${demo}scripts/${s.id}.txt`, 'utf8');
      for (const m of script.matchAll(/\{show ([\w-]+)[^}]*\}/g))
        expect(narrated.has(m[1]), `${s.id}: ${m[1]}`).toBe(true);
    }
  });

  it('shows the loop scene a draft that fails with two layout problems, and a fixed card that passes', () => {
    const draft = cli(['check', 'examples/demo/loop/draft.ts']);
    expect(draft.status).toBe(1);
    expect(draft.text).toContain('OMNI_LAYOUT_UNSAFE');
    expect(draft.text).toContain('OMNI_LAYOUT_OVERLAP');
    const fixed = cli(['check', 'examples/demo/loop/fixed.ts']);
    expect(fixed.status, fixed.text).toBe(0);
  });

  it('pastes into the terminal scene what the commands really printed', () => {
    const { commands } = JSON.parse(readFileSync(`${demo}data/terminal.json`, 'utf8')) as {
      commands: { shown: string; exit: number; lines: string[] }[];
    };
    const named = (start: string) => commands.find((c) => c.shown.startsWith(start));
    expect(named('omni check loop/draft.ts')?.exit).toBe(1);
    expect(named('omni check loop/draft.ts')?.lines.join('\n')).toContain('2 errors');
    expect(named('omni check loop/fixed.ts')?.exit).toBe(0);
    expect(named('omni sheet')?.exit).toBe(0);
    expect(named('omni inspect')?.lines[0]).toContain('demo-loop-fixed');
    expect(named('omni render')?.lines.join('\n')).toContain('480 frames');
  });

  it('holds what the two real lessons measured', () => {
    const { clips } = JSON.parse(readFileSync(`${demo}data/footage.json`, 'utf8')) as {
      clips: Record<
        string,
        {
          studioLedgerUsd?: number;
          ranSeconds?: number;
          cues?: { verb: string; reason: string; delayMs: number }[];
        }
      >;
    };
    for (const lang of ['en', 'ar']) {
      const lesson = clips[`hosted-${lang}`];
      expect(lesson, lang).toBeDefined();
      // The capture checks its 100 s limit after each frame, so a call that reaches the limit stops one frame later.
      // The T35c Arabic capture did: it waited for the English "Ready" label, which an Arabic lesson no longer shows.
      expect(lesson?.ranSeconds ?? 0, lang).toBeLessThanOrEqual(100.5);
      expect(lesson?.studioLedgerUsd ?? 1, lang).toBeLessThan(0.06);
      const byPhrase = (lesson?.cues ?? []).filter((c) => c.reason.startsWith('phrase'));
      expect(byPhrase.length, lang).toBeGreaterThanOrEqual(2);
      for (const c of byPhrase) expect(c.delayMs, `${lang} ${c.verb}`).toBeLessThan(150);
    }
    expect((clips['hosted-ar']?.cues ?? []).filter((c) => c.reason.startsWith('phrase')).length).toBe(5);
  });

  it('names no company behind the voices, in any source, script or data file', () => {
    // The pattern is assembled so that this file does not name it either.
    const pattern = new RegExp(
      `${['fi', 'sh'].join('')} ?${['au', 'dio'].join('')}|api\\.${['fi', 'sh'].join('')}|${['fi', 'sh'].join('')}\\.${['au', 'dio'].join('')}`,
      'i',
    );
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? walk(path) : [path];
      });
    const files = walk(demo).filter((f) => /\.(ts|json|txt|md)$/.test(f));
    expect(files.length).toBeGreaterThan(40);
    for (const file of files) expect(pattern.test(readFileSync(file, 'utf8')), file).toBe(false);
  });
});

/** Every scene passes `omni check` once the captured footage and gallery stills are on disk. */
const captured =
  existsSync(`${root}out/demo/footage/hosted-ar/frames.json`) && existsSync(`${root}out/demo/gallery/quadratic.png`);
describe.skipIf(!captured)('the demo scenes, with the captured footage on disk', () => {
  for (const { id } of UNITS) {
    it(`omni check passes on ${id}`, () => {
      const run = cli(['check', `examples/demo/scenes/${id}.ts`]);
      expect(run.status, run.text).toBe(0);
    });
  }
  it('omni check passes on the audio-only composition', () => {
    const run = cli(['check', 'examples/demo/audio.ts']);
    expect(run.status, run.text).toBe(0);
  });
});
