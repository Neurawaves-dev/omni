/**
 * Golden tests for the second batch of gallery examples (T34b): data-story,
 * terminal-explainer, blueprint-system and sound-logo. Each has three golden
 * frame hashes in test/golden/gallery-<name>.json (rendered twice, the second
 * time in reverse order on a fresh renderer, so they cannot depend on the
 * order frames are drawn in), and a few checks of what the example promises.
 *
 * Re-record after looking at the frames: OMNI_UPDATE_GALLERY_B=1 pnpm -F @omni/examples test -- gallery-b
 */
import { fileURLToPath } from 'node:url';
import { type Composition, serialize } from '@omni/core';
import { loadScene } from '@omni/scene/node';
import { textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import dataStory, { DATA, GROWTH, SHARE_DROP } from '../gallery/data-story/scene.ts';
import terminal, {
  BEATS,
  COMMANDS,
  FINAL_LINE,
  SCROLL_LINES,
  SESSION_END,
  VISIBLE,
} from '../gallery/terminal-explainer/scene.ts';
import { environment, hashFrames, readGolden, writeGolden } from './golden.ts';

const UPDATE = process.env.OMNI_UPDATE_GALLERY_B === '1';
const dir = (name: string): string => fileURLToPath(new URL(`../gallery/${name}/`, import.meta.url));

beforeAll(async () => {
  await textReady();
});

/** Three frames per example, picked where something is moving. */
const FRAMES: Record<string, readonly number[]> = {
  'data-story': [120, 255, 396],
  'terminal-explainer': [100, 447, 700],
};

/** Hash the frames twice, the second time in reverse on a fresh renderer, and compare with the committed golden. */
async function expectGolden(name: string, scene: Composition): Promise<void> {
  const frames = FRAMES[name] as readonly number[];
  const first = await hashFrames(scene, frames, dir(name));
  const second = await hashFrames(scene, [...frames].reverse(), dir(name));
  expect(second).toEqual(first);
  if (UPDATE) {
    writeGolden(`gallery-${name}`, first);
    return;
  }
  const golden = readGolden(`gallery-${name}`);
  const recorded = JSON.stringify(golden.recordedWith);
  for (const frame of frames) {
    expect(
      first[String(frame)],
      `${name} frame ${frame} (recorded with ${recorded}, now ${JSON.stringify(environment())})`,
    ).toBe(golden.frames[String(frame)]);
  }
}

/** The JSON scene next to scene.ts compiles to the same IR as the TS scene. */
async function expectJsonMatches(name: string, scene: Composition): Promise<void> {
  const result = await loadScene(`${dir(name)}scene.json`);
  if (!result.ok) throw new Error(result.errors.map((e) => `${e.code} at ${e.path}: ${e.message}`).join('\n'));
  expect(JSON.parse(serialize(result.ir))).toEqual(JSON.parse(serialize(scene)));
}

describe('gallery/data-story', () => {
  it('is 22 s at 1080p30 in the newsroom theme', () => {
    expect(dataStory).toMatchObject({ width: 1920, height: 1080, fps: { num: 30, den: 1 }, durationFrames: 660 });
    expect(dataStory.theme).toEqual({ id: 'newsroom' });
  });

  it('reads trips.csv: eight years, bike trips 4.4 times up, the car share 16 points down', () => {
    expect(DATA).toHaveLength(8);
    expect(DATA.map((r) => r.year)).toEqual([2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]);
    expect(GROWTH.toFixed(1)).toBe('4.4');
    expect(SHARE_DROP).toBe(16);
  });

  it('prints as JSON that compiles to the same IR', async () => {
    await expectJsonMatches('data-story', dataStory);
  });

  it('matches the golden frame hashes', async () => {
    await expectGolden('data-story', dataStory);
  });
});

describe('gallery/terminal-explainer', () => {
  it('is 26 s at 1080p30 in the terminal theme, with the frame counter as its only expression', () => {
    expect(terminal).toMatchObject({
      width: 1920,
      height: 1080,
      fps: { num: 30, den: 1 },
      durationFrames: SESSION_END * 30,
    });
    expect(terminal.theme).toEqual({ id: 'terminal' });
    const exprs = Object.values(terminal.nodes).flatMap((n) =>
      Object.entries(n.props)
        .filter(([, v]) => typeof v === 'object' && v !== null && (v as { kind?: string }).kind === 'expr')
        .map(([k, v]) => `${n.id}.${k}=${(v as { src: string }).src}`),
    );
    expect(exprs).toEqual(['grain.phase=frame']);
  });

  it('types four commands whose lines fit the window, in order, with the keys strictly increasing', () => {
    expect(COMMANDS.map((c) => c.step)).toEqual([0, 1, 2, 3]);
    for (const cmd of COMMANDS) {
      expect(cmd.text.length + 2).toBeLessThanOrEqual(57);
      for (const line of cmd.output) expect(line.reduce((n, s) => n + s.text.length, 0)).toBeLessThanOrEqual(57);
    }
    for (const beat of BEATS) {
      expect(beat.keys.every((t, i) => i === 0 || t > (beat.keys[i - 1] as number))).toBe(true);
      expect(beat.enterAt).toBeGreaterThan(beat.keys[beat.keys.length - 1] as number);
    }
    expect(BEATS.map((b) => b.promptAt)).toEqual([...BEATS.map((b) => b.promptAt)].sort((a, b) => a - b));
  });

  it('scrolls once, and the last prompt then sits inside the visible lines', () => {
    expect(BEATS.filter((b) => b.scrollAt !== null)).toHaveLength(1);
    expect(FINAL_LINE - 1 - SCROLL_LINES).toBeLessThan(VISIBLE);
  });

  it('prints as JSON that compiles to the same IR', async () => {
    await expectJsonMatches('terminal-explainer', terminal);
  });

  it('matches the golden frame hashes', async () => {
    await expectGolden('terminal-explainer', terminal);
  });
});
