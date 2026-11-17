/**
 * triangle-ar (T34a): an Arabic geometry lesson on a notebook page. The three
 * angles of a triangle add up to a straight angle: draw the triangle, name its
 * angles, draw the parallel through the apex, carry two angles across, read
 * off 180 degrees. 16:9 at 1080p30, narrated in Arabic with the fake voice;
 * the page reads right to left (title and steps on the right, the figure on
 * the left, the margin rule on the right, captions and the closing equation
 * laid out right to left). Theme: paper.
 *
 * Omni features: Arabic shaping and right-to-left text with a cluster-safe
 * grapheme reveal, a right-to-left `row`, a geometry construction built on the
 * spoken words, narration and captions in Arabic, the paper theme.
 *
 * Render: pnpm omni render examples/gallery/triangle-ar/scene.ts -o out/gallery/triangle-ar.mp4 --workers 1
 */
import { audioGraph, bus, sfx } from '@omni/audio';
import {
  at,
  composition,
  group,
  type KeyframeInput,
  keyframes,
  type NodeSpec,
  path,
  rect,
  rng,
  tween,
} from '@omni/core';
import { row } from '@omni/layout';
import { geometry } from '@omni/math';
import { captions, cueAnchor, narrationAnchors, voiceClip } from '@omni/speech';
import { loadNarration } from '@omni/speech/node';
import { text } from '@omni/text';
import { adjust } from '@omni/vector';
import { look, wordAnchor } from '../kit-a.ts';

const W = 1920;
const H = 1080;
const SEED = 35;
/** Composition time where the voice starts. */
export const NARRATION_START = 0.6;

export const narration = await loadNarration(new URL('./assets/narration.json', import.meta.url));
const n = narration;
const L = look('paper');
const INK = L.color('ink');
const MUTED = L.color('muted');
/** The three angles: 1 at the apex, 2 and 3 at the base, in the theme's blue, red pen and green. */
const C1 = L.color('accent');
const C2 = L.color('accent2');
const C3 = L.color('positive');
const BASE = L.duration('base');
const FAST = L.duration('fast');
const enter = L.easing('enter');
const KUFI = ['Noto Kufi Arabic', L.tokens['type.family.display'] as string];
const NASKH = ['Noto Naskh Arabic', L.tokens['type.family.body'] as string];

const cue = (name: string, o: { offset?: number; edge?: 'start' | 'end' } = {}) => at(cueAnchor(n, 'show', name), o);
const cueWord = (name: string) => n.cues.find((c) => c.id === cueAnchor(n, 'show', name))?.word ?? 0;
/** The anchor of the first word reading `text` at or after the cue `name`. */
const word = (name: string, spoken: string, o: { offset?: number } = {}) => at(wordAnchor(n, cueWord(name), spoken), o);
const DURATION = Math.ceil((NARRATION_START + n.duration + 1.6) * 2) / 2;

// ---------------------------------------------------------------- the figure

const A: [number, number] = [640, 340];
const B: [number, number] = [170, 790];
const C: [number, number] = [930, 790];
const RAY_L: [number, number] = [340, A[1]];
const RAY_R: [number, number] = [940, A[1]];
const ARC = 92;

const deg = (v: [number, number], from: [number, number]) =>
  (Math.atan2(v[1] - from[1], v[0] - from[0]) * 180) / Math.PI;
/** Where to put a label on the bisector of the angle at `at` between the directions `a` and `b` (degrees on screen), `r` out. */
function onBisector(at: [number, number], a: number, b: number, r: number): [number, number] {
  let mid = (a + b) / 2;
  if (Math.abs(a - b) > 180) mid += 180;
  return [at[0] + r * Math.cos((mid * Math.PI) / 180), at[1] + r * Math.sin((mid * Math.PI) / 180)];
}
const dAB = deg(B, A);
const dAC = deg(C, A);
const dBA = deg(A, B);
const dBC = deg(C, B);
const dCA = deg(A, C);
const dCB = deg(B, C);

/**
 * The construction. Elements are built in `step` order; the keyframes of `build` hit each step on the word that
 * names it: the vertices on "alef, beh, jeem", the arcs on "one, two, three", the parallel on "draw".
 */
function figure(): NodeSpec {
  const wa = word('tri', 'أ');
  const wb = word('tri', 'ب');
  const wc = word('tri', 'ج');
  const w1 = word('angles', 'واحد');
  const w2 = word('angles', 'واثنان');
  const w3 = word('angles', 'وثلاثة');
  const wParallel = word('parallel', 'ارسم');
  const wAlt = cue('alt');
  const frames: KeyframeInput<number>[] = [
    [0, 0],
    [wa, 0],
    [{ ...wa, offset: 0.35 }, 1, 'sine-out'],
    [wb, 1],
    [{ ...wb, offset: 0.35 }, 2, 'sine-out'],
    [wc, 2],
    [{ ...wc, offset: 0.35 }, 3, 'sine-out'],
    [{ ...wc, offset: 0.7 }, 3],
    [{ ...wc, offset: 2.2 }, 6, 'sine-in-out'],
    [{ ...wc, offset: 2.9 }, 7, 'sine-out'],
    [w1, 7],
    [{ ...w1, offset: 0.7 }, 8, 'sine-out'],
    [w2, 8],
    [{ ...w2, offset: 0.7 }, 9, 'sine-out'],
    [w3, 9],
    [{ ...w3, offset: 0.7 }, 10, 'sine-out'],
    [wParallel, 10],
    [{ ...wParallel, offset: 1.6 }, 11, 'sine-in-out'],
    [wAlt, 11],
    [{ ...wAlt, offset: 0.9 }, 13, 'sine-in-out'],
    [cue('straight'), 13],
    [cue('straight', { offset: 1.5 }), 14, 'sine-in-out'],
  ];
  const a1 = { kind: 'angle', radius: ARC, stroke: C1, fill: `${C1}38`, width: 5 } as const;
  const a2 = { kind: 'angle', radius: ARC, stroke: C2, fill: `${C2}38`, width: 5 } as const;
  const a3 = { kind: 'angle', radius: ARC, stroke: C3, fill: `${C3}38`, width: 5 } as const;
  return geometry({
    id: 'figure',
    stroke: INK,
    strokeWidth: 6,
    pointRadius: 10,
    pointFill: INK,
    extent: [96, 200, 1010, 900],
    build: keyframes(frames),
    elements: [
      { id: 'A', kind: 'point', at: A, step: 0 },
      { id: 'B', kind: 'point', at: B, step: 1 },
      { id: 'C', kind: 'point', at: C, step: 2 },
      { id: 'L', kind: 'point', at: RAY_L, hidden: true, step: 0 },
      { id: 'R', kind: 'point', at: RAY_R, hidden: true, step: 0 },
      { id: 'AB', kind: 'segment', from: 'A', to: 'B', step: 3 },
      { id: 'BC', kind: 'segment', from: 'B', to: 'C', step: 4 },
      { id: 'CA', kind: 'segment', from: 'C', to: 'A', step: 5 },
      { id: 'tri', kind: 'polygon', points: ['A', 'B', 'C'], fill: `${C1}12`, width: 0, step: 6 },
      { id: 'ang1', ...a1, at: 'A', from: 'B', to: 'C', marks: 1, step: 7 },
      { id: 'ang2', ...a2, at: 'B', from: 'C', to: 'A', marks: 2, step: 8 },
      { id: 'ang3', ...a3, at: 'C', from: 'A', to: 'B', marks: 3, step: 9 },
      { id: 'par', kind: 'parallel', through: 'A', to: 'BC', stroke: MUTED, dash: [14, 10], width: 4, step: 10 },
      { id: 'copy2', ...a2, at: 'A', from: 'L', to: 'B', marks: 2, step: 11 },
      { id: 'copy3', ...a3, at: 'A', from: 'C', to: 'R', marks: 3, step: 12 },
      {
        id: 'straight',
        kind: 'arc',
        center: 'A',
        radius: 172,
        start: 0,
        end: 180,
        stroke: INK,
        width: 5,
        dash: [2, 12],
        step: 13,
      },
    ],
  });
}

/** An Arabic label placed by hand next to the figure. */
function label(
  id: string,
  value: string,
  pos: [number, number],
  color: string,
  size: number,
  appear: ReturnType<typeof at>,
  weight = 700,
): NodeSpec {
  return text({
    id,
    text: value,
    font: NASKH,
    fallback: [],
    weight,
    size,
    fill: color,
    x: pos[0],
    y: pos[1],
    direction: 'rtl',
    opacity: tween(0, 1, { start: appear, duration: FAST, easing: 'sine-out' }),
    scale: tween(0.7, 1, { start: appear, duration: BASE * 0.7, easing: enter }),
  });
}

function labels(): NodeSpec[] {
  const wa = word('tri', 'أ');
  const wb = word('tri', 'ب');
  const wc = word('tri', 'ج');
  const w1 = word('angles', 'واحد');
  const w2 = word('angles', 'واثنان');
  const w3 = word('angles', 'وثلاثة');
  const r = ARC + 46;
  const at1 = onBisector(A, dAB, dAC, r);
  const at2 = onBisector(B, dBA, dBC, r + 6);
  const at3 = onBisector(C, dCA, dCB, r + 6);
  const copy2 = onBisector(A, 180, dAB, r + 6);
  const copy3 = onBisector(A, dAC, 0, r);
  return [
    label('name-a', 'أ', [A[0], A[1] - 56], INK, 66, wa),
    label('name-b', 'ب', [B[0] - 44, B[1] + 42], INK, 66, wb),
    label('name-c', 'ج', [C[0] + 44, C[1] + 42], INK, 66, wc),
    label('num-1', '١', at1, C1, 54, w1, 800),
    label('num-2', '٢', at2, C2, 54, w2, 800),
    label('num-3', '٣', at3, C3, 54, w3, 800),
    label('copy-2', '٢', copy2, C2, 54, cue('copy'), 800),
    label('copy-3', '٣', copy3, C3, 54, cue('copy', { offset: 0.35 }), 800),
    label('straight-180', '١٨٠°', [A[0], A[1] + 255], INK, 78, cue('straight', { offset: 1.2 }), 800),
  ];
}

// ---------------------------------------------------------------- the page

/** A hand-drawn rule: slightly bowed, ends jittered, the same on every frame. */
function penLine(id: string, x1: number, x2: number, y: number, bow = 4): string {
  const r = rng(SEED, id, 'line');
  const j = () => r.range(-2, 2);
  const b = r.range(-bow, bow);
  const f = (v: number) => v.toFixed(1);
  return `M ${f(x1)} ${f(y + j())} C ${f(x1 + (x2 - x1) * 0.33)} ${f(y + b + j())} ${f(x1 + (x2 - x1) * 0.68)} ${f(y - b + j())} ${f(x2)} ${f(y + j())}`;
}

/** The notebook: warm paper with the theme's grain, faint ruled lines, and the margin rule on the right. */
function page(): NodeSpec {
  const lines: string[] = [];
  for (let y = 144; y < H - 20; y += 54) lines.push(`M 0 ${y} H ${W}`);
  return group({
    id: 'page',
    children: [
      group({
        id: 'paper',
        children: [
          rect({ id: 'sheet', x: W / 2, y: H / 2, width: W, height: H, fill: L.color('bg') }),
          adjust('grain', {
            id: 'paper-grain',
            amount: (L.tokens['texture.paper'] as number) * 0.08,
            size: 3,
            phase: 0,
          }),
        ],
      }),
      path({ id: 'ruled', d: lines.join(' '), stroke: L.alpha('grid', 0.5), strokeWidth: 2, fill: null }),
      path({ id: 'margin', d: `M 1752 0 V ${H}`, stroke: L.alpha('accent2', 0.5), strokeWidth: 3, fill: null }),
    ],
  });
}

const RIGHT = 1660;

function title(): NodeSpec[] {
  const appear = cue('title');
  return [
    text({
      id: 'title',
      text: 'مجموع زوايا المثلث',
      font: KUFI,
      fallback: [],
      weight: 800,
      size: 96,
      fill: INK,
      x: RIGHT,
      y: 150,
      anchorX: 1,
      direction: 'rtl',
      kinetic: { by: 'grapheme', stagger: 0.3, easing: 'sine-out' },
      progress: tween(0, 1, { start: appear, duration: BASE * 2, easing: 'linear' }),
    }),
    path({
      id: 'title-rule',
      d: penLine('title-rule', RIGHT, 1040, 222, 5),
      stroke: C2,
      strokeWidth: 6,
      strokeCap: 'round',
      fill: null,
      trimEnd: tween(0, 1, { start: cue('title', { offset: 1.0 }), duration: 0.9, easing: 'sine-out' }),
    }),
  ];
}

/** The numbered steps on the right. The current one is ink, the ones before it fade to the muted ink. */
const STEPS: ReadonlyArray<readonly [string, string, string]> = [
  ['tri', '١', 'نرسم المثلث أ ب ج'],
  ['angles', '٢', 'نرقم زواياه: ١ و ٢ و ٣'],
  ['parallel', '٣', 'من أ نرسم موازيا لـ ب ج'],
  ['alt', '٤', 'المتبادلتان داخليا متساويتان'],
  ['straight', '٥', 'ثلاث زوايا تملأ مستقيما'],
];

function steps(): NodeSpec[] {
  return STEPS.flatMap(([name, digit, line], i) => {
    const y = 340 + i * 96;
    const next = STEPS[i + 1];
    const done = next === undefined ? cue('sum') : cue(next[0]);
    const appear = cue(name);
    return [
      text({
        id: `step-digit-${i + 1}`,
        text: digit,
        font: KUFI,
        fallback: [],
        weight: 800,
        size: 50,
        fill: C2,
        x: 1708,
        y,
        direction: 'rtl',
        opacity: tween(0, 1, { start: appear, duration: FAST }),
        scale: tween(0.6, 1, { start: appear, duration: BASE, easing: enter }),
      }),
      text({
        id: `step-${i + 1}`,
        text: line,
        font: NASKH,
        fallback: [],
        weight: 600,
        size: 50,
        fill: keyframes([
          [0, INK],
          [done, INK],
          [{ ...done, offset: BASE }, MUTED, 'sine-in-out'],
        ]),
        x: RIGHT,
        y,
        anchorX: 1,
        direction: 'rtl',
        kinetic: { by: 'word', from: { opacity: 0, x: 40 }, stagger: 0.4, easing: enter },
        progress: tween(0, 1, { start: appear, duration: BASE * 1.4, easing: 'linear' }),
      }),
    ];
  });
}

/** The question the lesson answers, asked before the triangle exists: 1 + 2 + 3 = ?, in the angles' colors. */
function question(): NodeSpec {
  const parts: Array<readonly [string, string]> = [
    ['١', C1],
    ['+', INK],
    ['٢', C2],
    ['+', INK],
    ['٣', C3],
    ['=', INK],
    ['؟', C2],
  ];
  return group({
    id: 'question',
    opacity: keyframes([
      [0, 1],
      [cue('tri'), 1],
      [cue('tri', { offset: 0.7 }), 0, 'sine-in'],
    ]),
    children: [
      row({
        id: 'question-row',
        direction: 'rtl',
        gap: 34,
        align: 'center',
        x: 560,
        y: 560,
        children: parts.map(([value, color], i) =>
          text({
            id: `question-${i}`,
            text: value,
            font: KUFI,
            fallback: [],
            weight: 800,
            size: 150,
            fill: color,
            direction: 'rtl',
            opacity: tween(0, 1, {
              start: cue('title', { offset: 1.9 + i * 0.22 }),
              duration: BASE,
              easing: 'sine-out',
            }),
            scale: tween(0.8, 1, { start: cue('title', { offset: 1.9 + i * 0.22 }), duration: BASE, easing: enter }),
          }),
        ),
      }),
    ],
  });
}

/** 1 + 2 + 3 = 180°, a right-to-left row: the first term is at the right. */
function sum(): NodeSpec {
  const parts: Array<readonly [string, string]> = [
    ['١', C1],
    ['+', INK],
    ['٢', C2],
    ['+', INK],
    ['٣', C3],
    ['=', INK],
    ['١٨٠°', INK],
  ];
  return group({
    id: 'sum',
    children: [
      row({
        id: 'sum-row',
        direction: 'rtl',
        gap: 22,
        align: 'center',
        x: 1352,
        y: 846,
        children: parts.map(([value, color], i) =>
          text({
            id: `sum-${i}`,
            text: value,
            font: KUFI,
            fallback: [],
            weight: 800,
            size: 80,
            fill: color,
            direction: 'rtl',
            opacity: tween(0, 1, {
              start: i === parts.length - 1 ? word('sum', 'مئة') : cue('sum', { offset: i * 0.28 }),
              duration: FAST,
              easing: 'sine-out',
            }),
          }),
        ),
      }),
      path({
        id: 'sum-rule',
        d: `${penLine('sum-rule-1', 1650, 1030, 916, 5)} ${penLine('sum-rule-2', 1630, 1060, 932, 5)}`,
        stroke: C2,
        strokeWidth: 5,
        strokeCap: 'round',
        fill: null,
        trimEnd: tween(0, 1, { start: word('sum', 'مئة', { offset: 0.4 }), duration: 0.9, easing: 'sine-out' }),
      }),
    ],
  });
}

// ---------------------------------------------------------------- sound

function sound() {
  const hit = (
    role: Parameters<typeof sfx>[0],
    id: string,
    start: ReturnType<typeof at>,
    extra: { gain?: number; pitch?: number } = {},
  ) => sfx(role, start, { id: `sfx-${id}`, palette: L.palette, ...extra });
  const sounds = [
    hit('typing', 'title', cue('title')),
    hit('appear', 'a', word('tri', 'أ')),
    hit('appear', 'b', word('tri', 'ب'), { pitch: 2 }),
    hit('appear', 'c', word('tri', 'ج'), { pitch: 4 }),
    hit('click', 'one', word('angles', 'واحد')),
    hit('click', 'two', word('angles', 'واثنان'), { pitch: 2 }),
    hit('click', 'three', word('angles', 'وثلاثة'), { pitch: 4 }),
    hit('swipe', 'parallel', word('parallel', 'ارسم')),
    hit('highlight', 'alt', cue('alt'), { gain: -4 }),
    hit('appear', 'copy', cue('copy')),
    hit('transition', 'straight', cue('straight'), { gain: -6 }),
    hit('success', 'sum', word('sum', 'مئة'), { gain: -2 }),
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
  id: 'gallery-triangle-ar',
  width: W,
  height: H,
  fps: 30,
  duration: DURATION,
  seed: SEED,
  theme: { id: 'paper' },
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
    page(),
    ...title(),
    question(),
    ...steps(),
    figure(),
    ...labels(),
    sum(),
    captions({
      id: 'captions',
      narration: n,
      x: W / 2,
      y: 1012,
      size: 50,
      font: NASKH,
      maxLines: 1,
      maxChars: 56,
    }),
  ],
});
