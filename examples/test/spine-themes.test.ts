/**
 * Golden test for the theme gallery scene examples/spine/themes.ts: under two
 * themes (clay and terminal) the sampled frames hash to the committed values
 * and a second render (fresh renderer, frames in reverse order) is
 * byte-identical (P1). Under all ten themes the scene evaluates, uses the
 * theme's own colors and fonts, and no two themes draw the same frame.
 */
import { fileURLToPath } from 'node:url';
import { evaluate } from '@omni/core';
import { type TextOpData, textReady } from '@omni/text';
import { getTheme } from '@omni/themes';
import { beforeAll, describe, expect, it } from 'vitest';
import { FPS, HEIGHT, SECONDS, STILL_FRAME, THEME_SCENES, themeScene, WIDTH } from '../spine/themes.ts';
import { environment, GOLDEN_THEMES, hashFrames, readGolden, THEME_FRAMES } from './golden.ts';

const SPINE = fileURLToPath(new URL('../spine/', import.meta.url));

beforeAll(async () => {
  await textReady();
});

describe('reference scene spine/themes', () => {
  it('is 4 s at 1080p30, and its still frame is one of the sampled frames', () => {
    const scene = themeScene('clay');
    expect(scene).toMatchObject({
      width: WIDTH,
      height: HEIGHT,
      fps: { num: FPS, den: 1 },
      durationFrames: SECONDS * FPS,
    });
    expect(THEME_FRAMES).toContain(STILL_FRAME);
    expect(scene.theme).toEqual({ id: 'clay' });
  });

  it.each(GOLDEN_THEMES)('matches the golden frame hashes under %s, and renders them identically twice', async (id) => {
    const golden = readGolden(`spine-themes-${id}`);
    const scene = themeScene(id);
    const first = await hashFrames(scene, THEME_FRAMES, SPINE);
    const second = await hashFrames(scene, [...THEME_FRAMES].reverse(), SPINE);
    expect(second).toEqual(first);
    const recorded = JSON.stringify(golden.recordedWith);
    const now = JSON.stringify(environment());
    for (const frame of THEME_FRAMES) {
      expect(first[String(frame)], `frame ${frame} (recorded with ${recorded}, now ${now})`).toBe(
        golden.frames[String(frame)],
      );
    }
  });

  it('draws the two golden themes differently at every sampled frame past the first', () => {
    const clay = readGolden('spine-themes-clay').frames;
    const terminal = readGolden('spine-themes-terminal').frames;
    for (const frame of THEME_FRAMES) expect(clay[String(frame)]).not.toBe(terminal[String(frame)]);
  });
});

describe('the gallery scene in every theme', () => {
  const textOp = (id: string, node: string): TextOpData => {
    const op = evaluate(THEME_SCENES[id] as never, STILL_FRAME / FPS).ops.find(
      (o) => o.id === node && o.op === 'custom',
    );
    return (op as unknown as { data: TextOpData }).data;
  };

  it.each(Object.keys(THEME_SCENES))('%s sets its text in its own display and body families', (id) => {
    const theme = getTheme(id);
    const title = textOp(id, 'title');
    const body = textOp(id, 'body');
    expect(title.spec.spans[0]?.style.families[0]).toBe(theme.type.families.display);
    expect(body.spec.spans[0]?.style.families[0]).toBe(theme.type.families.body);
    expect(title.overflow).toBe(false);
  });

  it('draws ten different stills', () => {
    const stills = Object.keys(THEME_SCENES).map((id) =>
      JSON.stringify(evaluate(THEME_SCENES[id] as never, STILL_FRAME / FPS).ops),
    );
    expect(new Set(stills).size).toBe(10);
  });
});
