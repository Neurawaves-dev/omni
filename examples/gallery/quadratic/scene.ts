/**
 * quadratic (T34a): the quadratic formula derived step by step on a chalkboard,
 * then tried on x^2 - 3x + 2 = 0 with its parabola. 16:9 at 1080p30, narrated
 * with the fake voice; every step lands on the word that names it (cue anchors).
 *
 * Omni features: term morphs by id (@omni/math `tex`), a plot drawn on with
 * its roots (`plot.*`), cue anchors from a narration, kinetic text, captions
 * that light the spoken word, a synthesized sound palette, the chalk theme.
 *
 * Render: pnpm omni render examples/gallery/quadratic/scene.ts -o out/gallery/quadratic.mp4 --workers 1
 */
import { audioGraph, bus, sfx } from '@omni/audio';
import {
  at,
  composition,
  ellipse,
  group,
  type KeyframeInput,
  keyframes,
  type NodeSpec,
  path,
  rect,
  rng,
  spring,
  tween,
} from '@omni/core';
import { axes, grid, plotFunction, tex } from '@omni/math';
import { captions, cueAnchor, narrationAnchors, voiceClip } from '@omni/speech';
import { loadNarration } from '@omni/speech/node';
import { text } from '@omni/text';
import { look, wordAnchor } from '../kit-a.ts';

const W = 1920;
const H = 1080;
const SEED = 34;
/** Composition time where the voice starts. */
export const NARRATION_START = 0.6;

export const narration = await loadNarration(new URL('./assets/narration.json', import.meta.url));
const n = narration;
const L = look('chalk');
const INK = L.color('ink');
const MUTED = L.color('muted');
const YELLOW = L.color('accent');
const BLUE = L.color('accent2');
const GREEN = L.color('positive');
/** Term colors: a is yellow, b is blue, c is green, wherever they appear. */
const TERMS = { a: YELLOW, b: BLUE, c: GREEN };

const cue = (name: string, o: { offset?: number; edge?: 'start' | 'end' } = {}) => at(cueAnchor(n, 'show', name), o);
const enter = L.easing('enter');
const move = L.easing('move');
const FAST = L.duration('fast');
const BASE = L.duration('base');
const DURATION = Math.ceil((NARRATION_START + n.duration + 1.6) * 2) / 2;

// ---------------------------------------------------------------- chalk marks

/** A hand-drawn line: a gentle bow and a little jitter at both ends, the same every frame (seeded). */
function chalkLine(id: string, x1: number, y1: number, x2: number, y2: number, bow = 5): string {
  const r = rng(SEED, id, 'line');
  const j = () => r.range(-2.5, 2.5);
  const b = r.range(-bow, bow);
  const c = (u: number) => [x1 + (x2 - x1) * u + j(), y1 + (y2 - y1) * u + b * Math.sin(Math.PI * u) + j()] as const;
  const [c1x, c1y] = c(0.33);
  const [c2x, c2y] = c(0.68);
  return `M ${(x1 + j()).toFixed(1)} ${(y1 + j()).toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${(x2 + j()).toFixed(1)} ${(y2 + j()).toFixed(1)}`;
}

/** A hand-drawn rounded box, drawn as one stroke that overshoots where it started. */
function chalkBox(id: string, cx: number, cy: number, w: number, h: number): string {
  const r = rng(SEED, id, 'box');
  const j = () => r.range(-4, 4);
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  const k = 34;
  const p = (x: number, y: number) => `${(x + j()).toFixed(1)} ${(y + j()).toFixed(1)}`;
  return [
    `M ${p(x0 + k + 20, y0)}`,
    `L ${p(x1 - k, y0)} Q ${p(x1, y0)} ${p(x1, y0 + k)}`,
    `L ${p(x1, y1 - k)} Q ${p(x1, y1)} ${p(x1 - k, y1)}`,
    `L ${p(x0 + k, y1)} Q ${p(x0, y1)} ${p(x0, y1 - k)}`,
    `L ${p(x0, y0 + k)} Q ${p(x0, y0)} ${p(x0 + k + 30, y0 - 3)}`,
  ].join(' ');
}

/** A chalk-drawn ring around a point, for the roots: a smooth curve through jittered points that overshoots its start. */
const ring = (id: string, radius: number): string => {
  const r = rng(SEED, id, 'ring');
  const count = 12;
  const pts = Array.from({ length: count + 3 }, (_, i) => {
    const a = (i / count) * Math.PI * 2.16 - Math.PI / 2;
    const rad = radius + r.range(-1.5, 1.5) + i * 0.4;
    return [Math.cos(a) * rad, Math.sin(a) * rad] as const;
  });
  // Catmull-Rom through the points, written as cubic segments.
  const f = (v: number) => v.toFixed(1);
  let d = `M ${f(pts[1]?.[0] ?? 0)} ${f(pts[1]?.[1] ?? 0)}`;
  for (let i = 1; i < pts.length - 2; i++) {
    const [p0, p1, p2, p3] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]] as [
      readonly [number, number],
      readonly [number, number],
      readonly [number, number],
      readonly [number, number],
    ];
    d += ` C ${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
};

/** The board: the theme's slate, soft eraser smudges, and a fine dust of chalk, all static. */
function board(): NodeSpec {
  const r = rng(SEED, 'board', 'smudge');
  const smudges = Array.from({ length: 9 }, (_, i) =>
    ellipse({
      id: `smudge-${i}`,
      x: r.range(0, W),
      y: r.range(60, H - 60),
      width: r.range(520, 1100),
      height: r.range(120, 260),
      rotation: r.range(-24, 24),
      fill: {
        type: 'radial',
        center: [0, 0],
        radius: 1,
        stops: [
          { offset: 0, color: L.alpha('ink', 0.05) },
          { offset: 1, color: L.alpha('ink', 0) },
        ],
      },
    }),
  );
  const dust = (id: string, count: number, width: number, a: number) => {
    const d = rng(SEED, 'board', id);
    let data = '';
    for (let i = 0; i < count; i++) data += `M ${d.range(0, W).toFixed(0)} ${d.range(0, H).toFixed(0)} l 0.1 0 `;
    return path({
      id,
      d: data,
      stroke: L.alpha('ink', a),
      strokeWidth: width,
      strokeCap: 'round',
      fill: null,
    });
  };
  return group({
    id: 'board',
    children: [
      rect({ id: 'slate', x: W / 2, y: H / 2, width: W, height: H, fill: L.color('bg') }),
      ...smudges,
      dust('dust-fine', 900, 1.6, 0.16),
      dust('dust-mid', 380, 2.6, 0.1),
      dust('dust-coarse', 110, 4.2, 0.06),
    ],
  });
}

// ---------------------------------------------------------------- the derivation

const STEPS = [
  '{{a: a}}x^2 + {{b: b}}x + {{c: c}} = 0',
  'x^2 + \\frac{{{b: b}}}{{{a: a}}}x + \\frac{{{c: c}}}{{{a: a}}} = 0',
  '\\left(x + \\frac{{{b: b}}}{2{{a: a}}}\\right)^2 = \\frac{{{b: b}}^2 - 4{{a: a}}{{c: c}}}{4{{a: a}}^2}',
  'x + \\frac{{{b: b}}}{2{{a: a}}} = \\pm\\frac{\\sqrt{{{b: b}}^2 - 4{{a: a}}{{c: c}}}}{2{{a: a}}}',
  'x = \\frac{-{{b: b}} \\pm \\sqrt{{{b: b}}^2 - 4{{a: a}}{{c: c}}}}{2{{a: a}}}',
] as const;
/** The same formula with the numbers of x^2 - 3x + 2 = 0 put in, then simplified. */
const PLUGGED = 'x = \\frac{-({{b: -3}}) \\pm \\sqrt{({{b: -3}})^2 - 4({{a: 1}})({{c: 2}})}}{2({{a: 1}})}';
const SIMPLE = 'x = \\frac{3 \\pm 1}{2}';

/** Which cue brings each expression, and how long its morph takes. */
const MORPHS: ReadonlyArray<readonly [string, string, number]> = [
  ['divide', STEPS[1], 1.0],
  ['square', STEPS[2], 1.1],
  ['root', STEPS[3], 1.1],
  ['solve', STEPS[4], 1.1],
  ['plug', PLUGGED, 0.7],
  ['simplify', SIMPLE, 0.6],
];

function derivationFrames(): KeyframeInput<string>[] {
  const frames: KeyframeInput<string>[] = [];
  let previous: string = STEPS[0];
  for (const [name, expression, morph] of MORPHS) {
    frames.push([cue(name), previous], [cue(name, { offset: morph }), expression, 'cubic-in-out']);
    previous = expression;
  }
  return frames;
}

const EQ_SIZE = 112;
/** Written on in chalk: a thin outline draws first, then the fill comes in and the outline goes. */
const eq = tex({
  id: 'eq',
  size: EQ_SIZE,
  fill: keyframes([
    [0, L.alpha('ink', 0)],
    [cue('eq', { offset: 0.5 }), L.alpha('ink', 0)],
    [cue('eq', { offset: 1.3 }), INK, 'cubic-out'],
  ]),
  stroke: INK,
  strokeWidth: keyframes([
    [0, 2.4],
    [cue('eq', { offset: 1.3 }), 2.4],
    [cue('eq', { offset: 1.9 }), 0, 'sine-out'],
  ]),
  trimEnd: tween(0, 1, { start: cue('eq'), duration: 1.3, easing: 'sine-in-out' }),
  colors: keyframes<Record<string, string>>([
    [0, {}],
    [cue('start'), TERMS, 'hold'],
  ]),
  tex: keyframes(derivationFrames()),
});

/** The formula's box and its group, which moves left and shrinks when the example starts. */
const FORMULA_W = 1030;
const formula = group({
  id: 'formula',
  x: tween(960, 560, { start: cue('try'), duration: BASE * 1.6, easing: move }),
  y: tween(590, 600, { start: cue('try'), duration: BASE * 1.6, easing: move }),
  scale: tween(1, 0.56, { start: cue('try'), duration: BASE * 1.6, easing: move }),
  children: [
    eq,
    path({
      id: 'formula-box',
      d: chalkBox('formula-box', 0, 6, FORMULA_W + 120, 350),
      stroke: YELLOW,
      strokeWidth: 6,
      strokeCap: 'round',
      strokeJoin: 'round',
      fill: null,
      trimEnd: tween(0, 1, { start: cue('formula'), duration: 0.9, easing: 'sine-in-out' }),
      opacity: keyframes([
        [0, 1],
        [cue('try'), 1],
        [cue('try', { offset: 0.5 }), 0, 'sine-out'],
      ]),
    }),
  ],
});

// ---------------------------------------------------------------- notes, title, tracker

const NOTES: ReadonlyArray<readonly [string, string, string]> = [
  ['start', 'start with this', MUTED],
  ['divide', 'divide everything by a', BLUE],
  ['square', 'complete the square', BLUE],
  ['root', 'take the square root', BLUE],
  ['solve', 'solve for x', BLUE],
  ['formula', 'the quadratic formula', YELLOW],
];

function notes(): NodeSpec[] {
  return NOTES.map(([name, line, color], i) => {
    const next = NOTES[i + 1];
    const out = next === undefined ? cue('try') : cue(next[0]);
    return text({
      id: `note-${name}`,
      text: line,
      style: 'title',
      fill: color,
      x: 960,
      y: 305,
      opacity: keyframes([
        [0, 0],
        [cue(name), 0],
        [cue(name, { offset: FAST * 1.4 }), 1, 'sine-out'],
        [out, 1],
        [{ ...out, offset: (out.offset ?? 0) + FAST }, 0, 'sine-in'],
      ]),
      kinetic: { by: 'word', from: { opacity: 0, y: 18 }, stagger: 0.4, easing: enter },
      progress: tween(0, 1, { start: cue(name), duration: BASE, easing: 'linear' }),
    });
  });
}

function title(): NodeSpec[] {
  return [
    text({
      id: 'title',
      text: 'The quadratic formula',
      style: 'headline',
      x: 140,
      y: 128,
      anchorX: 0,
      kinetic: { by: 'grapheme', from: { opacity: 0, y: 16 }, stagger: 0.55, easing: 'sine-out' },
      progress: tween(0, 1, { start: 0.2, duration: 1.4, easing: 'linear' }),
    }),
    path({
      id: 'title-rule',
      d: chalkLine('title-rule', 140, 188, 830, 188, 6),
      stroke: YELLOW,
      strokeWidth: 5,
      strokeCap: 'round',
      fill: null,
      trimEnd: tween(0, 1, { start: 1.3, duration: 0.7, easing: 'sine-out' }),
    }),
  ];
}

/** Four chalk circles, one per step; each fills in when its step arrives. */
function tracker(): NodeSpec {
  const marks = ['divide', 'square', 'root', 'solve'];
  return group({
    id: 'tracker',
    opacity: keyframes([
      [0, 1],
      [cue('try'), 1],
      [cue('try', { offset: BASE }), 0, 'sine-out'],
    ]),
    children: marks.map((name, i) => {
      const x = 1476 + i * 84;
      return group({
        id: `step-${i + 1}`,
        x,
        y: 128,
        children: [
          ellipse({
            width: 56,
            height: 56,
            fill: YELLOW,
            scale: spring(0, 1, { start: cue(name), duration: 0.5, bounce: 0.3 }),
          }),
          path({
            d: ring(`tracker-${i}`, 28),
            stroke: L.alpha('ink', 0.7),
            strokeWidth: 4,
            strokeCap: 'round',
            fill: null,
            trimEnd: tween(0, 1, { start: 0.5 + i * 0.12, duration: 0.5, easing: 'sine-out' }),
          }),
          text({
            text: String(i + 1),
            style: 'body',
            size: 38,
            fill: keyframes([
              [0, INK],
              [cue(name), INK],
              [cue(name, { offset: 0.2 }), L.color('bg'), 'sine-out'],
            ]),
            y: 2,
          }),
        ],
      });
    }),
  });
}

// ---------------------------------------------------------------- the example: numbers and a plot

const P = {
  x: 1430,
  y: 580,
  width: 600,
  height: 450,
  xRange: [-0.5, 3.5] as [number, number],
  yRange: [-0.75, 2.25] as [number, number],
};
/** Pixels of the plot box for a point of the parabola. */
const plotXY = (x: number, y: number): [number, number] => [
  P.x + ((x - -0.5) / 4 - 0.5) * P.width,
  P.y - ((y - -0.75) / 3 - 0.5) * P.height,
];

function example(): NodeSpec[] {
  const problem = tex({
    id: 'problem',
    x: 560,
    y: 270,
    size: 80,
    tex: 'x^2 - 3x + 2 = 0',
    stroke: INK,
    strokeWidth: 1.6,
    trimEnd: tween(0, 1, { start: cue('try'), duration: 1.1, easing: 'sine-in-out' }),
    opacity: tween(0, 1, { start: cue('try'), duration: 0.2 }),
  });
  const chip = (id: string, label: string, color: string, x: number, anchor: string) =>
    tex({
      id,
      x,
      y: 392,
      size: 64,
      fill: color,
      tex: label,
      opacity: tween(0, 1, { start: at(anchor), duration: FAST }),
      scale: spring(0.6, 1, { start: at(anchor), duration: 0.5, bounce: 0.35 }),
    });
  const from = n.cues.find((c) => c.id === cueAnchor(n, 'show', 'numbers'))?.word ?? 0;
  const chips = [
    chip('chip-a', 'a = 1', YELLOW, 310, cueAnchor(n, 'show', 'numbers')),
    chip('chip-b', 'b = -3', BLUE, 560, wordAnchor(n, from + 4, 'b')),
    chip('chip-c', 'c = 2', GREEN, 810, wordAnchor(n, from + 8, 'c')),
  ];
  const root = (id: string, x: number, anchor: string) => {
    const [px, py] = plotXY(x, 0);
    return group({
      id,
      x: px,
      y: py,
      children: [
        ellipse({
          width: 26,
          height: 26,
          fill: GREEN,
          scale: spring(0, 1, { start: at(anchor), duration: 0.5, bounce: 0.45 }),
        }),
        path({
          d: ring(id, 30),
          stroke: GREEN,
          strokeWidth: 4,
          strokeCap: 'round',
          fill: null,
          trimEnd: tween(0, 1, { start: cue('check'), duration: 0.6, easing: 'sine-out' }),
        }),
        tex({
          x: 0,
          y: 78,
          size: 48,
          fill: GREEN,
          tex: `x = ${x}`,
          opacity: tween(0, 1, { start: at(anchor, { offset: 0.2 }), duration: BASE }),
        }),
      ],
    });
  };
  const two = wordAnchor(n, n.cues.find((c) => c.id === cueAnchor(n, 'show', 'roots'))?.word ?? 0, 'two');
  const one = wordAnchor(n, n.cues.find((c) => c.id === cueAnchor(n, 'show', 'roots'))?.word ?? 0, 'one');
  const plot = group({
    id: 'plot',
    children: [
      grid({
        ...P,
        xStep: 1,
        yStep: 1,
        stroke: L.alpha('ink', 0.14),
        strokeWidth: 2,
        draw: tween(0, 1, { start: cue('try', { offset: 1.2 }), duration: 1.2, easing: 'sine-out' }),
      }),
      axes({
        ...P,
        xStep: 1,
        yStep: 1,
        stroke: INK,
        strokeWidth: 4,
        labelFill: MUTED,
        labelSize: 26,
        draw: tween(0, 1, { start: cue('try', { offset: 1.2 }), duration: 1.2, easing: 'sine-out' }),
      }),
      plotFunction({
        ...P,
        id: 'parabola',
        fn: 'x^2 - 3x + 2',
        stroke: BLUE,
        strokeWidth: 7,
        draw: tween(0, 1, { start: cue('plug'), duration: 1.5, easing: 'sine-in-out' }),
      }),
      tex({
        id: 'parabola-label',
        x: 1430,
        y: 392,
        size: 40,
        fill: BLUE,
        tex: 'y = x^2 - 3x + 2',
        opacity: tween(0, 1, { start: cue('plug', { offset: 0.3 }), duration: BASE }),
      }),
      root('root-1', 1, one),
      root('root-2', 2, two),
    ],
  });
  const result = tex({
    id: 'result',
    x: 560,
    y: 820,
    size: 92,
    fill: GREEN,
    tex: 'x = 2 \\quad\\text{or}\\quad x = 1',
    stroke: GREEN,
    strokeWidth: 1.6,
    trimEnd: tween(0, 1, { start: cue('roots'), duration: 1.1, easing: 'sine-in-out' }),
    opacity: tween(0, 1, { start: cue('roots'), duration: 0.2 }),
  });
  return [problem, ...chips, plot, result];
}

// ---------------------------------------------------------------- sound

function sound() {
  const hit = (role: Parameters<typeof sfx>[0], name: string, extra: { gain?: number; pitch?: number } = {}) =>
    sfx(role, cue(name), { id: `sfx-${name}`, palette: L.palette, ...extra });
  const sounds = [
    hit('appear', 'eq'),
    hit('highlight', 'start', { gain: -6 }),
    hit('appear', 'divide'),
    hit('appear', 'square', { pitch: 1 }),
    hit('appear', 'root', { pitch: 2 }),
    hit('appear', 'solve', { pitch: 3 }),
    hit('success', 'formula', { gain: -4 }),
    hit('transition', 'try', { gain: -6 }),
    hit('appear', 'numbers'),
    hit('appear', 'plug'),
    hit('appear', 'simplify', { pitch: 2 }),
    hit('success', 'roots', { gain: -4 }),
    hit('highlight', 'check', { gain: -6 }),
  ];
  return audioGraph({
    nodes: [
      voiceClip(n, { id: 'voice', asset: 'voice', start: NARRATION_START }),
      ...sounds,
      bus({ id: 'master', inputs: ['voice', ...sounds.map((s) => s.id)] }),
    ],
    output: 'master',
    master: { normalize: { platform: 'youtube' } },
  });
}

export default composition({
  id: 'gallery-quadratic',
  width: W,
  height: H,
  fps: 30,
  duration: DURATION,
  seed: SEED,
  theme: { id: 'chalk' },
  anchors: narrationAnchors(n, { start: NARRATION_START }),
  assets: {
    voice: {
      kind: 'audio',
      src: 'assets/narration.wav',
      duration: n.duration,
      ...(n.sha256 === undefined ? {} : { sha256: n.sha256 }),
    },
  },
  audio: sound(),
  children: [
    board(),
    ...title(),
    tracker(),
    ...notes(),
    formula,
    ...example(),
    captions({ id: 'captions', narration: n, x: W / 2, y: 1010, size: 52, maxChars: 40 }),
  ],
});
