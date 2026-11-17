/**
 * s3-loop: the agent loop in the terminal theme. Four real commands (`omni check` on a draft with problems, on the
 * fixed card, `omni sheet`, `omni inspect`) are typed into a terminal rebuilt as an Omni scene; what they print is the
 * output captured by examples/demo/capture/terminal.ts, pasted as it came. The sheet the second command wrote slides
 * in beside the terminal. No screen is recorded anywhere.
 */
import { composition, group, image, keyframes, type NodeSpec, path, rect, tween } from '@omni/core';
import { row } from '@omni/layout';
import '@omni/scene';
import { text } from '@omni/text';
import { getTheme, tokensOf } from '@omni/themes';
import terminalData from '../data/terminal.json' with { type: 'json' };
import { captionBar, FPS, H, look, unit, W, wipe } from '../kit.ts';

const u = await unit('s3-loop');
const L = look('terminal');
const T = tokensOf(getTheme('terminal'));
const C = {
  bg: L.color('bg'),
  surface: L.color('surface'),
  ink: L.color('ink'),
  muted: L.color('muted'),
  accent: L.color('accent'),
  amber: L.color('accent2'),
  ok: L.color('positive'),
  warn: L.color('caution'),
  bad: L.color('negative'),
  grid: L.color('grid'),
};
const ENTER = L.easing('enter');
const MOVE = L.easing('move');
const FEATURES = { liga: 0, calt: 0 } as const;

// ----------------------------------------------------------------------------
// The session: what is typed, and what each command printed
// ----------------------------------------------------------------------------
type Command = { shown: string; exit: number; lines: string[] };
const COMMANDS = (terminalData as { commands: Command[] }).commands;
const pick = (shown: string): Command => {
  const c = COMMANDS.find((x) => x.shown === shown);
  if (c === undefined) throw new Error(`No captured command "${shown}" in data/terminal.json.`);
  return c;
};
const SESSION: { command: Command; cue: string }[] = [
  { command: pick('omni check loop/draft.ts'), cue: 'check' },
  { command: pick('omni check loop/fixed.ts'), cue: 'fixed' },
  { command: pick('omni sheet loop/fixed.ts --frames 6 --cols 3 -o data/loop-sheet.png'), cue: 'sheet' },
  { command: pick('omni inspect loop/fixed.ts --at 1.5'), cue: 'inspect' },
];

type Span = { text: string; fill: string };
const COLS = 74;

/** Color a printed line by what it is, one color per character. */
function colorize(line: string): string[] {
  const chars = [...line];
  const fills = chars.map(() => C.ink);
  const paint = (from: number, to: number, fill: string) => {
    for (let i = from; i < to && i < fills.length; i++) fills[i] = fill;
  };
  if (line.startsWith('error ')) paint(0, chars.length, C.bad);
  else if (/^\d+ errors?$/.test(line)) paint(0, chars.length, C.bad);
  else if (line.trimStart().startsWith('hint:')) paint(0, chars.length, C.muted);
  else if (line.startsWith('ok:')) {
    paint(0, 3, C.ok);
  } else if (line.startsWith('times:')) paint(0, chars.length, C.muted);
  else if (line.startsWith('Rendered')) paint(0, chars.length, C.ok);
  else if (/^data\/|^out\//.test(line)) paint(0, line.search(/\s/) < 0 ? chars.length : line.search(/\s/), C.amber);
  else if (line.startsWith('scene ') || /^t=/.test(line)) paint(0, chars.length, C.muted);
  else {
    const m = /^(\s*)([\w-]+) (\w+) /.exec(line);
    if (m !== null && /^\s/.test(line)) {
      const [, indent = '', id = '', type = ''] = m;
      paint(indent.length, indent.length + id.length, C.accent);
      paint(indent.length + id.length, indent.length + id.length + 1 + type.length, C.muted);
    } else if (/^root group/.test(line)) paint(0, 4, C.accent);
  }
  return chars.map((c, i) => `${fills[i]}${c}`);
}

/** Soft-wrap a colored line at COLS characters, indenting continuations by two spaces like a terminal pager. */
function wrapLine(colored: string[]): string[][] {
  if (colored.length <= COLS) return [colored];
  const rows: string[][] = [];
  let rest = colored;
  let first = true;
  while (rest.length > 0) {
    const room = first ? COLS : COLS - 2;
    if (rest.length <= room) {
      rows.push(first ? rest : [...[' ', ' '].map((c) => `${C.ink}${c}`), ...rest]);
      break;
    }
    // Break after the last space inside the room, else hard at the room.
    let cut = room;
    for (let i = room; i > room / 2; i--) {
      if (rest[i]?.slice(7) === ' ') {
        cut = i + 1;
        break;
      }
    }
    const head = rest.slice(0, cut);
    rows.push(first ? head : [...[' ', ' '].map((c) => `${C.ink}${c}`), ...head]);
    rest = rest.slice(cut);
    first = false;
  }
  return rows;
}

/** A row of colored characters as spans of equal color. */
function toSpans(row: string[]): Span[] {
  const spans: Span[] = [];
  for (const cell of row) {
    const fill = cell.slice(0, 7);
    const ch = cell.slice(7);
    const last = spans[spans.length - 1];
    if (last !== undefined && last.fill === fill) last.text += ch;
    else spans.push({ text: ch, fill });
  }
  return spans;
}

// ----------------------------------------------------------------------------
// Geometry
// ----------------------------------------------------------------------------
const WIN = { x: 96, y: 96, w: 1200, h: 824 };
const BAR = 56;
const SIZE = 24;
const ADV = SIZE * 0.6;
const PITCH = 36;
const VISIBLE = 20;
const LEFT = WIN.x + 40;
const TOP = WIN.y + BAR + 28 + PITCH / 2;
const lineY = (line: number): number => TOP + line * PITCH;
const PROMPT_W = 2 * ADV;
const END = u.duration;

// ----------------------------------------------------------------------------
// The clock: each command is typed so its Enter lands just after the word that names it
// ----------------------------------------------------------------------------
type Beat = {
  line: number;
  promptAt: number;
  keys: number[];
  enterAt: number;
  outputs: { at: number; line: number; spans: Span[] }[];
  doneAt: number;
};
let nextLine = 0;
let clock = 0.7;
const beats: Beat[] = SESSION.map(({ command, cue }, k) => {
  if (k > 0) nextLine += 1; // a blank line between blocks
  const line = nextLine;
  const cueAt = u.cueSeconds(cue);
  const promptAt = Math.max(clock, 0.5);
  const chars = [...command.shown];
  const typing = Math.min(1.9, 0.05 * chars.length);
  const enterAt = Math.max(promptAt + 0.4 + typing + 0.25, cueAt + 0.25);
  const typeStart = enterAt - 0.25 - typing;
  const keys = chars.map((_, i) => typeStart + ((i + 1) / chars.length) * typing);
  nextLine += 1;
  let t = enterAt + 0.3;
  const outputs: Beat['outputs'] = [];
  for (const printed of command.lines) {
    for (const physical of wrapLine(colorize(printed))) {
      outputs.push({ at: t, line: nextLine, spans: toSpans(physical) });
      nextLine += 1;
      t += 0.1;
    }
  }
  clock = t + 0.3;
  return { line, promptAt, keys, enterAt, outputs, doneAt: t };
});
const FINAL_LINE = nextLine + 1;
const FINAL_AT = clock;

const show = (from: number) => ({ window: [from, END + 1] as [number, number] });

/** The terminal body scrolls when a line passes the last visible one. */
function scrollKeys(): [number, number, ...(string | undefined)[]][] {
  const keys: [number, number][] = [[0, 0]];
  const added: { at: number; line: number }[] = [
    ...beats.flatMap((b) => [{ at: b.promptAt, line: b.line }, ...b.outputs.map((o) => ({ at: o.at, line: o.line }))]),
    { at: FINAL_AT, line: FINAL_LINE - 1 },
  ];
  let offset = 0;
  for (const { at: t, line } of added) {
    const want = -Math.max(0, (line + 1 - VISIBLE) * PITCH);
    if (want < offset) {
      keys.push([t, offset], [t + 0.09, want]);
      offset = want;
    }
  }
  return keys as never;
}

function sessionNodes(): NodeSpec[] {
  const nodes: NodeSpec[] = [];
  beats.forEach((beat, k) => {
    const command = (SESSION[k] as { command: Command }).command;
    const y = lineY(beat.line);
    nodes.push(
      text({
        id: `prompt-${k}`,
        text: '$',
        style: 'code',
        size: SIZE,
        fill: C.accent,
        features: FEATURES,
        anchorX: 0,
        x: LEFT,
        y,
        ...show(beat.promptAt),
      }),
      text({
        id: `command-${k}`,
        text: keyframes(beat.keys.map((t, i) => [t, [...command.shown].slice(0, i + 1).join('')] as [number, string])),
        style: 'code',
        size: SIZE,
        fill: C.ink,
        features: FEATURES,
        anchorX: 0,
        x: LEFT + PROMPT_W,
        y,
        ...show(beat.keys[0] as number),
      }),
    );
    beat.outputs.forEach((out, j) => {
      nodes.push(
        text({
          id: `out-${k}-${j}`,
          spans: out.spans,
          style: 'code',
          size: SIZE,
          features: FEATURES,
          anchorX: 0,
          x: LEFT,
          y: lineY(out.line),
          ...show(out.at),
        }),
      );
    });
  });
  nodes.push(
    text({
      id: 'prompt-final',
      text: '$',
      style: 'code',
      size: SIZE,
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

/** A block cursor that follows the keys, blinks when idle and hides while a command runs. */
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
  const x0 = LEFT + PROMPT_W + ADV / 2;
  beats.forEach((beat) => {
    ys.push([beat.promptAt, lineY(beat.line)]);
    xs.push([beat.promptAt, x0]);
    blink(beat.promptAt, beat.keys[0] as number);
    beat.keys.forEach((t, i) => {
      xs.push([t, x0 + (i + 1) * ADV]);
      op.push([t, 1]);
    });
    op.push([beat.enterAt, 1], [beat.enterAt + 0.1, 0]);
  });
  ys.push([FINAL_AT, lineY(FINAL_LINE - 1)]);
  xs.push([FINAL_AT, x0]);
  blink(FINAL_AT, END);
  const hold = <V extends number>(list: [number, V][]) =>
    keyframes(list.map(([t, v]) => [t, v, 'hold'] as [number, V, 'hold']));
  return rect({
    id: 'cursor',
    width: ADV,
    height: PITCH - 8,
    fill: C.accent,
    x: hold([[0, x0], ...xs]),
    y: hold([[0, ys[0]?.[1] ?? 0], ...ys]),
    opacity: hold(op),
  });
}

function windowNodes(): NodeSpec[] {
  const cx = WIN.x + WIN.w / 2;
  const cy = WIN.y + WIN.h / 2;
  const bodyTop = WIN.y + BAR;
  return [
    rect({
      id: 'window',
      x: cx,
      y: cy,
      width: WIN.w,
      height: WIN.h,
      fill: C.surface,
      stroke: C.grid,
      strokeWidth: 2,
      opacity: tween(0, 1, { start: 0.05, duration: 0.3, easing: ENTER }),
    }),
    path({
      id: 'bar-rule',
      d: `M ${WIN.x} ${bodyTop} L ${WIN.x + WIN.w} ${bodyTop}`,
      stroke: C.grid,
      strokeWidth: 2,
    }),
    ...[0, 1, 2].map((i) =>
      rect({
        id: `bar-dot-${i}`,
        x: WIN.x + 36 + i * 28,
        y: WIN.y + BAR / 2,
        width: 14,
        height: 14,
        stroke: i === 0 ? C.accent : C.muted,
        strokeWidth: 2,
      }),
    ),
    text({ id: 'bar-title', text: '~/omni/examples/demo', style: 'label', fill: C.muted, x: cx, y: WIN.y + BAR / 2 }),
    group({
      id: 'body',
      clip: { shape: 'rect', x: WIN.x + 2, y: bodyTop + 2, width: WIN.w - 4, height: WIN.h - BAR - 4 },
      children: [
        group({
          id: 'scroll',
          y: keyframes(scrollKeys().map(([t, v]) => [t, v] as [number, number])),
          children: [...sessionNodes(), cursor()],
        }),
      ],
    }),
  ];
}

// ----------------------------------------------------------------------------
// The right column: the four steps, and the sheet the second command wrote
// ----------------------------------------------------------------------------
const STEPS = [
  { word: 'CHECK', blurb: 'every problem, with its path', command: 0 },
  { word: 'FIX', blurb: 'edit the file, check again', command: 1 },
  { word: 'LOOK', blurb: 'a sheet of frames to see', command: 2 },
  { word: 'READ', blurb: 'the scene as text', command: 3 },
] as const;

function steps(): NodeSpec[] {
  const colX = 1340;
  const nodes: NodeSpec[] = [];
  STEPS.forEach((s, i) => {
    const beat = beats[s.command] as Beat;
    const next = beats[s.command + 1];
    const t0 = beat.enterAt;
    const t1 = next === undefined ? END : next.enterAt;
    const color = (on: string, off: string) =>
      keyframes([
        [0, off],
        [t0 - 0.2, off],
        [t0, on, ENTER],
        [t1 - 0.2, on],
        [t1, off, ENTER],
      ]);
    const y = 372 + i * 84;
    nodes.push(
      text({
        id: `step-${i}-number`,
        text: `0${i + 1}`,
        style: 'code',
        size: 26,
        fill: color(C.accent, C.muted),
        features: FEATURES,
        anchorX: 0,
        x: colX,
        y,
        opacity: tween(0, 1, { start: 0.5 + i * 0.12, duration: 0.3, easing: ENTER }),
      }),
      text({
        id: `step-${i}-word`,
        text: s.word,
        style: 'title',
        size: 38,
        fill: color(C.ink, C.muted),
        features: FEATURES,
        anchorX: 0,
        x: colX + 64,
        y: y - 4,
        opacity: tween(0, 1, { start: 0.5 + i * 0.12, duration: 0.3, easing: ENTER }),
      }),
      text({
        id: `step-${i}-blurb`,
        text: s.blurb,
        style: 'caption',
        size: 22,
        fill: C.muted,
        anchorX: 0,
        x: colX + 64,
        y: y + 30,
        opacity: tween(0, 1, { start: 0.5 + i * 0.12, duration: 0.3, easing: ENTER }),
      }),
      text({
        id: `step-${i}-done`,
        text: '✓',
        style: 'title',
        size: 34,
        fill: C.ok,
        anchorX: 1,
        x: colX + 480,
        y,
        opacity: tween(0, 1, { start: beat.doneAt, duration: 0.2, easing: ENTER }),
      }),
    );
  });
  return nodes;
}

const SHEET = { w: 480, h: 203, x: 1585, y: 818 };

function sheet(): NodeSpec[] {
  const out = (beats[2] as Beat).outputs[0] as Beat['outputs'][number];
  const t = out.at;
  const slide = tween(SHEET.x + 760, SHEET.x, { start: t, duration: 0.55, easing: MOVE });
  return [
    text({
      id: 'sheet-label',
      text: 'data/loop-sheet.png',
      style: 'label',
      size: 20,
      fill: C.amber,
      anchorX: 0,
      x: SHEET.x - SHEET.w / 2,
      y: SHEET.y - SHEET.h / 2 - 22,
      opacity: tween(0, 1, { start: t + 0.3, duration: 0.3, easing: ENTER }),
    }),
    image({
      id: 'sheet-image',
      asset: 'sheet',
      x: slide,
      y: SHEET.y,
      width: SHEET.w,
      height: SHEET.h,
      fit: 'fill',
    }),
    rect({
      id: 'sheet-border',
      x: slide,
      y: SHEET.y,
      width: SHEET.w,
      height: SHEET.h,
      stroke: C.accent,
      strokeWidth: 2,
    }),
  ];
}

function scanlines(): NodeSpec {
  let lines = '';
  for (let y = 2; y < H; y += 4) lines += `M0 ${y}H${W}`;
  return path({
    id: 'scanlines',
    d: lines,
    fill: null,
    stroke: `${C.bg}${Math.round((T['texture.scanlines'] as number) * 0.9 * 255)
      .toString(16)
      .padStart(2, '0')}`,
    strokeWidth: 1.5,
    strokeCap: 'butt',
  });
}

export default composition({
  id: 'demo-s3-loop',
  width: W,
  height: H,
  fps: FPS,
  duration: u.duration,
  seed: 35,
  theme: { id: 'terminal' },
  anchors: u.anchors,
  assets: { sheet: { kind: 'image', src: '../data/loop-sheet.png' } },
  children: [
    rect({ id: 'ground', x: W / 2, y: H / 2, width: W, height: H, fill: C.bg }),
    row({
      id: 'kicker',
      gap: 14,
      align: 'center',
      x: 1585,
      y: 150,
      opacity: tween(0, 1, { start: 0.1, duration: 0.3, easing: ENTER }),
      children: [
        rect({ id: 'kicker-mark', width: 14, height: 14, fill: C.accent }),
        text({ id: 'kicker-label', text: 'THE AGENT LOOP', style: 'label', fill: C.accent }),
      ],
    }),
    text({
      id: 'headline',
      text: 'Check, look, read',
      style: 'headline',
      size: 48,
      fill: C.ink,
      anchorX: 0,
      x: 1340,
      y: 250,
      features: FEATURES,
      kinetic: { by: 'grapheme', from: { opacity: 0 }, stagger: 1, easing: 'linear' },
      progress: tween(0, 1, { start: 0.3, duration: 0.9, easing: 'linear' }),
    }),
    ...windowNodes(),
    ...steps(),
    ...sheet(),
    scanlines(),
    captionBar(u, { y: 990 }),
    wipe(C.accent, ENTER),
  ],
});
