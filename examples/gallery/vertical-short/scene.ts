/**
 * vertical-short (T34a): a 9:16 social short, 1080x1920 at 30 fps, 21 s. "How
 * long is a million seconds?" Eleven days; a billion seconds is almost 32
 * years; the same word with a thousand times more. Burned-in karaoke captions
 * sit inside the platform safe zone (the strictest edge of TikTok, Reels and
 * Shorts: 288 px from the top, 120 left, 300 right and 672 from the bottom),
 * and so does everything that carries meaning; only the soft background
 * shapes run to the edges. Narrated with the fake voice, over a synthesized
 * bed that ducks under it. Theme: playful.
 *
 * Omni features: the vertical safe zone and its check, karaoke captions,
 * counters written in the scene expression language that follow narration
 * anchors, springs from the theme, cue anchors, ducked synthesized music,
 * a sound palette.
 *
 * Render: pnpm omni render examples/gallery/vertical-short/scene.ts -o out/gallery/vertical-short.mp4 --workers 1
 */
import '@omni/scene';
import { audioGraph, bus, duck, type SynthRecipe, sfx, synth } from '@omni/audio';
import {
  type AnchorRef,
  at,
  composition,
  ellipse,
  group,
  type NodeSpec,
  path,
  rect,
  spring,
  type TimeRef,
  tween,
} from '@omni/core';
import { captions, cueAnchor, narrationAnchors, voiceClip } from '@omni/speech';
import { loadNarration } from '@omni/speech/node';
import { text } from '@omni/text';
import { look, wordAnchor } from '../kit-a.ts';

const W = 1080;
const H = 1920;
/** The vertical safe zone: x 120 to 780, y 288 to 1248. Everything that carries meaning stays inside it. */
const CX = 450;
/** Composition time where the voice starts. */
export const NARRATION_START = 0.4;

export const narration = await loadNarration(new URL('./assets/narration.json', import.meta.url));
const n = narration;
const L = look('playful');
const INK = L.color('ink');
const MUTED = L.color('muted');
const PINK = L.color('accent');
const VIOLET = L.color('accent2');
const SURFACE = L.color('surface');
const BG = L.color('bg');
const ENTER = L.easing('enter');
const EXIT = L.easing('exit');
const BOUNCY = L.spring('bouncy');
const SNAPPY = L.spring('snappy');
const FAST = L.duration('fast');
const BASE = L.duration('base');
const STAGGER = L.stagger;
const STROKE = L.tokens['shape.stroke.regular'] as number;
const RADIUS_LG = L.tokens['shape.radius.lg'] as number;
const DURATION = Math.ceil(NARRATION_START + n.duration + 1.4);

const cue = (name: string, o: { offset?: number; edge?: 'start' | 'end' } = {}) => at(cueAnchor(n, 'show', name), o);
const cueWord = (name: string) => n.cues.find((c) => c.id === cueAnchor(n, 'show', name))?.word ?? 0;
const word = (name: string, spoken: string, o: { offset?: number } = {}) => at(wordAnchor(n, cueWord(name), spoken), o);
const later = <T extends TimeRef>(ref: T, seconds: number): T extends number ? number : AnchorRef =>
  (typeof ref === 'number' ? ref + seconds : { ...ref, offset: (ref.offset ?? 0) + seconds }) as never;
const pop = (start: TimeRef) => spring(0, 1, { start, ...BOUNCY });

// ---------------------------------------------------------------- counters

/**
 * An expression in the scene language that writes the integer `value` with thousands separators ("1,000,000,000").
 * The expression is repeated in the text, so it stays short: `value` is itself a short expression.
 */
function grouped(value: string, billions: boolean): string {
  const pad = (v: string) => `if(${v} < 10, '00', if(${v} < 100, '0', '')) + fixed(${v}, 0)`;
  const k = `floor(mod(${value}, 1000000) / 1000)`;
  const r = `floor(mod(${value}, 1000))`;
  const m = billions ? `floor(mod(${value}, 1000000000) / 1000000)` : `floor(${value} / 1000000)`;
  const million = `fixed(${m}, 0) + ',' + ${pad(k)} + ',' + ${pad(r)}`;
  const thousand = `fixed(${k}, 0) + ',' + ${pad(r)}`;
  const upTo = `if(${value} >= 1000000, ${million}, if(${value} >= 1000, ${thousand}, fixed(${r}, 0)))`;
  return billions
    ? `if(${value} >= 1000000000, fixed(floor(${value} / 1000000000), 0) + ',' + ${pad(m)} + ',' + ${pad(k)} + ',' + ${pad(r)}, ${upTo})`
    : upTo;
}

/** A number that counts up from 0 to `target` on an anchor, easing out, as the text of a counter. */
function counting(anchor: string, delay: number, seconds: number, target: number, billions = false) {
  const progress = `ease('expo-out', clamp((time - anchor('${anchor}') - ${delay}) / ${seconds}, 0, 1))`;
  return { kind: 'expr' as const, lang: 'omni', src: grouped(`floor(${target} * ${progress})`, billions) };
}

// ---------------------------------------------------------------- building blocks

/** A card with a hard offset shadow, the way this theme draws a panel. */
function card(id: string, width: number, height: number, fill: string, radius: number, y = 0): NodeSpec[] {
  return [
    rect({ id: `${id}-shadow`, x: 8, y: y + 12, width, height, radius, fill: INK }),
    rect({ id, x: 0, y, width, height, radius, fill, stroke: INK, strokeWidth: STROKE }),
  ];
}

const display = (id: string, value: string, size: number, color: string, x: number, y: number, extra = {}) =>
  text({ id, text: value, style: 'display', size, fill: color, x, y, lineHeight: 1, align: 'center', ...extra });

/** One scene of the short: visible from `from` to `to`, and shrinking away as the next one pops in. */
function scene(id: string, from: TimeRef, to: TimeRef, children: NodeSpec[]): NodeSpec {
  return group({
    id,
    window: [from, later(to, 0.5)],
    originX: CX,
    originY: 700,
    scale: tween(1, 0.86, { start: to, duration: 0.35, easing: EXIT }),
    opacity: tween(1, 0, { start: to, duration: 0.3, easing: 'quad-in' }),
    children,
  });
}

const QUIZ = cue('title');
const MILLION = cue('million');
const BILLION = cue('billion');
const YEARS = cue('years');
const GAP = cue('gap');
const CTA = cue('cta');
const END = DURATION;

// ---------------------------------------------------------------- the scenes

function question(): NodeSpec {
  return scene('s1', 0, MILLION, [
    group({
      id: 'tag',
      x: CX,
      y: 420,
      scale: pop(cue('tag')),
      children: [
        rect({ width: 360, height: 84, radius: 42, fill: PINK, stroke: INK, strokeWidth: STROKE }),
        text({ text: 'QUICK QUIZ', style: 'label', size: 36, letterSpacing: 4, fill: SURFACE, y: 2 }),
      ],
      layout: { safe: true },
    }),
    text({
      id: 'question',
      spans: [{ text: 'How long\nis a ' }, { text: 'million', fill: PINK }, { text: '\nseconds?' }],
      style: 'display',
      size: 96,
      lineHeight: 1,
      align: 'center',
      fill: INK,
      x: CX,
      y: 625,
      kinetic: { by: 'word', from: { opacity: 0, y: 80, scale: 0.6 }, stagger: 0.35, easing: ENTER },
      progress: tween(0, 1, { start: QUIZ, duration: 1.5, easing: 'linear' }),
      layout: { safe: true },
    }),
    group({
      id: 'counter-1',
      x: CX,
      y: 935,
      scale: spring(0, 1, { start: later(QUIZ, 0.9), ...SNAPPY }),
      children: [
        ...card('counter-1-card', 640, 210, SURFACE, RADIUS_LG),
        text({ text: 'SECONDS', style: 'label', size: 28, letterSpacing: 5, fill: MUTED, y: -66 }),
        text({
          id: 'counter-1-number',
          text: counting(wordAnchor(n, cueWord('title'), 'million'), 0.05, 1.7, 1_000_000),
          style: 'display',
          size: 112,
          fill: INK,
          y: 14,
          features: { tnum: 1 },
        }),
      ],
      layout: { safe: true },
    }),
  ]);
}

function million(): NodeSpec {
  const cells = Array.from({ length: 12 }, (_, i) => {
    const x = CX + ((i % 6) - 2.5) * 110;
    const y = 880 + Math.floor(i / 6) * 110;
    const start = later(MILLION, 0.55 + i * STAGGER);
    const last = i === 11;
    return group({
      id: `day-${i}`,
      x,
      y,
      scale: spring(0, 1, { start, ...SNAPPY }),
      children: last
        ? [
            rect({ width: 92, height: 92, radius: 30, stroke: VIOLET, strokeWidth: STROKE, fill: null }),
            // The half day: the left half of the cell, clipped to the cell's corners.
            group({
              clip: { shape: 'rect', x: -46, y: -46, width: 46, height: 92 },
              children: [rect({ width: 92, height: 92, radius: 30, fill: VIOLET })],
            }),
          ]
        : [rect({ width: 92, height: 92, radius: 30, fill: VIOLET })],
    });
  });
  return scene('s2', MILLION, BILLION, [
    text({
      id: 'million-label',
      text: '1,000,000 SECONDS =',
      style: 'label',
      size: 34,
      letterSpacing: 4,
      fill: MUTED,
      x: CX,
      y: 420,
      opacity: tween(0, 1, { start: MILLION, duration: FAST }),
      layout: { safe: true },
    }),
    display('million-days', '11.5', 250, PINK, CX, 590, {
      scale: spring(0, 1, { start: later(MILLION, 0.1), ...BOUNCY }),
      layout: { safe: true },
    }),
    display('million-unit', 'days', 104, INK, CX, 745, {
      opacity: tween(0, 1, { start: later(MILLION, 0.4), duration: BASE }),
      y: tween(775, 745, { start: later(MILLION, 0.4), duration: BASE, easing: ENTER }),
      layout: { safe: true },
    }),
    ...cells,
  ]);
}

function billion(): NodeSpec {
  const dots = Array.from({ length: 32 }, (_, i) => {
    const x = CX + ((i % 8) - 3.5) * 56;
    const y = 850 + Math.floor(i / 8) * 54;
    const start = later(YEARS, 0.8 + i * (STAGGER * 0.7));
    return ellipse({
      id: `year-${i}`,
      x,
      y,
      width: 44,
      height: 44,
      fill: i === 31 ? PINK : VIOLET,
      scale: spring(0, i === 31 ? 0.7 : 1, { start, ...SNAPPY }),
    });
  });
  return scene('s3', BILLION, GAP, [
    group({
      id: 'counter-2',
      x: CX,
      y: tween(560, 430, { start: YEARS, duration: BASE * 1.4, easing: ENTER }),
      children: [
        group({
          scale: spring(0, 1, { start: later(BILLION, 0.05), ...BOUNCY }),
          children: [
            group({
              scale: tween(1, 0.62, { start: YEARS, duration: BASE * 1.4, easing: ENTER }),
              children: [
                ...card('counter-2-card', 640, 190, SURFACE, RADIUS_LG),
                text({ text: 'SECONDS', style: 'label', size: 26, letterSpacing: 5, fill: MUTED, y: -56 }),
                text({
                  id: 'counter-2-number',
                  text: counting(cueAnchor(n, 'show', 'billion'), 0.25, 1.9, 1_000_000_000, true),
                  style: 'display',
                  size: 76,
                  fill: INK,
                  y: 14,
                  features: { tnum: 1 },
                }),
              ],
            }),
          ],
        }),
      ],
      layout: { safe: true },
    }),
    display('years-number', '31.7', 210, PINK, CX, 600, {
      scale: spring(0, 1, { start: later(YEARS, 0.1), ...BOUNCY }),
      layout: { safe: true },
    }),
    display('years-unit', 'years', 96, INK, CX, 735, {
      opacity: tween(0, 1, { start: later(YEARS, 0.4), duration: BASE }),
      y: tween(765, 735, { start: later(YEARS, 0.4), duration: BASE, easing: ENTER }),
      layout: { safe: true },
    }),
    ...dots,
  ]);
}

function gap(): NodeSpec {
  return scene('s4', GAP, CTA, [
    display('gap-million', '1,000,000', 104, INK, CX, 540, {
      scale: spring(0, 1, { start: GAP, ...BOUNCY }),
      layout: { safe: true },
    }),
    group({
      id: 'times-pill',
      x: CX,
      y: 725,
      scale: spring(0, 1, { start: word('gap', 'one'), ...BOUNCY }),
      rotation: tween(-8, -3, { start: word('gap', 'one'), duration: BASE * 2, easing: ENTER }),
      children: [
        rect({ x: 8, y: 12, width: 470, height: 150, radius: 75, fill: INK }),
        rect({ width: 470, height: 150, radius: 75, fill: PINK, stroke: INK, strokeWidth: STROKE }),
        text({ text: '× 1,000', style: 'display', size: 100, fill: SURFACE, y: 4 }),
      ],
      layout: { safe: true },
    }),
    text({
      id: 'gap-billion',
      spans: [{ text: '1,000,000' }, { text: ',000', fill: PINK }],
      style: 'display',
      size: 76,
      fill: INK,
      align: 'center',
      x: CX,
      y: 930,
      lineHeight: 1,
      scale: spring(0, 1, { start: word('gap', 'more'), ...BOUNCY }),
      layout: { safe: true },
    }),
  ]);
}

function call(): NodeSpec {
  return scene('s5', CTA, END + 1, [
    group({
      id: 'cta',
      x: CX,
      y: 720,
      scale: spring(0.2, 1, { start: CTA, ...BOUNCY }),
      rotation: tween(6, -2, { start: CTA, duration: BASE * 2, easing: ENTER }),
      children: [
        ...card('cta-card', 640, 640, PINK, RADIUS_LG),
        text({
          id: 'cta-text',
          text: 'Follow\nfor more\nnumbers\nthat feel\nfake.',
          style: 'display',
          size: 96,
          lineHeight: 1,
          align: 'center',
          fill: SURFACE,
          kinetic: { by: 'line', from: { opacity: 0, y: 50 }, stagger: 0.4, easing: ENTER },
          progress: tween(0, 1, { start: later(CTA, 0.15), duration: 1.6, easing: 'linear' }),
        }),
      ],
      layout: { safe: true },
    }),
    group({
      id: 'plus',
      x: CX,
      y: 400,
      scale: spring(0, 1, { start: later(CTA, 0.5), ...BOUNCY }),
      children: [
        ellipse({ width: 120, height: 120, fill: VIOLET, stroke: INK, strokeWidth: STROKE }),
        path({ d: 'M -26 0 H 26 M 0 -26 V 26', stroke: SURFACE, strokeWidth: 12, strokeCap: 'round', fill: null }),
      ],
      layout: { safe: true },
    }),
  ]);
}

// ---------------------------------------------------------------- the page

/** The soft shapes behind everything run to the edges and drift slowly (the theme's camera is `drift`). */
function backdrop(): NodeSpec {
  return group({
    id: 'backdrop',
    children: [
      rect({ id: 'bg', x: W / 2, y: H / 2, width: W, height: H, fill: BG }),
      ellipse({
        id: 'blob-pink',
        width: 860,
        height: 860,
        fill: `${PINK}24`,
        x: tween(920, 860, { duration: DURATION, easing: 'linear' }),
        y: tween(200, 260, { duration: DURATION, easing: 'linear' }),
      }),
      rect({
        id: 'pill-white',
        width: 1100,
        height: 300,
        radius: 150,
        rotation: -24,
        fill: `${SURFACE}b3`,
        x: tween(120, 190, { duration: DURATION, easing: 'linear' }),
        y: tween(1560, 1500, { duration: DURATION, easing: 'linear' }),
      }),
      ellipse({
        id: 'blob-white',
        width: 640,
        height: 640,
        fill: `${SURFACE}99`,
        x: tween(900, 840, { duration: DURATION, easing: 'linear' }),
        y: tween(1380, 1440, { duration: DURATION, easing: 'linear' }),
      }),
    ],
  });
}

/** Five segments at the top of the safe zone, one per scene, filling as each starts. */
function progress(): NodeSpec {
  const starts: AnchorRef[] = [cue('tag'), MILLION, BILLION, GAP, CTA];
  return group({
    id: 'progress',
    children: starts.map((start, i) => {
      const x = 120 + 60 + i * 135;
      return group({
        id: `progress-${i}`,
        x,
        y: 318,
        children: [
          rect({ width: 120, height: 14, radius: 7, fill: `${INK}26` }),
          rect({
            width: 120,
            height: 14,
            radius: 7,
            fill: PINK,
            originX: -60,
            scaleX: tween(0, 1, { start, duration: 0.5, easing: ENTER }),
          }),
        ],
      });
    }),
  });
}

// ---------------------------------------------------------------- sound

const PLUCK: SynthRecipe = {
  duration: 0.3,
  note: 69,
  layers: [
    {
      source: { type: 'osc', wave: 'triangle', freq: 440 },
      filter: {
        type: 'lowpass',
        cutoff: {
          points: [
            [0, 3600],
            [0.25, 900],
          ],
          shape: 'exponential',
        },
      },
      env: { attack: 0.004, decay: 0.28, sustain: 0, release: 0.04, curve: 'exponential' },
    },
  ],
};
const BASS: SynthRecipe = {
  duration: 0.4,
  note: 45,
  layers: [
    {
      source: { type: 'osc', wave: 'sine', freq: 110 },
      env: { attack: 0.006, decay: 0.42, sustain: 0, release: 0.05, curve: 'exponential' },
    },
  ],
};

/** A bed at 120 BPM (C, Am, F, G): a bass on beats 1 and 3, an arpeggio on the eighth notes. */
function bed() {
  const BEAT = 0.5;
  const chords = [
    { bass: 48, tones: [60, 64, 67, 72] },
    { bass: 45, tones: [60, 64, 69, 72] },
    { bass: 41, tones: [60, 65, 69, 72] },
    { bass: 43, tones: [59, 62, 67, 71] },
  ];
  const pattern = [0, 1, 2, 3, 2, 1, 2, 1];
  const bass: Array<{ at: number; note: number; duration: number; velocity: number }> = [];
  const arp: Array<{ at: number; note: number; duration: number; velocity: number }> = [];
  const bars = Math.ceil(DURATION / (4 * BEAT));
  for (let bar = 0; bar < bars; bar++) {
    const chord = chords[bar % chords.length] as (typeof chords)[number];
    const t0 = bar * 4 * BEAT;
    for (const beat of [0, 2]) bass.push({ at: t0 + beat * BEAT, note: chord.bass, duration: 0.4, velocity: 0.9 });
    for (const [i, p] of pattern.entries()) {
      arp.push({
        at: t0 + i * BEAT * 0.5,
        note: chord.tones[p] as number,
        duration: 0.2,
        velocity: i % 2 === 0 ? 0.8 : 0.5,
      });
    }
  }
  const fits = <T extends { at: number }>(notes: T[]) => notes.filter((note) => note.at < DURATION - 0.5);
  return [
    synth({ id: 'bass', recipe: BASS, notes: fits(bass), gain: -17 }),
    synth({ id: 'arp', recipe: PLUCK, notes: fits(arp), gain: -23 }),
  ];
}

function sound() {
  const hit = (
    role: Parameters<typeof sfx>[0],
    id: string,
    start: AnchorRef,
    extra: { gain?: number; pitch?: number } = {},
  ) => sfx(role, start, { id: `sfx-${id}`, palette: L.palette, ...extra });
  const counts = (prefix: string, anchor: AnchorRef, count: number, span: number) =>
    Array.from({ length: count }, (_, i) =>
      hit('tick', `${prefix}-${i}`, later(anchor, i * (span / count)), { gain: -14, pitch: i * 0.7 }),
    );
  const cells = Array.from({ length: 12 }, (_, i) =>
    hit('click', `day-${i}`, later(MILLION, 0.55 + i * STAGGER), { gain: -9, pitch: i * 0.8 }),
  );
  const dots = Array.from({ length: 32 }, (_, i) =>
    hit('tick', `year-${i}`, later(YEARS, 0.8 + i * (STAGGER * 0.7)), { gain: -16, pitch: i * 0.5 }),
  );
  const fx = [
    hit('appear', 'tag', cue('tag')),
    hit('transition', 'title', QUIZ, { gain: -8 }),
    ...counts('count-1', word('title', 'million'), 9, 1.7),
    hit('highlight', 'million', MILLION, { gain: -6 }),
    ...cells,
    hit('swipe', 'billion', BILLION, { gain: -8 }),
    ...counts('count-2', later(BILLION, 0.25), 11, 1.9),
    hit('hit', 'years', YEARS, { gain: -4 }),
    hit('highlight', 'years-chime', later(YEARS, 0.1), { gain: -6, pitch: 3 }),
    ...dots,
    hit('swipe', 'gap', GAP, { gain: -8 }),
    hit('hit', 'pill', word('gap', 'one'), { gain: -3 }),
    hit('appear', 'billion-number', word('gap', 'more'), { pitch: 2 }),
    hit('swipe', 'cta', CTA, { gain: -8 }),
    hit('success', 'cta-success', later(CTA, 0.2), { gain: -4 }),
    hit('notify', 'cta-plus', later(CTA, 0.5), { gain: -6 }),
  ];
  const music = bed();
  return audioGraph({
    nodes: [
      voiceClip(n, { id: 'voice', asset: 'voice', start: NARRATION_START }),
      ...music,
      duck({ id: 'bed', inputs: music.map((m) => m.id), sidechain: 'voice', amount: 7 }),
      ...fx,
      bus({ id: 'master', inputs: ['voice', 'bed', ...fx.map((s) => s.id)] }),
    ],
    output: 'master',
    master: { normalize: { platform: 'youtube' } },
  });
}

export default composition({
  id: 'gallery-vertical-short',
  width: W,
  height: H,
  fps: 30,
  duration: DURATION,
  seed: 37,
  theme: { id: 'playful' },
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
    backdrop(),
    progress(),
    question(),
    million(),
    billion(),
    gap(),
    call(),
    captions({
      id: 'captions',
      narration: n,
      x: CX,
      y: 1226,
      size: 54,
      maxChars: 15,
      maxLines: 2,
      layout: { safe: true },
    }),
  ],
});
