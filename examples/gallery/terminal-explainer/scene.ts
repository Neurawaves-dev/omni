/**
 * Terminal explainer (T34b): a CLI walkthrough in the terminal theme. One
 * session of four typed commands with colored output, a progress bar, a
 * highlighted result and one scroll, beside a column that names the step
 * that is running. The tool (`sproutctl`), the service and the address are
 * invented. Layout places the window and the left column's blocks by
 * relation; the session itself is text, rect and path nodes on a fixed
 * line grid, built from a list of lines below.
 *
 * Every color, font and easing comes from the theme. The only expression is
 * the frame counter that moves the film grain, written in the scene
 * language so the scene prints as JSON.
 *
 * Render: pnpm omni render examples/gallery/terminal-explainer/scene.ts -o out/gallery/terminal-explainer.mp4 --workers 1
 */

import { composition, type Easing, group, keyframes, type NodeSpec, path, rect, tween } from '@omni/core';
import { row } from '@omni/layout';
import { adjust } from '@omni/vector';
import '@omni/scene'; // installs the `omni` expression language the grain uses
import { text } from '@omni/text';
import { getTheme, tokensOf } from '@omni/themes';

const T = tokensOf(getTheme('terminal'));
const C = {
  bg: T['color.bg'] as string,
  surface: T['color.surface'] as string,
  ink: T['color.ink'] as string,
  muted: T['color.muted'] as string,
  accent: T['color.accent'] as string,
  amber: T['color.accent2'] as string,
  ok: T['color.positive'] as string,
  warn: T['color.caution'] as string,
  grid: T['color.grid'] as string,
};
const ENTER = T['motion.easing.enter'] as Easing;
const MOVE = T['motion.easing.move'] as Easing;
const STEPS = T['motion.easing.emphasis'] as Easing;
const DUR = {
  fast: T['motion.duration.fast'] as number,
  base: T['motion.duration.base'] as number,
  slow: T['motion.duration.slow'] as number,
};
const STAGGER = T['motion.stagger'] as number;

const W = 1920;
const H = 1080;
const FEATURES = { liga: 0, calt: 0 } as const; // no ligatures: every character is typed on its own

const withAlpha = (hex: string, a: number): string =>
  `${hex}${Math.round(a * 255)
    .toString(16)
    .padStart(2, '0')}`;

// ----------------------------------------------------------------------------
// The session: what is typed and what the tool prints
// ----------------------------------------------------------------------------
type Span = { text: string; fill: string };
const ok = (s: string): Span[] => [
  { text: '✓', fill: C.ok },
  { text: ` ${s}`, fill: C.ink },
];

type Command = { step: number; text: string; output: Span[][] };

export const COMMANDS: Command[] = [
  {
    step: 0,
    text: 'sproutctl init api-service',
    output: [ok('created sprout.toml'), ok('detected runtime: node 22'), ok('wrote .sproutignore')],
  },
  {
    step: 1,
    text: 'sproutctl check',
    output: [
      ok('config is valid'),
      [
        { text: '!', fill: C.warn },
        { text: ' 1 warning: port 8080 is not exposed', fill: C.warn },
      ],
      [{ text: '  hint: set expose = [8080] in sprout.toml', fill: C.muted }],
    ],
  },
  {
    step: 2,
    text: 'sproutctl deploy --env staging',
    // The first output line is the progress bar, drawn separately.
    output: [
      [],
      ok('image built in 4.1s'),
      ok('rolled out 3 of 3 instances'),
      [
        { text: '→ ', fill: C.amber },
        { text: 'https://api-service.staging.example.test', fill: C.amber },
      ],
    ],
  },
  {
    step: 3,
    text: 'sproutctl logs --tail 3',
    output: [
      [
        { text: '12:01:04 ', fill: C.muted },
        { text: 'INFO ', fill: C.accent },
        { text: 'listening on :8080', fill: C.ink },
      ],
      [
        { text: '12:01:05 ', fill: C.muted },
        { text: 'INFO ', fill: C.accent },
        { text: 'GET /health 200 2ms', fill: C.ink },
      ],
      [
        { text: '12:01:09 ', fill: C.muted },
        { text: 'WARN ', fill: C.warn },
        { text: 'slow query: orders.list 412ms', fill: C.ink },
      ],
    ],
  },
];

export const STEP_TITLES = [
  ['SCAFFOLD', 'init writes the config.'],
  ['VALIDATE', 'check reads it before you ship.'],
  ['SHIP', 'deploy ships it, prints the URL.'],
  ['WATCH', 'logs streams what it says.'],
] as const;

// ----------------------------------------------------------------------------
// Geometry: the window is centered on its own origin, everything inside is
// placed relative to that center.
// ----------------------------------------------------------------------------
const WIN_W = 1064;
const WIN_H = 864;
const BAR_H = 56;
const FONT = T['type.code'] as { size: number };
const SIZE = FONT.size; // 28
const ADV = SIZE * 0.6; // JetBrains Mono advance
const PITCH = 42;
const VISIBLE = 18;
const LEFT = -WIN_W / 2 + 48;
const BODY_TOP = -WIN_H / 2 + BAR_H;
const BODY_H = WIN_H - BAR_H;
const FIRST_Y = BODY_TOP + 24 + PITCH / 2;
const lineY = (line: number): number => FIRST_Y + line * PITCH;
const cmdX = LEFT + 2 * ADV;

// ----------------------------------------------------------------------------
// The clock: every time below is derived from this running list
// ----------------------------------------------------------------------------
/** A fixed formula, not randomness: gaps between keys, a little longer after spaces and dashes. */
const keyGap = (i: number, ch: string): number => {
  const wobble = ((i * 37 + 11) % 13) / 13; // 0..1, the same on every run
  const base = 0.052 + wobble * 0.05;
  return ch === ' ' || ch === '-' ? base + 0.05 : base;
};

type Beat = {
  line: number;
  promptAt: number;
  keys: number[];
  enterAt: number;
  outputs: { at: number; line: number }[];
  doneAt: number;
  scrollAt: number | null;
};

const OPEN = 0.5;
let clock = 1.3;
let nextLine = 0;
const beats: Beat[] = COMMANDS.map((cmd, k) => {
  if (k > 0) {
    clock += 0.9;
    nextLine += 1; // a blank line between blocks
  }
  const line = nextLine;
  const promptAt = clock;
  clock += 0.55 + (k === 0 ? 0.3 : 0);
  const keys: number[] = [];
  for (let i = 0; i < cmd.text.length; i++) {
    clock += keyGap(i, cmd.text[i] as string);
    keys.push(clock);
  }
  clock += 0.32;
  const enterAt = clock;
  const scrollAt = k === COMMANDS.length - 1 ? clock + 0.12 : null;
  if (scrollAt !== null) clock += 0.5;
  clock += 0.22;
  const outputs = cmd.output.map((_, j) => {
    const at = clock;
    nextLine += 1;
    // The deploy command spends two seconds on its progress bar.
    clock += k === 2 && j === 0 ? 2.1 : 0.17;
    return { at, line: nextLine };
  });
  nextLine += 1;
  return { line, promptAt, keys, enterAt, outputs, doneAt: clock, scrollAt };
});
/** The last prompt, waiting. */
const FINAL_LINE = nextLine + 2;
const FINAL_AT = clock + 0.9;
const END = Math.ceil(FINAL_AT + 3.4);
const SCROLL_LINES = 4;

const show = (from: number) => ({ window: [from, END + 1] as [number, number] });

// ----------------------------------------------------------------------------
// The session body
// ----------------------------------------------------------------------------
function commandNodes(): NodeSpec[] {
  const nodes: NodeSpec[] = [];
  COMMANDS.forEach((cmd, k) => {
    const beat = beats[k] as Beat;
    const y = lineY(beat.line);
    nodes.push(
      text({
        id: `prompt-${k}`,
        text: '$',
        style: 'code',
        fill: C.accent,
        features: FEATURES,
        anchorX: 0,
        x: LEFT,
        y,
        ...show(beat.promptAt),
      }),
      text({
        id: `command-${k}`,
        text: keyframes(beat.keys.map((t, i) => [t, cmd.text.slice(0, i + 1)] as [number, string])),
        style: 'code',
        fill: C.ink,
        features: FEATURES,
        anchorX: 0,
        x: cmdX,
        y,
        ...show(beat.keys[0] as number),
      }),
    );
    cmd.output.forEach((spans, j) => {
      const out = beat.outputs[j] as { at: number; line: number };
      const id = `out-${k}-${j}`;
      if (spans.length === 0) {
        nodes.push(progressBar(id, out.at, lineY(out.line)));
        return;
      }
      nodes.push(
        text({
          id,
          spans: spans.map((s) => ({ text: s.text, fill: s.fill })),
          style: 'code',
          features: FEATURES,
          anchorX: 0,
          x: LEFT,
          y: lineY(out.line),
          ...show(out.at),
        }),
      );
    });
  });
  // The last prompt.
  nodes.push(
    text({
      id: 'prompt-final',
      text: '$',
      style: 'code',
      fill: C.accent,
      features: FEATURES,
      anchorX: 0,
      x: LEFT,
      y: lineY(FINAL_LINE - 1),
      ...show(FINAL_AT),
    }),
  );
  return nodes;
}

/** "building  [#####.....]  50%" as strings that change every few percent. */
function progressBar(id: string, start: number, y: number): NodeSpec {
  const cells = 20;
  const frames: [number, string][] = [];
  const steps = 24;
  for (let s = 0; s <= steps; s++) {
    const u = s / steps;
    const eased = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2; // slows in the middle like a real build
    const pct = Math.round(eased * 100);
    const filled = Math.round(eased * cells);
    frames.push([
      start + 2.0 * u,
      `building   ${'█'.repeat(filled)}${'░'.repeat(cells - filled)}  ${String(pct).padStart(3)}%`,
    ]);
  }
  return text({
    id,
    text: keyframes(frames),
    style: 'code',
    fill: C.accent,
    features: FEATURES,
    anchorX: 0,
    x: LEFT,
    y,
    ...show(start),
  });
}

/** A block cursor that sits on the prompt, follows the keys, blinks when idle and hides while output prints. */
function cursor(): NodeSpec {
  const xs: [number, number][] = [];
  const ys: [number, number][] = [];
  const op: [number, number][] = [[0, 0]];
  const blink = (from: number, to: number): void => {
    let on = true;
    for (let t = from; t < to - 0.01; t += 0.5) {
      op.push([t, on ? 1 : 0]);
      on = !on;
    }
  };
  beats.forEach((beat) => {
    ys.push([beat.promptAt, lineY(beat.line)]);
    xs.push([beat.promptAt, cmdX + ADV / 2]);
    blink(beat.promptAt, beat.keys[0] as number);
    beat.keys.forEach((t, i) => {
      xs.push([t, cmdX + (i + 1) * ADV + ADV / 2]);
      op.push([t, 1]);
    });
    op.push([beat.enterAt, 1], [beat.enterAt + 0.1, 0]);
  });
  ys.push([FINAL_AT, lineY(FINAL_LINE - 1)]);
  xs.push([FINAL_AT, cmdX + ADV / 2]);
  blink(FINAL_AT, END);
  const hold = <V extends number>(list: [number, V][]) =>
    keyframes(list.map(([t, v]) => [t, v, 'hold'] as [number, V, 'hold']));
  return rect({
    id: 'cursor',
    width: ADV,
    height: PITCH - 8,
    fill: C.accent,
    x: hold([[0, cmdX + ADV / 2], ...xs]),
    y: hold([[0, ys[0]?.[1] ?? 0], ...ys]),
    opacity: hold(op),
  });
}

/** The address line gets a highlight, drawn in four steps. */
function highlight(): NodeSpec {
  const beat = beats[2] as Beat;
  const out = beat.outputs[3] as { at: number; line: number };
  const width = 2 * ADV + 'https://api-service.staging.example.test'.length * ADV + 20;
  return rect({
    id: 'address-highlight',
    x: LEFT - 10 + width / 2,
    y: lineY(out.line),
    width,
    height: PITCH - 6,
    originX: -width / 2,
    fill: withAlpha(C.amber, 0.2),
    scaleX: tween(0, 1, { start: out.at + 0.45, duration: DUR.slow, easing: STEPS }),
  });
}

/** Window, title bar and the clipped, scrolling body. */
function windowNodes(): NodeSpec {
  const scrollAt = (beats[beats.length - 1] as Beat).scrollAt as number;
  const body: NodeSpec[] = [highlight(), ...commandNodes(), cursor()];
  return group({
    id: 'terminal',
    layout: { centerIn: 'window' },
    children: [
      group({
        id: 'chrome',
        children: [
          path({
            id: 'bar-rule',
            d: `M ${-WIN_W / 2} ${BODY_TOP} L ${WIN_W / 2} ${BODY_TOP}`,
            stroke: C.grid,
            strokeWidth: 2,
          }),
          ...[0, 1, 2].map((i) =>
            rect({
              id: `bar-dot-${i}`,
              x: -WIN_W / 2 + 36 + i * 28,
              y: -WIN_H / 2 + BAR_H / 2,
              width: 14,
              height: 14,
              stroke: i === 0 ? C.accent : C.muted,
              strokeWidth: 2,
            }),
          ),
          text({
            id: 'bar-title',
            text: '~/projects/api-service',
            style: 'label',
            fill: C.muted,
            x: 0,
            y: -WIN_H / 2 + BAR_H / 2,
          }),
        ],
      }),
      group({
        id: 'body',
        clip: { shape: 'rect', x: -WIN_W / 2 + 2, y: BODY_TOP + 2, width: WIN_W - 4, height: BODY_H - 4 },
        children: [
          group({
            id: 'scroll',
            y: keyframes([
              [0, 0],
              [scrollAt, 0],
              [scrollAt + 0.3, -SCROLL_LINES * PITCH, MOVE],
            ]),
            children: body,
          }),
        ],
      }),
    ],
  });
}

// ----------------------------------------------------------------------------
// The left column
// ----------------------------------------------------------------------------
const STEP_X = 96;
const STEP_Y0 = 430;
const STEP_PITCH = 132;
const stepY = (i: number): number => STEP_Y0 + i * STEP_PITCH;

function steps(): NodeSpec[] {
  const nodes: NodeSpec[] = [];
  const startAt = (i: number): number => (beats[i] as Beat).promptAt;
  const endAt = (i: number): number => (i + 1 < beats.length ? startAt(i + 1) : END + 1);
  const shown = OPEN + 0.35;
  STEP_TITLES.forEach(([title, blurb], i) => {
    const y = stepY(i);
    const t0 = startAt(i);
    const t1 = endAt(i);
    const color = (on: string, off: string) =>
      keyframes([
        [0, off],
        [t0, off],
        [t0 + DUR.fast, on, ENTER],
        [t1, on],
        [t1 + DUR.fast, off, ENTER],
      ]);
    const dim = keyframes([
      [0, 0],
      [shown + i * STAGGER * 3, 0],
      [shown + i * STAGGER * 3 + DUR.base, 0.6, ENTER],
      [t0, 0.6],
      [t0 + DUR.fast, 1, ENTER],
      [t1, 1],
      [t1 + DUR.fast, 0.8, ENTER],
    ]);
    nodes.push(
      text({
        id: `step-${i}-number`,
        text: `0${i + 1}`,
        style: 'code',
        fill: color(C.accent, C.muted),
        features: FEATURES,
        anchorX: 0,
        x: STEP_X + 36,
        y,
        opacity: dim,
      }),
      text({
        id: `step-${i}-title`,
        text: title,
        style: 'title',
        fill: color(C.ink, C.muted),
        features: FEATURES,
        anchorX: 0,
        x: STEP_X + 36 + 3 * ADV,
        y,
        opacity: dim,
      }),
      text({
        id: `step-${i}-blurb`,
        text: blurb,
        style: 'caption',
        fill: C.muted,
        width: 500,
        anchorX: 0,
        anchorY: 0,
        x: STEP_X + 36,
        y: y + 26,
        opacity: dim,
      }),
      text({
        id: `step-${i}-done`,
        text: '✓',
        style: 'title',
        fill: C.ok,
        anchorX: 1,
        x: STEP_X + 560,
        y,
        opacity: tween(0, 1, { start: (beats[i] as Beat).doneAt, duration: DUR.fast, easing: ENTER }),
      }),
    );
  });
  // The marker follows the running step with the theme's move easing.
  const marker: [number, number, Easing?][] = [[0, stepY(0) + 22]];
  beats.forEach((b, i) => {
    if (i === 0) return;
    marker.push([b.promptAt, stepY(i - 1) + 22], [b.promptAt + DUR.base, stepY(i) + 22, MOVE]);
  });
  nodes.unshift(
    rect({
      id: 'step-marker',
      x: STEP_X + 3,
      width: 6,
      height: 96,
      fill: C.accent,
      y: keyframes(marker as [number, number, Easing][]),
      opacity: tween(0, 1, { start: shown, duration: DUR.base, easing: ENTER }),
    }),
  );
  return nodes;
}

function overlay(): NodeSpec {
  let lines = '';
  for (let y = 2; y < H; y += 4) lines += `M0 ${y}H${W}`;
  return group({
    id: 'overlay',
    children: [
      path({
        id: 'scanlines',
        d: lines,
        fill: null,
        stroke: withAlpha(C.bg, (T['texture.scanlines'] as number) * 0.9),
        strokeWidth: 1.5,
        strokeCap: 'butt',
      }),
      adjust('grain', {
        id: 'grain',
        amount: (T['texture.grain'] as number) * 0.3,
        size: 1.5,
        phase: { kind: 'expr', lang: 'omni', src: 'frame' },
      }),
    ],
  });
}

export default composition({
  id: 'gallery-terminal-explainer',
  width: W,
  height: H,
  fps: 30,
  duration: END,
  seed: 35,
  theme: { id: 'terminal' },
  children: [
    rect({ id: 'ground', x: W / 2, y: H / 2, width: W, height: H, fill: C.bg }),
    row({
      id: 'kicker',
      gap: 14,
      align: 'center',
      opacity: tween(0, 1, { start: 0.1, duration: DUR.base, easing: ENTER }),
      layout: { alignX: { to: 'safe', edge: 'left' }, alignY: { to: 'window', edge: 'top' } },
      children: [
        rect({ id: 'kicker-mark', width: 14, height: 14, fill: C.accent }),
        text({ id: 'kicker-label', text: 'CLI WALKTHROUGH  /  INVENTED TOOL', style: 'label', fill: C.accent }),
      ],
    }),
    text({
      id: 'title',
      text: 'Ship a service in four commands',
      style: 'headline',
      width: 580,
      anchorX: 0,
      features: FEATURES,
      kinetic: { by: 'grapheme', from: { opacity: 0 }, stagger: 1, easing: 'linear' },
      progress: tween(0, 1, { start: 0.2, duration: DUR.slow * 2, easing: 'linear' }),
      layout: { below: { to: 'kicker', margin: 22 }, alignX: { to: 'kicker', edge: 'left' } },
    }),
    ...steps(),
    text({
      id: 'note',
      text: 'sproutctl is made up for this example.',
      style: 'label',
      fill: C.muted,
      opacity: tween(0, 1, { start: OPEN + 0.5, duration: DUR.base, easing: ENTER }),
      layout: { alignX: { to: 'safe', edge: 'left' }, alignY: { to: 'window', edge: 'bottom' } },
    }),
    rect({
      id: 'window',
      width: WIN_W,
      height: WIN_H,
      fill: C.surface,
      stroke: C.grid,
      strokeWidth: 2,
      opacity: tween(0, 1, { start: 0.1, duration: DUR.base, easing: ENTER }),
      layout: { alignX: { to: 'safe', edge: 'right' }, alignY: { to: 'safe', edge: 'center' } },
    }),
    windowNodes(),
    overlay(),
  ],
});

export { beats as BEATS, END as SESSION_END, FINAL_LINE, SCROLL_LINES, VISIBLE };
