/**
 * Data story (T34b): an animated bar and line chart built from a small CSV
 * (trips.csv, invented figures, labeled as illustrative on screen), in the
 * newsroom theme. Layout places the headline block, the chart card, the key
 * figures and the footer by relation and by container; vector draws the
 * gridlines, the car-share line (drawn segment by segment, each dot landing
 * as the line reaches it) and the focus rule. Every color, font and easing
 * comes from the theme.
 *
 * 22 s at 1080p30. Nothing reads a clock and nothing is random.
 * Render: pnpm omni render examples/gallery/data-story/scene.ts -o out/gallery/data-story.mp4 --workers 1
 */
import { readFileSync } from 'node:fs';
import { composition, type Easing, ellipse, group, keyframes, type NodeSpec, path, rect, tween } from '@omni/core';
import { column, row } from '@omni/layout';
import { text } from '@omni/text';
import { getTheme, tokensOf } from '@omni/themes';

// ----------------------------------------------------------------------------
// The theme, read once: tokens are plain values here, so the scene has no
// expressions and prints as JSON.
// ----------------------------------------------------------------------------
const T = tokensOf(getTheme('newsroom'));
const C = {
  bg: T['color.bg'] as string,
  surface: T['color.surface'] as string,
  ink: T['color.ink'] as string,
  muted: T['color.muted'] as string,
  accent: T['color.accent'] as string,
  gold: T['color.accent2'] as string,
  grid: T['color.grid'] as string,
};
const ENTER = T['motion.easing.enter'] as Easing;
const MOVE = T['motion.easing.move'] as Easing;
const EMPHASIS = T['motion.easing.emphasis'] as Easing;
const DUR = {
  fast: T['motion.duration.fast'] as number,
  base: T['motion.duration.base'] as number,
  slow: T['motion.duration.slow'] as number,
};
const STAGGER = T['motion.stagger'] as number;

/** Opaque color with an alpha, as `#rrggbbaa`. */
const withAlpha = (hex: string, a: number): string =>
  `${hex}${Math.round(a * 255)
    .toString(16)
    .padStart(2, '0')}`;

// ----------------------------------------------------------------------------
// The data
// ----------------------------------------------------------------------------
export type Row = { year: number; trips: number; car: number };

/** Parse trips.csv: the header row names the columns, `#` lines are comments. */
export function parseCsv(source: string): Row[] {
  const lines = source
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
  const head = (lines[0] ?? '').split(',');
  const col = (name: string): number => head.indexOf(name);
  return lines.slice(1).map((line) => {
    const cells = line.split(',');
    return {
      year: Number(cells[col('year')]),
      trips: Number(cells[col('bike_trips_millions')]),
      car: Number(cells[col('car_share_percent')]),
    };
  });
}

export const DATA = parseCsv(readFileSync(new URL('./trips.csv', import.meta.url), 'utf8'));
const FIRST = DATA[0] as Row;
const LAST = DATA[DATA.length - 1] as Row;
const FOCUS = DATA.findIndex((r) => r.year === 2020);
/** Bike trips of the last year as a multiple of the first, and the car share change in points. */
export const GROWTH = LAST.trips / FIRST.trips;
export const SHARE_DROP = FIRST.car - LAST.car;
const JUMP = Math.round(((DATA[FOCUS] as Row).trips / (DATA[FOCUS - 1] as Row).trips - 1) * 100);

// ----------------------------------------------------------------------------
// Geometry. The chart group sits at the center of the card, so its children
// use card-centered coordinates.
// ----------------------------------------------------------------------------
const W = 1920;
const H = 1080;
const CARD_W = 1234;
const CARD_H = 700;
const PANEL_W = 454;

const PLOT_LEFT = -527;
const PLOT_RIGHT = 573;
const BASE = 272; // y of the zero line
const SLOT = (PLOT_RIGHT - PLOT_LEFT) / DATA.length;
const BAR_W = 84;
const PX_PER_MILLION = 58; // bars use the lower part of the plot, the line the band above
const LINE_FLOOR = 395; // heights above the zero line
const LINE_CEIL = 505;
const CAR_MIN = LAST.car;
const CAR_MAX = FIRST.car;

const slotX = (i: number): number => PLOT_LEFT + (i + 0.5) * SLOT;
const barH = (r: Row): number => r.trips * PX_PER_MILLION;
const carY = (r: Row): number =>
  BASE - (LINE_FLOOR + ((r.car - CAR_MIN) / (CAR_MAX - CAR_MIN)) * (LINE_CEIL - LINE_FLOOR));

// ----------------------------------------------------------------------------
// The timeline, in seconds
// ----------------------------------------------------------------------------
const TL = {
  kicker: 0.1,
  headline: 0.3,
  subhead: 1.5,
  card: 2.1,
  grid: 2.5,
  bars: 3.3,
  barEvery: STAGGER * 2,
  barDur: DUR.base + 0.15,
  highlight: 5.3,
  fig1: 5.6,
  line: 7.0,
  lineEvery: 0.4,
  fig2: 10.0,
  focusIn: 11.5,
  focusOut: 15.6,
  takeaway: 16.4,
  cta: 18.4,
  push: 11.5,
  end: 22,
};
const lineEnd = TL.line + (DATA.length - 1) * TL.lineEvery;

const fade = (start: number, duration: number = DUR.base, to = 1) => tween(0, to, { start, duration, easing: ENTER });

/** A count-up as text keyframes: `steps` values from `from` to `to`, eased out, as strings. */
function countUp(from: number, to: number, start: number, duration: number, format: (v: number) => string) {
  const steps = 14;
  const frames: [number, string][] = [
    [0, '—'],
    [start, '—'],
  ];
  for (let s = 1; s <= steps; s++) {
    const u = s / steps;
    const eased = 1 - (1 - u) ** 3;
    frames.push([start + duration * u, format(from + (to - from) * eased)]);
  }
  return keyframes(frames);
}

// ----------------------------------------------------------------------------
// Pieces
// ----------------------------------------------------------------------------
function header(): NodeSpec[] {
  return [
    row({
      id: 'kicker',
      gap: 14,
      align: 'center',
      opacity: fade(TL.kicker, DUR.base),
      layout: { alignX: { to: 'safe', edge: 'left' }, alignY: { to: 'safe', edge: 'top' } },
      children: [
        rect({ id: 'kicker-mark', width: 16, height: 16, fill: C.accent }),
        text({ id: 'kicker-label', text: 'ILLUSTRATIVE DATA  /  CITY MOBILITY', style: 'label', fill: C.accent }),
      ],
    }),
    text({
      id: 'headline',
      text: `Bike trips are up ${GROWTH.toFixed(1)}× since ${FIRST.year}`,
      style: 'display',
      size: 88,
      kinetic: { by: 'word', from: { opacity: 0, y: 40 }, stagger: 0.32, easing: ENTER, origin: 'baseline' },
      progress: tween(0, 1, { start: TL.headline, duration: DUR.slow * 1.3, easing: 'linear' }),
      layout: { below: { to: 'kicker', margin: 14 }, alignX: { to: 'kicker', edge: 'left' } },
    }),
    text({
      id: 'subhead',
      text: `Yearly bike trips and the car share of commutes, ${FIRST.year} to ${LAST.year}.`,
      style: 'body',
      size: 30,
      fill: C.muted,
      opacity: fade(TL.subhead),
      layout: { below: { to: 'headline', margin: 8 }, alignX: { to: 'headline', edge: 'left' } },
    }),
  ];
}

function card(): NodeSpec {
  return rect({
    id: 'card',
    width: CARD_W,
    height: CARD_H,
    fill: C.surface,
    stroke: C.grid,
    strokeWidth: 2,
    opacity: fade(TL.card),
    layout: { below: { to: 'subhead', margin: 30 }, alignX: { to: 'safe', edge: 'left' } },
  });
}

/** Axes, gridlines, year labels and the legend. */
function frame(): NodeSpec[] {
  const nodes: NodeSpec[] = [];
  // Legend, top left of the card.
  const legendY = -CARD_H / 2 + 42;
  nodes.push(
    rect({
      id: 'legend-bars-swatch',
      x: -CARD_W / 2 + 52,
      y: legendY,
      width: 20,
      height: 20,
      fill: C.muted,
      opacity: fade(TL.grid),
    }),
    text({
      id: 'legend-bars',
      text: 'Bike trips, millions a year',
      style: 'label',
      fill: C.muted,
      anchorX: 0,
      x: -CARD_W / 2 + 72 + 14,
      y: legendY,
      opacity: fade(TL.grid),
    }),
    path({
      id: 'legend-line-swatch',
      d: 'M 0 0 L 34 0',
      x: -CARD_W / 2 + 470,
      y: legendY,
      stroke: C.gold,
      strokeWidth: 5,
      strokeCap: 'round',
      opacity: fade(TL.grid),
    }),
    text({
      id: 'legend-line',
      text: 'Car share of commutes, %',
      style: 'label',
      fill: C.gold,
      anchorX: 0,
      x: -CARD_W / 2 + 470 + 48,
      y: legendY,
      opacity: fade(TL.grid),
    }),
  );
  // Gridlines at 0, 2, 4, 6 million and their labels.
  [0, 2, 4, 6].forEach((v, k) => {
    const y = BASE - v * PX_PER_MILLION;
    const start = TL.grid + k * STAGGER;
    nodes.push(
      path({
        id: `grid-${v}`,
        d: `M ${PLOT_LEFT} ${y} L ${PLOT_RIGHT} ${y}`,
        stroke: v === 0 ? C.muted : C.grid,
        strokeWidth: v === 0 ? 3 : 2,
        trimEnd: tween(0, 1, { start, duration: DUR.slow, easing: ENTER }),
      }),
      text({
        id: `grid-label-${v}`,
        text: v === 0 ? '0' : `${v}M`,
        style: 'label',
        fill: C.muted,
        anchorX: 1,
        features: { tnum: 1 },
        x: PLOT_LEFT - 16,
        y,
        opacity: fade(start + 0.2),
      }),
    );
  });
  // Year labels.
  DATA.forEach((r, i) => {
    nodes.push(
      text({
        id: `year-${r.year}`,
        text: String(r.year),
        style: 'label',
        fill: C.muted,
        features: { tnum: 1 },
        x: slotX(i),
        y: BASE + 32,
        opacity: fade(TL.grid + 0.3 + i * 0.04),
      }),
    );
  });
  return nodes;
}

const dimmed = (focus: boolean, rest = 1) =>
  focus
    ? rest
    : keyframes([
        [0, rest],
        [TL.focusIn, rest],
        [TL.focusIn + DUR.base, rest * 0.22, ENTER],
        [TL.focusOut, rest * 0.22],
        [TL.focusOut + DUR.base, rest, MOVE],
      ]);

function bars(): NodeSpec[] {
  const nodes: NodeSpec[] = [];
  // The focus column sits behind the bars.
  nodes.push(
    rect({
      id: 'focus-column',
      x: slotX(FOCUS),
      y: (BASE + (BASE - LINE_CEIL - 40)) / 2,
      width: SLOT - 8,
      height: LINE_CEIL + 40,
      fill: withAlpha(C.ink, 0.07),
      opacity: keyframes([
        [0, 0],
        [TL.focusIn, 0],
        [TL.focusIn + DUR.base, 1, ENTER],
        [TL.focusOut, 1],
        [TL.focusOut + DUR.base, 0, MOVE],
      ]),
    }),
  );
  DATA.forEach((r, i) => {
    const h = barH(r);
    const start = TL.bars + i * TL.barEvery;
    const isLast = i === DATA.length - 1;
    nodes.push(
      rect({
        id: `bar-${r.year}`,
        x: slotX(i),
        y: BASE - h / 2,
        width: BAR_W,
        height: h,
        originY: h / 2,
        scaleY: tween(0, 1, { start, duration: TL.barDur, easing: ENTER }),
        fill: isLast
          ? keyframes([
              [0, C.muted],
              [TL.highlight, C.muted],
              [TL.highlight + DUR.base, C.accent, ENTER],
            ])
          : C.muted,
        opacity: dimmed(i === FOCUS),
        ...(isLast
          ? {
              scaleX: keyframes([
                [TL.cta - 0.2, 1],
                [TL.cta, 1.12, EMPHASIS],
                [TL.cta + DUR.base, 1, MOVE],
              ]),
            }
          : {}),
      }),
      text({
        id: `value-${r.year}`,
        text: r.trips.toFixed(1),
        style: 'label',
        size: 22,
        fill: C.ink,
        features: { tnum: 1 },
        x: slotX(i),
        y: BASE - h - 22,
        opacity: keyframes([
          [0, 0],
          [start + TL.barDur - 0.1, 0],
          [start + TL.barDur + DUR.fast, 1, ENTER],
          [TL.focusIn, 1],
          [TL.focusIn + DUR.base, i === FOCUS ? 1 : 0.22, ENTER],
          [TL.focusOut, i === FOCUS ? 1 : 0.22],
          [TL.focusOut + DUR.base, 1, MOVE],
        ]),
      }),
    );
  });
  return nodes;
}

/** The car-share line: a casing under a gold line, one segment per year, with a dot where each segment lands. */
function line(): NodeSpec {
  const casing: NodeSpec[] = [];
  const strokes: NodeSpec[] = [];
  const dots: NodeSpec[] = [];
  DATA.forEach((r, i) => {
    const x = slotX(i);
    const y = carY(r);
    const arrive = TL.line + i * TL.lineEvery;
    if (i < DATA.length - 1) {
      const next = DATA[i + 1] as Row;
      const d = `M ${x} ${y} L ${slotX(i + 1)} ${carY(next)}`;
      const trim = tween(0, 1, { start: arrive, duration: TL.lineEvery, easing: 'linear' });
      casing.push(
        path({ id: `casing-${r.year}`, d, stroke: C.surface, strokeWidth: 14, strokeCap: 'round', trimEnd: trim }),
      );
      strokes.push(path({ id: `seg-${r.year}`, d, stroke: C.gold, strokeWidth: 5, strokeCap: 'round', trimEnd: trim }));
    }
    dots.push(
      ellipse({
        id: `dot-${r.year}`,
        x,
        y,
        width: 20,
        height: 20,
        fill: C.gold,
        stroke: C.surface,
        strokeWidth: 4,
        scale: keyframes([
          [0, 0],
          [arrive, 0],
          [arrive + DUR.fast, 1, EMPHASIS],
        ]),
      }),
    );
  });
  return group({
    id: 'line-layer',
    opacity: dimmed(false),
    children: [...casing, ...strokes, ...dots],
  });
}

function lineLabels(): NodeSpec[] {
  const label = (id: string, r: Row, i: number, start: number, dy: number) =>
    text({
      id,
      text: `${r.car}%`,
      style: 'title',
      size: 30,
      weight: 800,
      fill: C.gold,
      features: { tnum: 1 },
      x: slotX(i),
      y: carY(r) + dy,
      opacity: keyframes([
        [0, 0],
        [start, 0],
        [start + DUR.base, 1, ENTER],
        [TL.focusIn, 1],
        [TL.focusIn + DUR.base, 0.22, ENTER],
        [TL.focusOut, 0.22],
        [TL.focusOut + DUR.base, 1, MOVE],
      ]),
    });
  return [label('line-start', FIRST, 0, TL.line, -32), label('line-end', LAST, DATA.length - 1, lineEnd, -32)];
}

/** The 2020 callout: a ring on the line, a card above the bar, and the jump counting up. */
function callout(): NodeSpec[] {
  const x = slotX(FOCUS);
  const r = DATA[FOCUS] as Row;
  const barTop = BASE - barH(r) - 40;
  const cardY = BASE - 262;
  const t0 = TL.focusIn + DUR.base;
  return [
    ellipse({
      id: 'focus-ring',
      x,
      y: carY(r),
      width: 38,
      height: 38,
      stroke: C.ink,
      strokeWidth: 3,
      scale: keyframes([
        [0, 0],
        [t0, 0],
        [t0 + DUR.base, 1, EMPHASIS],
        [TL.focusOut, 1],
        [TL.focusOut + DUR.fast, 0, 'cubic-in'],
      ]),
    }),
    path({
      id: 'focus-lead',
      d: `M ${x} ${cardY + 41} L ${x} ${barTop}`,
      stroke: C.gold,
      strokeWidth: 3,
      trimEnd: keyframes([
        [0, 0],
        [t0 + 0.2, 0],
        [t0 + 0.2 + DUR.base, 1, ENTER],
        [TL.focusOut, 1],
        [TL.focusOut + DUR.fast, 0, 'cubic-in'],
      ]),
    }),
    column({
      id: 'focus-card',
      x,
      y: cardY,
      gap: 2,
      padding: [14, 26, 14, 26],
      fill: C.bg,
      stroke: C.gold,
      strokeWidth: 2,
      opacity: keyframes([
        [0, 0],
        [t0, 0],
        [t0 + DUR.base, 1, ENTER],
        [TL.focusOut, 1],
        [TL.focusOut + DUR.fast, 0, 'cubic-in'],
      ]),
      children: [
        text({
          id: 'focus-jump',
          text: countUp(0, JUMP, t0 + 0.1, 0.9, (v) => `+${Math.round(v)}%`),
          style: 'display',
          size: 58,
          fill: C.gold,
          features: { tnum: 1 },
        }),
        text({
          id: 'focus-note',
          text: `${(DATA[FOCUS] as Row).year}: trips grow in a single year`,
          style: 'body',
          size: 22,
          fill: C.ink,
        }),
      ],
    }),
  ];
}

function chart(): NodeSpec {
  return group({
    id: 'chart',
    layout: { centerIn: 'card' },
    children: [...frame(), ...bars(), line(), ...lineLabels(), ...callout()],
  });
}

/** The key figures panel: captions first, numbers count up when the evidence lands. */
function panel(): NodeSpec {
  const stat = (
    id: string,
    value: ReturnType<typeof countUp>,
    color: string,
    startColor: number,
    size: number,
    caption: string,
    detail: string,
  ) =>
    column({
      id,
      gap: 4,
      children: [
        text({
          id: `${id}-value`,
          text: value,
          style: 'display',
          size,
          features: { tnum: 1 },
          fill: keyframes([
            [0, C.grid],
            [startColor, C.grid],
            [startColor + DUR.base, color, ENTER],
          ]),
        }),
        text({ id: `${id}-caption`, text: caption, style: 'body', size: 26, fill: C.ink, width: PANEL_W - 72 }),
        text({ id: `${id}-detail`, text: detail, style: 'label', fill: C.muted }),
      ],
    });
  return column({
    id: 'panel',
    width: PANEL_W,
    height: CARD_H,
    padding: 36,
    gap: 22,
    fill: C.surface,
    stroke: C.grid,
    strokeWidth: 2,
    opacity: fade(TL.card + 0.15),
    layout: { rightOf: { to: 'card', margin: 40 }, alignY: { to: 'card', edge: 'stretch' } },
    children: [
      text({ id: 'panel-label', text: 'KEY FIGURES', style: 'label', fill: C.muted }),
      stat(
        'fig1',
        countUp(1, GROWTH, TL.fig1, DUR.slow, (v) => `${v.toFixed(1)}×`),
        C.accent,
        TL.fig1,
        112,
        `more bike trips than in ${FIRST.year}`,
        `${FIRST.trips.toFixed(1)}M  to  ${LAST.trips.toFixed(1)}M a year`,
      ),
      rect({ id: 'panel-rule', height: 2, fill: C.grid, layout: { alignSelf: 'stretch' } }),
      stat(
        'fig2',
        countUp(0, -SHARE_DROP, TL.fig2, DUR.slow, (v) => `${v < 0 ? '−' : ''}${Math.abs(Math.round(v))} pts`),
        C.gold,
        TL.fig2,
        92,
        'car share of commutes',
        `${FIRST.car}%  to  ${LAST.car}%`,
      ),
      text({
        id: 'takeaway',
        text: 'Fewer cars, more bikes. The shift began in 2020 and has not slowed.',
        style: 'body',
        size: 26,
        fill: C.ink,
        width: PANEL_W - 72,
        kinetic: { by: 'word', from: { opacity: 0, y: 14 }, stagger: 0.5, easing: ENTER },
        progress: tween(0, 1, { start: TL.takeaway, duration: DUR.slow * 1.4, easing: 'linear' }),
      }),
    ],
  });
}

function footer(): NodeSpec[] {
  return [
    text({
      id: 'source',
      text: 'Source: invented figures for illustration. The city is fictional.',
      style: 'label',
      fill: C.muted,
      opacity: fade(TL.card),
      layout: { below: { to: 'card', margin: 22 }, alignX: { to: 'card', edge: 'left' } },
    }),
    text({
      id: 'cta',
      text: 'READ THE FULL COMMUTE REPORT  →',
      style: 'label',
      fill: C.accent,
      opacity: fade(TL.cta),
      layout: { below: { to: 'panel', margin: 22 }, alignX: { to: 'panel', edge: 'right' } },
    }),
  ];
}

export default composition({
  id: 'gallery-data-story',
  width: W,
  height: H,
  fps: 30,
  duration: TL.end,
  seed: 34,
  theme: { id: 'newsroom' },
  children: [
    rect({ id: 'ground', x: W / 2, y: H / 2, width: W, height: H, fill: C.bg }),
    group({
      id: 'stage',
      originX: W / 2,
      originY: H / 2,
      scale: keyframes([
        [0, 1],
        [TL.push, 1],
        [TL.end, 1.02, 'sine-in-out'],
      ]),
      children: [...header(), card(), chart(), panel(), ...footer()],
    }),
  ],
});
