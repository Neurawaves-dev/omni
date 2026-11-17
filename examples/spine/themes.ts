/**
 * The theme gallery scene (T15): one short scene, a label, a title, body text,
 * a formula, two shapes and a caption, that renders in any theme. Nothing in it
 * names a color, a font or an easing: every look comes from the active theme.
 * Its motion reads the theme's easing, durations and stagger, so the same
 * timeline moves differently under each one.
 *
 * Render one theme: pnpm omni render examples/spine/themes.ts --export clay -o out/clay.mp4
 * A still:          pnpm omni render examples/spine/themes.ts --export clay -o out/clay-%05d.png --frames 100-100
 * Every still:      node examples/spine/make-theme-stills.ts
 *
 * Expressions are TS functions, so render with --workers 1.
 */

import {
  type Composition,
  composition,
  type Easing,
  type ExprContext,
  ease,
  ellipse,
  expr,
  group,
  makeSpring,
  node,
  rect,
} from '@omni/core';
import { tex } from '@omni/math';
import { BUILTIN_THEME_IDS, themeBackdrop, themeOverlay, token } from '@omni/themes';
import '@omni/speech';
import { text } from '@omni/text';

export const WIDTH = 1920;
export const HEIGHT = 1080;
export const FPS = 30;
export const SECONDS = 4;
/** The frame the gallery stills are taken from: everything has settled, and the caption is on its sixth word. */
export const STILL_FRAME = 100;

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** 0 to 1: an entrance that starts at `start` seconds, lasts one of the theme's durations and follows its `enter` easing. */
function entrance(ctx: ExprContext, start: number, duration: 'fast' | 'base' | 'slow' = 'base'): number {
  const length = Math.max(0.05, num(ctx.theme[`motion.duration.${duration}`], 0.5));
  const easing = (ctx.theme['motion.easing.enter'] as Easing | undefined) ?? 'cubic-out';
  return ease(easing, clamp01((ctx.time - start) / length));
}

/** 0 to 1 and beyond: the theme's bouncy spring started at `start` seconds. */
function bounce(ctx: ExprContext, start: number): number {
  const p = ctx.theme['motion.spring.bouncy'] as { stiffness: number; damping: number; mass: number } | undefined;
  const spring = makeSpring({ stiffness: p?.stiffness ?? 200, damping: p?.damping ?? 20, mass: p?.mass ?? 1 });
  return spring.progress(Math.max(0, ctx.time - start));
}

const WORDS = ['Every', 'visual', 'lands', 'on', 'the', 'spoken', 'word.'];
const CAPTION = [{ dir: 'ltr', lines: [WORDS.map((w, i) => [i, w, 0])] }];

/** The gallery scene under the theme with this id. */
export function themeScene(themeId: string): Composition {
  return composition({
    id: `theme-${themeId}`,
    width: WIDTH,
    height: HEIGHT,
    fps: FPS,
    duration: SECONDS,
    seed: 15,
    theme: { id: themeId },
    children: [
      themeBackdrop({ width: WIDTH, height: HEIGHT }),
      text({
        id: 'label',
        text: expr((ctx) => String(ctx.theme['theme.name'] ?? '').toUpperCase()),
        style: 'label',
        fill: token('color.accent'),
        x: 140,
        y: 190,
        anchorX: 0,
        opacity: expr((ctx) => entrance(ctx, 0, 'fast')),
      }),
      text({
        id: 'title',
        text: 'Motion that fits any look',
        style: 'display',
        x: 140,
        y: 240,
        width: 980,
        height: 330,
        valign: 'bottom',
        fit: 'shrink',
        anchorX: 0,
        anchorY: 0,
        kinetic: expr((ctx) => ({
          by: 'word',
          from: { opacity: 0, y: 40 },
          stagger: Math.min(
            1,
            (num(ctx.theme['motion.stagger'], 0.08) / num(ctx.theme['motion.duration.base'], 0.5)) * 1.2,
          ),
          easing: ctx.theme['motion.easing.enter'] ?? 'cubic-out',
        })),
        progress: expr((ctx) => clamp01((ctx.time - 0.15) / Math.max(0.1, num(ctx.theme['motion.duration.slow'], 1)))),
      }),
      text({
        id: 'body',
        text: 'One scene, ten looks. Color, type, shape and motion all come from the theme.',
        style: 'body',
        fill: token('color.muted'),
        x: 140,
        y: 610,
        width: 980,
        anchorX: 0,
        anchorY: 0,
        opacity: expr((ctx) => entrance(ctx, 0.5)),
      }),
      group({
        id: 'card',
        x: 1500,
        y: 470,
        opacity: expr((ctx) => entrance(ctx, 0.3)),
        scale: expr((ctx) => 0.94 + 0.06 * entrance(ctx, 0.3)),
        children: [
          rect({
            id: 'panel',
            width: 640,
            height: 480,
            fill: token('color.surface'),
            stroke: token('color.grid'),
          }),
          tex({ id: 'formula', tex: 'e^{i\\pi} + 1 = 0', size: 76, y: -110 }),
          ellipse({
            id: 'dot',
            width: 120,
            height: 120,
            x: -150,
            y: 80,
            fill: token('color.accent'),
            scale: expr((ctx) => Math.max(0, bounce(ctx, 0.9))),
          }),
          rect({
            id: 'bar',
            width: 250,
            height: 120,
            x: 85,
            y: 80,
            fill: token('color.accent2'),
            stroke: token('color.ink'),
            scale: expr((ctx) => Math.max(0, bounce(ctx, 1.05))),
          }),
        ],
      }),
      node('captions', {
        id: 'caption',
        x: 960,
        y: 1000,
        captions: CAPTION as never,
        caption: 0,
        word: expr((ctx) => Math.max(-1, Math.min(5, Math.floor((ctx.time - 1.2) / 0.25)))),
      }),
      themeOverlay({ width: WIDTH, height: HEIGHT }),
    ],
  });
}

export const THEME_SCENES: Record<string, Composition> = Object.fromEntries(
  BUILTIN_THEME_IDS.map((id) => [id, themeScene(id)]),
);

// Named exports for `omni render --export <theme>`.
export const terminal = THEME_SCENES.terminal as Composition;
export const clay = THEME_SCENES.clay as Composition;
export const swiss = THEME_SCENES.swiss as Composition;
export const blueprint = THEME_SCENES.blueprint as Composition;
export const chalk = THEME_SCENES.chalk as Composition;
export const noir = THEME_SCENES.noir as Composition;
export const newsroom = THEME_SCENES.newsroom as Composition;
export const playful = THEME_SCENES.playful as Composition;
export const scientific = THEME_SCENES.scientific as Composition;
export const paper = THEME_SCENES.paper as Composition;

export default clay;
