/**
 * The boards: what each topic draws on the canvas, in the colors of the active
 * theme. Hidden parts start at opacity 0 or an untrimmed stroke, and the tutor's
 * cues reveal them. Arabic boards write their numbers in Arabic-Indic digits, as
 * the Arabic gallery piece does. This file needs the drawing packages, so the page
 * loads it only when a lesson starts.
 */
import { type Composition, composition, ellipse, path, rect } from '@omni/core';
import { text } from '@omni/text/browser';
import type { ThemeColors } from '../theme.ts';
import { digits } from './strings.ts';
import { H, type Lang, W } from './topics.ts';

type Board = (c: ThemeColors, lang: Lang, title: string) => Composition;

const base = (id: string, c: ThemeColors, children: ReturnType<typeof rect>[]): Composition =>
  composition({
    id,
    width: W,
    height: H,
    fps: 30,
    duration: 1,
    children: [rect({ id: 'bg', x: W / 2, y: H / 2, width: W, height: H, fill: c.surface }), ...children],
  });

const heading = (c: ThemeColors, title: string) =>
  text({ id: 'title', x: W / 2, y: 82, text: title, size: 54, fill: c.ink });

const triangle: Board = (c, lang, title) =>
  base('triangle', c, [
    heading(c, title),
    path({
      id: 'tri',
      d: 'M 340 590 L 940 590 L 640 250 Z',
      stroke: c.ink,
      strokeWidth: 7,
      strokeJoin: 'round',
      fill: null,
      trimEnd: 0,
    }),
    path({ id: 'base', d: 'M 340 590 L 940 590', stroke: c.accent, strokeWidth: 12, strokeCap: 'round', opacity: 0 }),
    path({
      id: 'height',
      d: 'M 640 590 L 640 250',
      stroke: c.accent2,
      strokeWidth: 7,
      dash: [16, 12],
      trimEnd: 0,
      opacity: 0,
    }),
    text({
      id: 'formula',
      x: W / 2,
      y: 668,
      text: lang === 'ar' ? 'المساحة = ½ × القاعدة × الارتفاع' : 'A = ½ × base × height',
      size: 46,
      fill: c.accent,
      opacity: 0,
    }),
  ]);

const fractions: Board = (c, lang, title) => {
  const rows = [250, 400, 550] as const;
  const bar = (n: number, y: number) =>
    rect({
      id: `bar-${n}`,
      x: 640,
      y,
      width: 800,
      height: 90,
      radius: 14,
      fill: null,
      stroke: c.muted,
      strokeWidth: 4,
    });
  const fill = (n: number, y: number, parts: number, color: string) =>
    rect({
      id: `fill-${n}`,
      x: 240 + (parts * 100) / 2,
      y,
      width: parts * 100,
      height: 90,
      radius: [14, 0, 0, 14],
      fill: color,
      opacity: 0,
    });
  const ticks = rows
    .flatMap((y) => [1, 2, 3, 4, 5, 6, 7].map((i) => `M ${240 + i * 100} ${y - 45} V ${y + 45}`))
    .join(' ');
  const label = (n: number, y: number, words: string) =>
    text({ id: `label-${n}`, x: 150, y, text: words, size: 52, fill: c.ink, opacity: 0 });
  return base('fractions', c, [
    heading(c, title),
    bar(1, rows[0]),
    bar(2, rows[1]),
    bar(3, rows[2]),
    fill(1, rows[0], 4, c.accent),
    fill(2, rows[1], 2, c.accent2),
    fill(3, rows[2], 6, c.accent),
    path({ id: 'ticks', d: ticks, stroke: c.muted, strokeWidth: 2 }),
    label(1, rows[0], digits('1/2', lang)),
    label(2, rows[1], digits('1/4', lang)),
    label(3, rows[2], digits('3/4', lang)),
    text({ id: 'plus', x: 1130, y: 325, text: '+', size: 64, fill: c.ink, opacity: 0 }),
    text({ id: 'equals', x: 1130, y: 475, text: '=', size: 64, fill: c.ink, opacity: 0 }),
  ]);
};

const speed: Board = (c, lang, title) => {
  const ar = lang === 'ar';
  return base('speed', c, [
    heading(c, title),
    path({ id: 'road', d: 'M 200 400 H 1080', stroke: c.ink, strokeWidth: 10, strokeCap: 'round' }),
    ellipse({ id: 'finish', x: 1080, y: 400, width: 44, height: 44, fill: c.accent2, opacity: 0 }),
    text({ id: 'finish-label', x: 1080, y: 340, text: ar ? 'النهاية' : 'finish', size: 36, fill: c.ink, opacity: 0 }),
    ellipse({ id: 'car', x: 200, y: 400, width: 70, height: 70, fill: c.accent, opacity: 0 }),
    path({
      id: 'distance',
      d: 'M 200 480 H 1080',
      stroke: c.accent2,
      strokeWidth: 7,
      strokeCap: 'round',
      trimEnd: 0,
      opacity: 0,
    }),
    text({
      id: 'distance-label',
      x: 640,
      y: 540,
      text: ar ? 'المسافة: ١٢٠ كم' : 'distance: 120 km',
      size: 42,
      fill: c.ink,
      opacity: 0,
    }),
    text({
      id: 'time-label',
      x: 640,
      y: 250,
      text: ar ? 'الزمن: ساعتان' : 'time: 2 hours',
      size: 42,
      fill: c.ink,
      opacity: 0,
    }),
    text({
      id: 'formula',
      x: W / 2,
      y: 650,
      text: ar ? 'السرعة = المسافة ÷ الزمن' : 'speed = distance ÷ time',
      size: 46,
      fill: c.accent,
      opacity: 0,
    }),
  ]);
};

const BOARDS: Record<string, Board> = { triangle, fractions, speed };

/** The board of a topic, in the given colors and language. */
export const boardFor = (id: string, c: ThemeColors, lang: Lang, title: string): Composition =>
  (BOARDS[id] ?? triangle)(c, lang, title);
