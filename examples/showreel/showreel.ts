/**
 * The Omni showreel: offline and live motion from one engine, about two minutes. Everything on screen is an Omni
 * composition: the gallery pieces and the live episode are nested scenes (`nest`), shifted to the moment shown, so
 * the reel is drawn, not filmed. The live parts are the recorded session of Claude Haiku 5.5 driving Omni through
 * an ACP harness, replayed from its log with its own voice. Every number is read from a file: the session log
 * (examples/live-agent/film.ts FACTS) and the throughput benchmark (data/bench.json).
 *
 *   node examples/showreel/narrate.ts   (once, with SHOWREEL_VOICE_MODULE)
 *   omni render examples/showreel/showreel.ts -o out/showreel/omni-showreel.mp4 --workers 2
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { audioGraph, bus, clip, duck, fade as fadeNode, gain, reverb, sfx, synth } from '@omni/audio';
import {
  type AssetRef,
  type Composition,
  composition,
  ellipse,
  group,
  keyframes,
  type NodeSpec,
  nest,
  path,
  rect,
} from '@omni/core';
import '@omni/math';
import { captions, type NarrationData, narrationAnchors } from '@omni/speech';
import { text } from '@omni/text';
import { getTheme, soundPalette } from '@omni/themes';
import { BASS, HAT, notes, PAD, PLUCK } from '../demo/music.ts';
import blueprintScene from '../gallery/blueprint-system/scene.ts';
import dataStoryScene from '../gallery/data-story/scene.ts';
import kineticScene from '../gallery/kinetic-title/scene.ts';
import quadraticScene from '../gallery/quadratic/scene.ts';
import triangleScene from '../gallery/triangle-ar/scene.ts';
import verticalScene from '../gallery/vertical-short/scene.ts';
import episodeScene, { FACTS } from '../live-agent/film.ts';

const W = 1920;
const H = 1080;
const FPS = 30;
const C = {
  cyan: '#22d3ee',
  pink: '#f472b6',
  amber: '#fbbf24',
  green: '#4ade80',
  ink: '#f1f5f9',
  muted: '#8794ad',
  line: '#1d2840',
  card: '#0b1222',
};
const SANS = ['Inter'];
const MONO = ['JetBrains Mono'];
const here = (p: string) => fileURLToPath(new URL(`./${p}`, import.meta.url));
const narr = (id: string): NarrationData => JSON.parse(readFileSync(here(`data/narration/${id}.json`), 'utf8'));

/** A nested copy without sound: the reel has its own mix, and nested audio assets would collide. */
function silent(c: Composition): Composition {
  const assets = Object.fromEntries(Object.entries(c.assets).filter(([, a]) => a.kind !== 'audio'));
  const { audio: _audio, ...rest } = c as Composition & { audio?: unknown };
  return { ...rest, assets } as Composition;
}
const blueprint = silent(blueprintScene);
const dataStory = silent(dataStoryScene);
const kinetic = silent(kineticScene);
const quadratic = silent(quadraticScene);
const triangle = silent(triangleScene);
const vertical = silent(verticalScene);
const episode = silent(episodeScene);

// ---- the clock ----------------------------------------------------------------------------------------------------
const LEAD = 0.35;
const TAIL = 0.5;
const N = {
  cold: narr('r1-cold'),
  offline: narr('r3-offline'),
  live: narr('r5-live'),
  cut: narr('r7-cut'),
  after: narr('r8-after'),
  rate: narr('r9-rate'),
  byok: narr('r10-byok'),
  close: narr('r11-close'),
};
const viewerStart = FACTS.viewerStart ?? 60;
const answerWord = FACTS.answerWord ?? viewerStart + 9;
/**
 * The live excerpts, in episode time. The second one cuts the agent's re-planning (from 1 s after the transcript
 * shows to just before the answer) when it is longer than 1.5 s, with a label on screen; the episode keeps it.
 */
const sentences = FACTS.sentences;
const doneSentences = sentences.filter((s) => s.complete);
/** The end of the last complete sentence that ends by `t`. */
const sentenceEndBy = (t: number): number =>
  Math.max(...doneSentences.filter((s) => s.end <= t).map((s) => s.end), FACTS.firstWord);
/** Both excerpts start and end on sentence boundaries, so no one is cut off in the middle of a word the film chose. */
const EX_A = { from: FACTS.firstWord - 0.3, to: sentenceEndBy(FACTS.firstWord + 12.5) + 0.25 };
const heardAt = (FACTS.viewerEnd ?? viewerStart + 4) + (FACTS.asrSeconds ?? 0.6);
const CUT = { from: heardAt + 1.0, to: answerWord - 0.37 };
/**
 * The viewer sample is one connected story: the tutor is heard explaining (the two sentences before the viewer
 * speaks), the viewer cuts in, the tutor is stopped mid-word, the question appears as it is transcribed, and the
 * display changes to the answer. It ends after the answer's second sentence, where the answer's own picture starts.
 */
const explained = doneSentences.filter((s) => s.end < viewerStart);
const answered = doneSentences.filter((s) => s.start >= answerWord - 0.1);
const EX_B = {
  from: (explained[explained.length - 2]?.start ?? viewerStart - 5) - 0.15,
  to: ((answered[1] ?? answered[0])?.end ?? answerWord + 8) + 0.3,
  cut: CUT.to - CUT.from > 1.5 ? CUT : null,
};
/** "1:05" for an episode time of 65 s. */
const minSec = (t: number): string => {
  const s = Math.round(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const cutLen = EX_B.cut === null ? 0 : EX_B.cut.to - EX_B.cut.from;
/** Seconds into the second excerpt where the cut is (its first part's length). */
const cutAt = EX_B.cut === null ? EX_B.to - EX_B.from : EX_B.cut.from - EX_B.from;

type Unit = { id: string; dur: number; n?: NarrationData; voiceAt?: number };
const units: Unit[] = [
  { id: 'cold', n: N.cold, dur: LEAD + 0.25 + N.cold.duration + TAIL, voiceAt: LEAD + 0.25 },
  { id: 'title', dur: 3.4 },
  { id: 'offline', n: N.offline, dur: LEAD + N.offline.duration + TAIL + 0.4, voiceAt: LEAD },
  { id: 'montage', dur: 6.4 },
  { id: 'live', n: N.live, dur: LEAD + N.live.duration + TAIL + 0.2, voiceAt: LEAD },
  { id: 'exA', dur: EX_A.to - EX_A.from },
  { id: 'exB', n: N.cut, dur: EX_B.to - EX_B.from - cutLen, voiceAt: 0.25 },
  { id: 'after', n: N.after, dur: LEAD + N.after.duration + TAIL + 0.3, voiceAt: LEAD },
  { id: 'rate', n: N.rate, dur: LEAD + N.rate.duration + TAIL + 0.6, voiceAt: LEAD },
  { id: 'byok', n: N.byok, dur: LEAD + N.byok.duration + TAIL + 0.6, voiceAt: LEAD },
  { id: 'close', n: N.close, dur: LEAD + N.close.duration + 2.6, voiceAt: LEAD },
];
const start: Record<string, number> = {};
let clock = 0;
for (const u of units) {
  u.dur = Math.ceil(u.dur * FPS) / FPS;
  start[u.id] = clock;
  clock += u.dur;
}
const TOTAL = clock;
const S = (id: string) => start[id] as number;
const E = (id: string) => (start[id] as number) + (units.find((u) => u.id === id)?.dur ?? 0);
/** Film time of a narration mark of a unit. */
const mark = (id: string, name: string): number => {
  const u = units.find((x) => x.id === id);
  const m = u?.n?.marks.find((x) => (x as { name?: string }).name === name || (x as { id?: string }).id === name);
  return S(id) + (u?.voiceAt ?? 0) + (m?.start ?? 0);
};

// ---- helpers --------------------------------------------------------------------------------------------------
type K = [number, unknown, string?][];
const kf = (frames: K) => keyframes(frames as never);
/** Visible from a to b with fades. */
const win = (a: number, b: number, ramp = 0.3) =>
  kf([
    [Math.max(0, a - 0.001), 0],
    [a + ramp, 1, 'cubic-out'],
    [Math.max(a + ramp, b - ramp), 1],
    [b, 0, 'cubic-in'],
  ]);
const rise = (at: number, d = 0.7) =>
  kf([
    [at, 0],
    [at + d, 1, 'cubic-out'],
  ]);

const headline = (id: string, x: number, y: number, s: string, at: number, size = 92, fill = C.ink): NodeSpec =>
  text({
    id,
    x,
    y,
    text: s,
    size,
    weight: 700,
    font: SANS,
    fill,
    letterSpacing: -1,
    ...(x < W / 2 - 1 ? { align: 'left', anchorX: 0 } : {}),
    kinetic: { by: 'word', from: { opacity: 0, y: size * 0.45 }, stagger: 0.4, easing: 'cubic-out' },
    progress: rise(at, 0.5 + 0.07 * s.split(' ').length),
  } as never);

const kicker = (id: string, x: number, y: number, s: string, at: number, fill = C.cyan): NodeSpec =>
  text({
    id,
    x,
    y,
    text: s,
    size: 26,
    font: MONO,
    letterSpacing: 5,
    fill,
    ...(x < W / 2 - 1 ? { align: 'left', anchorX: 0 } : {}),
    kinetic: { by: 'grapheme', from: { opacity: 0 }, stagger: 0.9, easing: 'linear' },
    progress: rise(at, 0.6),
  } as never);

const chip = (id: string, x: number, y: number, s: string, at: number, color = C.cyan, w?: number): NodeSpec => {
  const width = w ?? Math.max(160, s.length * 15.5 + 56);
  return group({
    id,
    x,
    y,
    opacity: rise(at, 0.3),
    scale: kf([
      [at, 0.9],
      [at + 0.4, 1, 'back-out'],
    ]),
    children: [
      rect({
        id: `${id}-bg`,
        x: 0,
        y: 0,
        width,
        height: 60,
        radius: 30,
        fill: `${color}1f`,
        stroke: color,
        strokeWidth: 2,
      }),
      text({ id: `${id}-t`, x: 0, y: 0, text: s, size: 26, font: MONO, fill: C.ink } as never),
    ],
  });
};

/** A nested scene shown from its time `from`, starting at film time `at`, inside a rounded frame. */
function shot(
  id: string,
  inner: Composition,
  at: number,
  from: number,
  until: number,
  o: { cx?: number; cy?: number; scale?: number } = {},
): NodeSpec {
  // nest() scales about the nested canvas's center, so placing that center places the shot at any scale.
  return nest(inner, {
    id,
    start: at - from,
    window: [from, from + (until - at)],
    x: (o.cx ?? W / 2) - inner.width / 2,
    y: (o.cy ?? H / 2) - inner.height / 2,
    scale: o.scale ?? 1,
    clip: true,
  });
}

/** Framed shot: a nested scene in a card with a soft border, centered on cx, cy. */
function framed(
  id: string,
  inner: Composition,
  at: number,
  from: number,
  until: number,
  cx: number,
  cy: number,
  width: number,
): NodeSpec {
  const scale = width / inner.width;
  const h = inner.height * scale;
  return group({
    id,
    opacity: win(at, until, 0.35),
    children: [
      rect({ id: `${id}-glow`, x: cx, y: cy, width: width + 26, height: h + 26, radius: 30, fill: '#22d3ee12' }),
      shot(`${id}-in`, inner, at, from, until, { cx, cy, scale }),
      rect({
        id: `${id}-edge`,
        x: cx,
        y: cy,
        width: width + 2,
        height: h + 2,
        radius: 18,
        fill: null,
        stroke: '#2a3a5c',
        strokeWidth: 2,
      }),
    ],
  });
}

const capFor = (u: string, n: NarrationData, y = 1000) =>
  captions({
    id: `cap-${u}`,
    narration: n,
    prefix: `${u}-`,
    x: W / 2,
    y,
    size: 36,
    maxChars: 60,
    font: SANS,
    fill: '#e2e8f0',
    highlight: C.cyan,
    background: '#04060bcc',
    padding: [20, 9],
    radius: 14,
  } as never);

// ---- background ---------------------------------------------------------------------------------------------------
const gridLines: string[] = [];
for (let x = 160; x < W; x += 160) gridLines.push(`M ${x} 0 L ${x} ${H}`);
for (let y = 180; y < H; y += 180) gridLines.push(`M 0 ${y} L ${W} ${y}`);
const ground = [
  rect({
    id: 'bg',
    x: W / 2,
    y: H / 2,
    width: W,
    height: H,
    fill: {
      type: 'radial',
      center: [0, -140],
      radius: 1300,
      stops: [
        { offset: 0, color: '#121c33' },
        { offset: 0.55, color: '#080c17' },
        { offset: 1, color: '#04060b' },
      ],
    },
  }),
  path({ id: 'grid', d: gridLines.join(' '), stroke: C.line, strokeWidth: 1, opacity: 0.5 }),
];

// ---- 1 cold open: flashes of what Omni drew, under the first line ------------------------------------------------
const cold = (() => {
  const a = S('cold');
  const flashes: [Composition, number][] = [
    [quadratic, 22],
    [dataStory, 13],
    [blueprint, 11],
    [kinetic, 7],
  ];
  const step = 0.42;
  const live = mark('cold', 'live');
  return group({
    id: 'u-cold',
    opacity: win(a, E('cold'), 0.05),
    children: [
      ...flashes.map(([inner, from], i) =>
        group({
          id: `cold-f${i}`,
          opacity: kf([
            [a + 0.25 + i * step - 0.001, 0],
            [a + 0.25 + i * step, 0.85],
            [a + 0.25 + (i + 1) * step, 0.85],
            [a + 0.25 + (i + 1) * step + 0.001, 0],
          ]),
          children: [shot(`cold-s${i}`, inner, a + 0.25 + i * step, from, a + 0.25 + (i + 1) * step)],
        }),
      ),
      rect({ id: 'cold-veil', x: W / 2, y: H / 2, width: W, height: H, fill: '#04060b8c' }),
      headline('cold-1', W / 2, 430, 'Every frame of this video was rendered from code.', a + 0.45, 76),
      group({
        id: 'cold-live',
        opacity: rise(live, 0.4),
        children: [
          shot('cold-ep', episode, live, FACTS.firstWord + 20, E('cold'), { cx: W / 2, cy: 720, scale: 0.4 }),
          rect({
            id: 'cold-ep-edge',
            x: W / 2,
            y: 720,
            width: 770,
            height: 434,
            radius: 16,
            fill: null,
            stroke: C.pink,
            strokeWidth: 2,
          }),
        ],
      }),
      kicker('cold-k', W / 2, 330, 'AND THIS PART DID NOT EXIST UNTIL IT WAS SPOKEN', live + 0.2, C.pink),
      capFor('cold', N.cold),
    ],
  });
})();

// ---- 2 title -----------------------------------------------------------------------------------------------------
const title = (() => {
  const a = S('title');
  return group({
    id: 'u-title',
    opacity: win(a, E('title'), 0.12),
    children: [
      ellipse({
        id: 'title-ring',
        x: W / 2,
        y: 470,
        width: kf([
          [a, 120],
          [a + 1.4, 1500, 'cubic-out'],
        ]),
        height: kf([
          [a, 120],
          [a + 1.4, 1500, 'cubic-out'],
        ]),
        fill: null,
        stroke: C.cyan,
        strokeWidth: 3,
        opacity: kf([
          [a, 0.9],
          [a + 1.4, 0, 'cubic-out'],
        ]),
      }),
      text({
        id: 'title-omni',
        x: W / 2,
        y: 470,
        text: 'OMNI',
        size: 260,
        weight: 800,
        font: SANS,
        fill: C.ink,
        letterSpacing: kf([
          [a, 120],
          [a + 1.1, 34, 'cubic-out'],
        ]),
        opacity: rise(a, 0.35),
      } as never),
      kicker('title-k', W / 2, 670, 'ONE ENGINE  ·  OFFLINE AND LIVE MOTION', a + 0.7),
    ],
  });
})();

// ---- 3 offline: code in, frames out --------------------------------------------------------------------------------
const CODE = [
  "import { composition, tween } from '@omni/core';",
  "import { plotFunction, tex } from '@omni/math';",
  '',
  'export default composition({',
  "  id: 'wave', width: 1920, height: 1080,",
  '  fps: 30, duration: 6,',
  '  children: [',
  '    plotFunction({',
  "      id: 'w', fn: 'sin(k*x - p)',",
  '      values: tween({ k: 2, p: 0 }, { k: 2, p: 12 }),',
  '    }),',
  "    tex({ id: 'law', tex: 'y = \\\\sin(kx - \\\\omega t)' }),",
  '  ],',
  '});',
].join('\n');
const offline = (() => {
  const a = S('offline');
  const b = E('offline');
  const code = mark('offline', 'code');
  const same = mark('offline', 'same');
  const packs = mark('offline', 'packs');
  return group({
    id: 'u-offline',
    opacity: win(a, b, 0.3),
    children: [
      kicker('off-k', 140, 150, 'OFFLINE', a + 0.1),
      headline('off-h', 140, 220, 'Code in. Frames out.', a + 0.2, 72),
      rect({
        id: 'off-card',
        x: 520,
        y: 575,
        width: 780,
        height: 500,
        radius: 22,
        fill: '#070b16f2',
        stroke: '#22304d',
        strokeWidth: 2,
        opacity: rise(code - 0.3, 0.3),
      }),
      ...[0, 1, 2].map((i) =>
        ellipse({
          id: `off-dot${i}`,
          x: 170 + i * 26,
          y: 356,
          width: 13,
          height: 13,
          fill: ['#ef4444', '#f59e0b', '#22c55e'][i] as string,
          opacity: rise(code - 0.3, 0.3),
        }),
      ),
      text({
        id: 'off-code',
        x: 160,
        y: 382,
        text: CODE,
        size: 19,
        lineHeight: 1.55,
        font: MONO,
        fill: '#cbd5e1',
        align: 'left',
        anchorX: 0,
        anchorY: 0,
        kinetic: { by: 'grapheme', from: { opacity: 0 }, stagger: 1, easing: 'linear' },
        progress: rise(code, Math.max(2.5, same - code + 0.6)),
      } as never),
      framed('off-q', quadratic, code + 0.4, 18, b, 1390, 390, 620),
      framed('off-d', dataStory, same, 12, b, 1390, 770, 620),
      chip('off-c1', 1390, 190, 'same frames in Node and the browser', same + 0.2, C.green),
      ...['TeX math', 'charts', 'vector FX', '10 themes', 'audio mixer'].map((s, i) =>
        chip(
          `off-p${i}`,
          [205, 375, 555, 745, 935][i] as number,
          880,
          s,
          packs + i * 0.22,
          [C.cyan, C.amber, C.pink, C.green, C.cyan][i],
        ),
      ),
      capFor('offline', N.offline),
    ],
  });
})();

// ---- 4 montage -----------------------------------------------------------------------------------------------------
const montage = (() => {
  const a = S('montage');
  const cuts: [string, Composition, number, number?][] = [
    ['m0', quadratic, 26],
    ['m1', blueprint, 13],
    ['m2', triangle, 22],
    ['m3', dataStory, 16],
    ['m4', vertical, 9, 0.56],
  ];
  const len = units.find((u) => u.id === 'montage')?.dur ?? 6;
  const step = len / cuts.length;
  return group({
    id: 'u-montage',
    children: cuts.map(([id, inner, from, scale], i) =>
      group({
        id: `mont-${id}`,
        opacity: kf([
          [a + i * step - 0.001, 0],
          [a + i * step, 1],
          [a + (i + 1) * step, 1],
          [a + (i + 1) * step + 0.001, 0],
        ]),
        scale: kf([
          [a + i * step, 1.04],
          [a + (i + 1) * step, 1, 'linear'],
        ]),
        originX: W / 2,
        originY: H / 2,
        children: [
          shot(`mont-s-${id}`, inner, a + i * step, from, a + (i + 1) * step, scale === undefined ? {} : { scale }),
        ],
      }),
    ),
  });
})();

// ---- 5 live: one word, go ------------------------------------------------------------------------------------------
const live = (() => {
  const a = S('live');
  const b = E('live');
  const model = mark('live', 'model');
  const invent = mark('live', 'invent');
  const script = FACTS.firstScript.replace(/\s+/g, ' ');
  // The protocol trace any ACP harness produces, so the panel names no harness.
  const lines = [
    '→ initialize       protocol 1',
    '→ session/new      tools: speak, look',
    '→ session/prompt   "Go."',
    `← speak  ${script.slice(0, 44)}`,
    `         ${script.slice(44, 92)}…`,
    `   first word heard ${FACTS.firstWord.toFixed(1)} s after "Go"`,
  ].join('\n');
  return group({
    id: 'u-live',
    opacity: win(a, b, 0.3),
    children: [
      kicker('live-k', 140, 150, 'LIVE', a + 0.1, C.pink),
      headline('live-h', 140, 220, 'Motion that does not exist yet.', a + 0.2, 72),
      rect({
        id: 'live-card',
        x: 500,
        y: 610,
        width: 760,
        height: 380,
        radius: 22,
        fill: '#070b16f2',
        stroke: '#3b2440',
        strokeWidth: 2,
        opacity: rise(model - 0.3, 0.3),
      }),
      text({
        id: 'live-term',
        x: 150,
        y: 455,
        text: lines,
        size: 21,
        lineHeight: 1.65,
        font: MONO,
        fill: '#e2e8f0',
        align: 'left',
        anchorX: 0,
        anchorY: 0,
        width: 700,
        kinetic: { by: 'line', from: { opacity: 0, x: -16 }, stagger: 1, easing: 'cubic-out' },
        progress: rise(model, Math.max(2, invent - model)),
      } as never),
      framed('live-ep', episode, model + 0.4, FACTS.firstWord + 24, b, 1370, 600, 820),
      chip('live-c1', 1370, 875, `${FACTS.model} · any ACP harness`, invent, C.pink),
      capFor('live', N.live),
    ],
  });
})();

// ---- 6, 7 the episode itself, with its own voice -------------------------------------------------------------------
/**
 * Where in the episode a shot is from: a chip in the top left (clear of the episode's own strip and of the agent's
 * visuals) that says it from `a` to `b`, so every jump in time is named on screen.
 */
const clockChip = (id: string, episodeTime: number, a: number, b: number): NodeSpec =>
  group({
    id: `${id}-win`,
    opacity: win(a, b, 0.2),
    children: [chip(id, 300, 122, `${minSec(episodeTime)} into the episode`, a, C.amber, 400)],
  });

const exA = group({
  id: 'u-exA',
  opacity: win(S('exA'), E('exA'), 0.25),
  children: [
    shot('exA-ep', episode, S('exA'), EX_A.from, E('exA')),
    clockChip('exA-clock', FACTS.firstWord, S('exA') + 0.3, E('exA') - 0.2),
  ],
});
const exB = group({
  id: 'u-exB',
  opacity: win(S('exB'), E('exB'), 0.25),
  children: [
    ...(EX_B.cut === null
      ? [shot('exB-ep', episode, S('exB'), EX_B.from, E('exB'))]
      : [
          shot('exB-ep', episode, S('exB'), EX_B.from, S('exB') + cutAt),
          shot('exB-ep2', episode, S('exB') + cutAt, EX_B.cut.to, E('exB')),
          group({
            id: 'exB-gap',
            opacity: kf([
              [S('exB') + cutAt - 0.001, 0],
              [S('exB') + cutAt + 0.2, 1, 'cubic-out'],
              [S('exB') + cutAt + 2.4, 1],
              [S('exB') + cutAt + 2.8, 0, 'cubic-in'],
            ]),
            children: [
              rect({
                id: 'exB-gap-bg',
                x: W / 2,
                y: 735,
                width: 860,
                height: 54,
                radius: 27,
                fill: '#04060be6',
                stroke: C.amber,
                strokeWidth: 2,
              }),
              text({
                id: 'exB-gap-t',
                x: W / 2,
                y: 735,
                text: `${cutLen.toFixed(1)} s of re-planning cut here · the episode has it in full`,
                size: 22,
                font: MONO,
                fill: C.ink,
              } as never),
            ],
          }),
        ]),
    // Where this part is from, before and after the cut, then what the narrator says over the tutor explaining.
    clockChip('exB-clock1', EX_B.from, S('exB') + 0.3, S('exB') + cutAt - 0.2),
    ...(EX_B.cut === null ? [] : [clockChip('exB-clock2', EX_B.cut.to, S('exB') + cutAt + 0.3, E('exB') - 0.2)]),
    capFor('exB', N.cut, 880),
  ],
});

// ---- 8 after: what just happened, in numbers -----------------------------------------------------------------------
const after = (() => {
  const a = S('after');
  const b = E('after');
  const none = mark('after', 'none');
  return group({
    id: 'u-after',
    opacity: win(a, b, 0.3),
    children: [
      framed('after-ep', episode, a, EX_B.to, b, 760, 470, 1120),
      chip(
        'after-c1',
        1600,
        300,
        FACTS.asrStreamed
          ? `heard in ${(FACTS.asrSeconds ?? 0).toFixed(2)} s · streaming ASR`
          : `transcribed in ${(FACTS.asrSeconds ?? 0).toFixed(2)} s`,
        a + 0.6,
        C.amber,
        FACTS.asrStreamed ? 540 : 420,
      ),
      chip('after-c2', 1600, 390, `answered ${(FACTS.answerThink ?? 0).toFixed(1)} s later`, a + 1.4, C.pink, 420),
      chip('after-c3', 1600, 480, 'with visuals it made up', a + 2.2, C.cyan, 420),
      headline('after-h', 760, 900, 'No timeline. No pre-render.', none, 64),
      capFor('after', N.after),
    ],
  });
})();

// ---- 9 rate: how live is live ------------------------------------------------------------------------------------
type Bench = {
  results: {
    model: string;
    error?: string;
    sections?: { firstTextMs: number; realtimeFactor: number; cues: number; cuesOk: number }[];
  }[];
};
const bench = JSON.parse(readFileSync(here('data/bench.json'), 'utf8')) as Bench;
const median = (xs: number[]) => {
  const s = [...xs].sort((p, q) => p - q);
  return s.length === 0 ? 0 : (s[Math.floor((s.length - 1) / 2)] as number);
};
const NAMES: Record<string, string> = {
  'claude-haiku-5.5': 'Claude Haiku 5.5',
  'claude-sonnet-5.5': 'Claude Sonnet 5.5',
  'claude-opus-5.5': 'Claude Opus 5.5',
  'gpt-5.6-luna': 'GPT 5.6 Luna',
  'qwen3-coder-next': 'Qwen3 Coder Next',
  'deepseek-3.2': 'DeepSeek V3.2',
  'minimax-m2.5': 'MiniMax M2.5',
};
const rows = bench.results
  .filter((r) => r.error === undefined && (r.sections?.length ?? 0) > 0)
  .map((r) => ({
    name: NAMES[r.model] ?? r.model,
    factor: median((r.sections ?? []).map((s) => s.realtimeFactor)),
    first: median((r.sections ?? []).map((s) => s.firstTextMs)) / 1000,
    valid:
      (r.sections ?? []).reduce((n, s) => n + s.cuesOk, 0) /
      Math.max(
        1,
        (r.sections ?? []).reduce((n, s) => n + s.cues, 0),
      ),
  }))
  .sort((p, q) => q.factor - p.factor);
const rate = (() => {
  const a = S('rate');
  const b = E('rate');
  const voice = mark('rate', 'voice');
  const fast = mark('rate', 'fast');
  const max = Math.max(2, ...rows.map((r) => r.factor));
  const x0 = 520;
  const span = 620;
  const top = 330;
  const gap = Math.min(86, 520 / Math.max(1, rows.length));
  const xOf = (f: number) => x0 + (f / max) * span;
  return group({
    id: 'u-rate',
    opacity: win(a, b, 0.3),
    children: [
      kicker('rate-k', 140, 150, 'HOW LIVE IS LIVE', a + 0.1, C.amber),
      headline('rate-h', 140, 220, 'Real time is a writing-speed question.', a + 0.2, 64),
      ...rows.flatMap((r, i): NodeSpec[] => {
        const y = top + i * gap;
        const at = mark('rate', 'rate') + i * 0.12;
        return [
          text({
            id: `rate-n${i}`,
            x: x0 - 30,
            y,
            text: r.name,
            size: 28,
            font: SANS,
            fill: C.ink,
            align: 'right',
            anchorX: 1,
            opacity: rise(at, 0.3),
          } as never),
          rect({
            id: `rate-b${i}`,
            x: kf([
              [at, x0],
              [at + 0.8, (x0 + xOf(r.factor)) / 2, 'cubic-out'],
            ]),
            y,
            width: kf([
              [at, 0.01],
              [at + 0.8, xOf(r.factor) - x0, 'cubic-out'],
            ]),
            height: gap * 0.52,
            radius: 8,
            fill: r.factor >= 1 ? `${C.cyan}cc` : `${C.pink}cc`,
          }),
          text({
            id: `rate-v${i}`,
            x: xOf(r.factor) + 18,
            y,
            text: `×${r.factor.toFixed(1)}  ·  first text ${r.first.toFixed(1)} s  ·  ${Math.round(r.valid * 100)}% cues valid`,
            size: 22,
            font: MONO,
            fill: C.muted,
            align: 'left',
            anchorX: 0,
            opacity: rise(at + 0.7, 0.3),
          } as never),
        ];
      }),
      path({
        id: 'rate-line',
        d: `M ${xOf(1)} ${top - 30} L ${xOf(1)} ${top + rows.length * gap - 10}`,
        stroke: C.amber,
        strokeWidth: 3,
        dash: [10, 8],
        trimEnd: rise(voice, 0.6),
      }),
      text({
        id: 'rate-lt',
        x: xOf(1),
        y: top - 72,
        text: '×1 = speaking speed',
        size: 22,
        font: MONO,
        fill: C.amber,
        opacity: rise(voice, 0.4),
      } as never),
      text({
        id: 'rate-note',
        x: W / 2,
        y: 855,
        text: 'Measured over ACP, one harness and one prompt for every model, at its default effort. ×N: how many times faster the model writes than the voice speaks.',
        size: 22,
        font: SANS,
        fill: C.muted,
        opacity: rise(fast, 0.5),
      } as never),
      capFor('rate', N.rate),
    ],
  });
})();

// ---- 10 bring your own model ---------------------------------------------------------------------------------------
const byok = (() => {
  const a = S('byok');
  const b = E('byok');
  const cols: [string, string, string[], number, string][] = [
    [
      'LOCAL',
      'on your machine, no key',
      ['Ollama', 'LM Studio', 'llama.cpp', 'vLLM'],
      mark('byok', 'key') + 0.6,
      C.green,
    ],
    [
      'CLOUD',
      'your paid key',
      ['OpenAI', 'Anthropic', 'Gemini', 'Groq', 'Mistral', 'DeepSeek', 'OpenRouter', 'Together', 'xAI', 'Workers AI'],
      mark('byok', 'any'),
      C.cyan,
    ],
    [
      'AGENTS',
      'any ACP harness, its own login',
      ['Kiro', 'OpenCode', 'Claude Code (adapter)', 'any ACP agent'],
      mark('byok', 'acp'),
      C.pink,
    ],
  ];
  return group({
    id: 'u-byok',
    opacity: win(a, b, 0.3),
    children: [
      kicker('byok-k', 140, 150, 'BRING YOUR OWN MODEL', a + 0.1, C.cyan),
      headline('byok-h', 140, 220, 'Omni writes with your model.', a + 0.2, 64),
      ...cols.flatMap(([name, sub, items, at, color], i): NodeSpec[] => {
        const cx = 400 + i * 560;
        return [
          group({
            id: `byok-c${i}`,
            opacity: rise(at, 0.35),
            y: kf([
              [at, 30],
              [at + 0.5, 0, 'cubic-out'],
            ]),
            children: [
              rect({
                id: `byok-card${i}`,
                x: cx,
                y: 600,
                width: 500,
                height: 600,
                radius: 24,
                fill: `${color}12`,
                stroke: color,
                strokeWidth: 2,
              }),
              text({
                id: `byok-n${i}`,
                x: cx,
                y: 350,
                text: name,
                size: 30,
                font: MONO,
                letterSpacing: 6,
                fill: color,
              } as never),
              text({ id: `byok-s${i}`, x: cx, y: 395, text: sub, size: 24, font: SANS, fill: C.muted } as never),
              text({
                id: `byok-l${i}`,
                x: cx,
                y: 450,
                text: items.join('\n'),
                size: items.length > 6 ? 26 : 32,
                lineHeight: 1.45,
                font: SANS,
                weight: 520,
                fill: C.ink,
                anchorY: 0,
              } as never),
            ],
          }),
        ];
      }),
      chip('byok-free', W - 420, 200, 'rendering never needs a model', mark('byok', 'free'), C.amber, 560),
      capFor('byok', N.byok),
    ],
  });
})();

// ---- 11 close ------------------------------------------------------------------------------------------------------
const close = (() => {
  const a = S('close');
  return group({
    id: 'u-close',
    opacity: win(a, TOTAL + 1, 0.4),
    children: [
      text({
        id: 'close-omni',
        x: W / 2,
        y: 420,
        text: 'OMNI',
        size: 220,
        weight: 800,
        font: SANS,
        fill: C.cyan,
        letterSpacing: 30,
        opacity: rise(a + 0.1, 0.5),
      } as never),
      headline('close-1', W / 2, 600, 'One engine for motion, offline and live.', mark('close', 'one'), 56),
      kicker('close-2', W / 2, 720, 'github.com/Neurawaves-dev/omni  ·  APACHE-2.0', mark('close', 'open'), C.muted),
    ],
  });
})();

// ---- sound -----------------------------------------------------------------------------------------------------------
const palette = soundPalette(getTheme('noir'));
const score = notes(TOTAL, { arpeggioFrom: S('title'), hatFrom: S('montage') });
const assets: Record<string, AssetRef> = {
  ep: { kind: 'audio', src: `${FACTS.take}/voice.wav` },
  viewer: { kind: 'audio', src: `${FACTS.take}/viewer.wav` },
};
const voiceClips = units
  .filter((u) => u.n !== undefined)
  .map((u) => {
    assets[`vo-${u.id}`] = {
      kind: 'audio',
      src: fileURLToPath(new URL(`./data/narration/${idOf(u.id)}.wav`, import.meta.url)),
    };
    return clip({ id: `vo-${u.id}`, asset: `vo-${u.id}`, start: S(u.id) + (u.voiceAt ?? 0) });
  });
function idOf(u: string): string {
  return {
    cold: 'r1-cold',
    offline: 'r3-offline',
    live: 'r5-live',
    exB: 'r7-cut',
    after: 'r8-after',
    rate: 'r9-rate',
    byok: 'r10-byok',
    close: 'r11-close',
  }[u] as string;
}
/**
 * Seconds of the second excerpt that sit under the narrator's line (the tutor explaining), so they play quieter: until
 * the line ends, and never into the viewer's first word.
 */
const QUIET = Math.min(cutAt - 0.5, viewerStart - EX_B.from - 0.1, 0.25 + N.cut.duration + 0.2);
const epClips = [
  clip({ id: 'ep-a', asset: 'ep', start: S('exA'), offset: EX_A.from, duration: EX_A.to - EX_A.from }),
  clip({ id: 'ep-b1', asset: 'ep', start: S('exB'), offset: EX_B.from, duration: QUIET, fadeOut: 0.3 }),
  clip({
    id: 'ep-b2',
    asset: 'ep',
    start: S('exB') + QUIET,
    offset: EX_B.from + QUIET,
    duration: cutAt - QUIET,
    fadeIn: 0.25,
    ...(EX_B.cut === null ? {} : { fadeOut: 0.08 }),
  }),
  ...(EX_B.cut === null
    ? []
    : [
        clip({
          id: 'ep-b3',
          asset: 'ep',
          start: S('exB') + cutAt,
          offset: EX_B.cut.to,
          duration: EX_B.to - EX_B.cut.to,
          fadeIn: 0.08,
        }),
      ]),
  clip({ id: 'ep-viewer', asset: 'viewer', start: S('exB') + (viewerStart - EX_B.from) }),
];
const cuts = ['title', 'offline', 'montage', 'live', 'exA', 'exB', 'after', 'rate', 'byok', 'close'].map((u, i) =>
  sfx(i === 0 ? 'hit' : 'transition', S(u) - 0.04, { id: `cut-${u}`, palette, gain: i === 0 ? -8 : -15 }),
);
const montageHits = [0, 1, 2, 3, 4].map((i) =>
  sfx('swipe', S('montage') + (i * (units.find((u) => u.id === 'montage')?.dur ?? 6)) / 5, {
    id: `mh-${i}`,
    palette,
    gain: -17,
  }),
);
const nodesAudio = [
  ...voiceClips,
  ...epClips,
  gain({ id: 'ep-b1-quiet', inputs: ['ep-b1'], gain: -16 }),
  bus({
    id: 'voices',
    inputs: [
      ...voiceClips.map((v) => v.id),
      ...epClips.filter((c) => c.id !== 'ep-b1').map((c) => c.id),
      'ep-b1-quiet',
    ],
  }),
  synth({ id: 'pad', recipe: PAD, notes: score.pad }),
  synth({ id: 'pluck', recipe: PLUCK, notes: score.pluck, pan: 0.15 }),
  synth({ id: 'bass', recipe: BASS, notes: score.bass }),
  synth({ id: 'hat', recipe: HAT, notes: score.hat, pan: -0.2, seed: 37 }),
  gain({ id: 'pad-level', inputs: ['pad'], gain: -3 }),
  gain({ id: 'pluck-level', inputs: ['pluck'], gain: -7 }),
  gain({ id: 'bass-level', inputs: ['bass'], gain: -4 }),
  gain({ id: 'hat-level', inputs: ['hat'], gain: -15 }),
  bus({ id: 'bed', inputs: ['pad-level', 'pluck-level', 'bass-level', 'hat-level'], gain: -13 }),
  duck({
    id: 'bed-ducked',
    inputs: ['bed'],
    sidechain: 'voices',
    amount: 10,
    threshold: -45,
    attack: 0.06,
    release: 0.6,
    hold: 0.25,
  }),
  ...cuts,
  ...montageHits,
  sfx('success', S('close') + 0.4, { id: 'close-chime', palette, gain: -9 }),
  bus({ id: 'effects', inputs: [...cuts.map((c) => c.id), ...montageHits.map((c) => c.id), 'close-chime'] }),
  gain({ id: 'send', inputs: ['effects'], gain: -10 }),
  reverb({ id: 'room', inputs: ['send'], decay: 1.8, damping: 0.6, mix: 1 }),
  bus({ id: 'mixdown', inputs: ['voices', 'bed-ducked', 'effects', 'room'] }),
  fadeNode({ id: 'master', inputs: ['mixdown'], out: { start: TOTAL - 2.5, duration: 2.5, curve: 'equal-power' } }),
];
const audio = audioGraph({
  nodes: nodesAudio as never,
  output: 'master',
  master: { normalize: { target: -14 }, limiter: { ceiling: -1.4 } },
});

const anchors = Object.assign(
  {},
  ...units
    .filter((u) => u.n !== undefined)
    .map((u) => narrationAnchors(u.n as NarrationData, { start: S(u.id) + (u.voiceAt ?? 0), prefix: `${u.id}-` })),
);

export const SHOWREEL = {
  total: TOTAL,
  starts: start,
  rows,
  /** The live excerpts, in episode time. */
  excerpts: { a: EX_A, b: EX_B },
  /** Seconds at the start of the second excerpt that play under the narrator's line. */
  quiet: QUIET,
  /** Each unit's length and where its narration starts (seconds into the unit), for films that cut the reel. */
  units: units.map((u) => ({
    id: u.id,
    dur: u.dur,
    voiceAt: u.voiceAt ?? null,
    narration: u.n === undefined ? null : idOf(u.id),
    voiceDuration: u.n?.duration ?? null,
  })),
};

export default composition({
  id: 'omni-showreel',
  width: W,
  height: H,
  fps: FPS,
  duration: TOTAL,
  seed: 37,
  anchors,
  assets,
  audio,
  children: [...ground, cold, title, offline, montage, live, exA, exB, after, rate, byok, close],
});
