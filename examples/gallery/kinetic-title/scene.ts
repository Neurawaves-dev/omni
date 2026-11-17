/**
 * kinetic-title (T34a): a kinetic typography opener in the Swiss style. Three
 * words, one per beat group at 120 BPM, each set in huge Inter and revealed
 * letter by letter from under a baseline: "Weight." swells from the thinnest
 * to the heaviest cut, "Rhythm." lands while a row of bars counts the beats,
 * "Space." thins and spreads across the page. Then the three words stack in a
 * lockup whose weights fall into a ladder beside a red brand bar.
 * 14 s, 16:9 at 1080p30, with synthesized sound on the beat grid. Theme: swiss.
 *
 * Omni features: per-grapheme kinetic reveals with a baseline clip, animated
 * variable weight and letter spacing (Inter's wght axis), marker and beat
 * anchors that every animation and sound is pinned to, a live readout of the
 * axis written in the scene expression language, the swiss theme, a
 * synthesized sound palette, loudness normalization.
 *
 * Render: pnpm omni render examples/gallery/kinetic-title/scene.ts -o out/gallery/kinetic-title.mp4 --workers 1
 */
import '@omni/scene';
import { audioGraph, bus, sfx, synth } from '@omni/audio';
import { at, composition, group, keyframes, type NodeSpec, path, rect, tween } from '@omni/core';
import { text } from '@omni/text';
import { look } from '../kit-a.ts';

const W = 1920;
const H = 1080;
const FPS = 30;
const BPM = 120;
const BEAT = 60 / BPM;
const BEATS = 32;
const DURATION = BEATS * BEAT;
const MARGIN = 120;

const L = look('swiss');
const INK = L.color('ink');
const MUTED = L.color('muted');
const RED = L.color('accent');
const BG = L.color('bg');
const ENTER = L.easing('enter');
const EXIT = L.easing('exit');
const MOVE = L.easing('move');
const BASE = L.duration('base');
const SLOW = L.duration('slow');
const BOLD = L.tokens['shape.stroke.bold'] as number;
const THIN = L.tokens['shape.stroke.thin'] as number;
const TRACKING = L.tokens['type.display'] as { tracking?: number };

/** The beat grid and the four sections of the piece, as anchors every animation and sound is pinned to. */
const SECTIONS = { 'word-1': 2, 'word-2': 8, 'word-3': 14, lockup: 20 } as const;
const anchors = {
  ...Object.fromEntries(
    Object.entries(SECTIONS).map(([id, beat]) => [id, { kind: 'marker' as const, ref: id, time: beat * BEAT }]),
  ),
  ...Object.fromEntries(
    Array.from({ length: BEATS }, (_, i) => [`beat-${i}`, { kind: 'beat' as const, ref: String(i), time: i * BEAT }]),
  ),
};
const beat = (i: number, offset = 0) => at(`beat-${i}`, offset === 0 ? {} : { offset });
const section = (id: keyof typeof SECTIONS, offset = 0) => at(id, offset === 0 ? {} : { offset });

// ---------------------------------------------------------------- the frame

/** The rules, the header and footer labels, the beat squares: on screen the whole time. */
function frame(): NodeSpec[] {
  const label = (id: string, value: string, x: number, y: number, anchorX = 0, extra: Record<string, unknown> = {}) =>
    text({ id, text: value, style: 'label', size: 22, fill: MUTED, x, y, anchorX, ...extra });
  const squares = Array.from({ length: 8 }, (_, i) => {
    // Square i is red on beats i, i + 8, i + 16, i + 24, and ink otherwise.
    const frames: Array<[number, string, 'hold']> = [[0, INK, 'hold']];
    for (let b = i; b < BEATS; b += 8) {
      frames.push([b * BEAT, RED, 'hold'], [(b + 1) * BEAT, INK, 'hold']);
    }
    return rect({
      id: `beat-square-${i}`,
      x: W - MARGIN - 10 - (7 - i) * 32,
      y: 1018,
      width: 20,
      height: 20,
      fill: keyframes(frames),
    });
  });
  const counter = (n: number, from: string, to: string | null) =>
    label(`counter-${n}`, `0${n} / 04`, W - MARGIN, 64, 1, {
      window: [from === 'start' ? 0 : at(from), to === null ? DURATION : at(to)],
    });
  const rule = (id: string, y: number, width: number, start: number, duration: number) =>
    path({
      id,
      d: `M ${MARGIN} ${y} H ${W - MARGIN}`,
      stroke: INK,
      strokeWidth: width,
      strokeCap: 'butt',
      fill: null,
      trimEnd: tween(0, 1, { start, duration, easing: ENTER }),
    });
  return [
    rect({ id: 'paper', x: W / 2, y: H / 2, width: W, height: H, fill: BG }),
    rect({
      id: 'mark',
      x: MARGIN + 11,
      y: 64,
      width: 22,
      height: 22,
      fill: RED,
      scale: tween(0, 1, { start: 0.1, duration: SLOW, easing: ENTER }),
    }),
    label('header', 'OMNI  /  TYPE SEQUENCE', MARGIN + 40, 64, 0, {
      opacity: tween(0, 1, { start: 0.3, duration: BASE }),
    }),
    counter(1, 'start', 'word-2'),
    counter(2, 'word-2', 'word-3'),
    counter(3, 'word-3', 'lockup'),
    counter(4, 'lockup', null),
    rule('rule-top', 104, BOLD, 0, SLOW),
    rule('rule-bottom', 972, THIN, 0.2, SLOW),
    text({
      id: 'readout',
      text: {
        kind: 'expr',
        lang: 'omni',
        src: "'wght ' + fixed(if(time < 4, prop('w1', 'weight'), if(time < 7, prop('w2', 'weight'), if(time < 10, prop('w3', 'weight'), prop('l3', 'weight')))), 0)",
      },
      style: 'code',
      size: 24,
      fill: INK,
      x: MARGIN,
      y: 1018,
      anchorX: 0,
      opacity: tween(0, 1, { start: 0.5, duration: BASE }),
    }),
    ...squares,
  ];
}

// ---------------------------------------------------------------- the three words

/** The band the words rise through: a clip from just under the header rule to just above the footer. */
const BAND = { shape: 'rect', x: 0, y: 150, width: W, height: 800 } as const;

type WordInput = {
  id: string;
  value: string;
  size: number;
  start: ReturnType<typeof at>;
  end: ReturnType<typeof at>;
  weight: NonNullable<NonNullable<Parameters<typeof text>[0]>['weight']>;
  order?: 'forward' | 'reverse' | 'center' | 'edges';
  letterSpacing?: NonNullable<NonNullable<Parameters<typeof text>[0]>['letterSpacing']>;
  stagger?: number;
};

/** One word under a clip: its letters rise from below the baseline, and the whole word leaves upward. */
function word(w: WordInput): NodeSpec {
  const rise = 1.4;
  return group({
    id: `${w.id}-band`,
    window: [w.start, at(w.end.anchor, { offset: (w.end.offset ?? 0) + 0.55 })],
    clip: BAND,
    y: tween(0, -520, { start: w.end, duration: 0.5, easing: EXIT }),
    children: [
      text({
        id: w.id,
        spans: [{ text: w.value.slice(0, -1) }, { text: '.', fill: RED, weight: 900 }],
        font: L.tokens['type.family.display'] as string,
        size: w.size,
        weight: w.weight,
        lineHeight: 1,
        fill: INK,
        x: MARGIN - 6,
        y: 520,
        anchorX: 0,
        ...(w.letterSpacing === undefined ? {} : { letterSpacing: w.letterSpacing }),
        kinetic: {
          by: 'grapheme',
          from: { y: 560 },
          stagger: w.stagger ?? 0.6,
          easing: ENTER,
          order: w.order ?? 'forward',
        },
        progress: tween(0, 1, { start: w.start, duration: rise, easing: 'linear' }),
      }),
    ],
  });
}

function words(): NodeSpec[] {
  const tight = (TRACKING.tracking ?? -0.04) * 340;
  // Rhythm: a row of six bars below the word counts its beats, each growing on its beat and red while it is the current one.
  const gap = 24;
  const barW = (W - 2 * MARGIN - 5 * gap) / 6;
  const bars = Array.from({ length: 6 }, (_, i) => {
    const on = 8 + i;
    return rect({
      id: `bar-${i}`,
      x: MARGIN + barW / 2 + i * (barW + gap),
      y: 906,
      width: barW,
      height: 40,
      originY: 20,
      fill: keyframes([
        [0, RED],
        [beat(on + 1), INK, 'hold'],
      ]),
      scaleY: tween(0, 1, { start: beat(on), duration: BASE, easing: ENTER }),
      window: [beat(on), section('word-3', 0.55)],
    });
  });
  return [
    word({
      id: 'w1',
      value: 'Weight.',
      size: 400,
      start: section('word-1'),
      end: section('word-1', 5 * BEAT),
      weight: tween(100, 900, { start: section('word-1'), duration: 2.2, easing: 'cubic-in-out' }),
    }),
    word({
      id: 'w2',
      value: 'Rhythm.',
      size: 400,
      start: section('word-2'),
      end: section('word-2', 5 * BEAT),
      weight: 900,
      order: 'center',
      stagger: 0.8,
    }),
    ...bars,
    word({
      id: 'w3',
      value: 'Space.',
      size: 340,
      start: section('word-3'),
      end: section('word-3', 5 * BEAT),
      weight: tween(900, 200, { start: section('word-3'), duration: 2.0, easing: 'cubic-in-out' }),
      letterSpacing: tween(tight, 118, { start: section('word-3', 0.3), duration: 1.9, easing: ENTER }),
      order: 'edges',
    }),
  ];
}

// ---------------------------------------------------------------- the lockup

function lockup(): NodeSpec[] {
  const values = ['Weight.', 'Rhythm.', 'Space.'];
  const y = [260, 530, 800];
  // The weights fall into a ladder (900, 500, 100) and, on the last bar, flip over (100, 500, 900).
  const weights = [
    keyframes([
      [0, 900],
      [section('lockup', 4.0), 900],
      [section('lockup', 5.4), 100, MOVE],
    ]),
    keyframes([
      [0, 900],
      [section('lockup', 2.0), 900],
      [section('lockup', 3.2), 500, MOVE],
    ]),
    keyframes([
      [0, 900],
      [section('lockup', 2.4), 900],
      [section('lockup', 3.6), 100, MOVE],
      [section('lockup', 4.2), 100],
      [section('lockup', 5.4), 900, MOVE],
    ]),
  ];
  const lines = values.map((value, i) => {
    const start = section('lockup', i * 0.18);
    return group({
      id: `l${i + 1}-band`,
      window: [section('lockup'), DURATION],
      clip: BAND,
      children: [
        text({
          id: `l${i + 1}`,
          spans: [{ text: value.slice(0, -1) }, { text: '.', fill: RED, weight: 900 }],
          font: L.tokens['type.family.display'] as string,
          size: 232,
          weight: weights[i] as ReturnType<typeof keyframes>,
          lineHeight: 1,
          fill: INK,
          x: MARGIN - 4,
          y: y[i] as number,
          anchorX: 0,
          kinetic: { by: 'grapheme', from: { y: 340 }, stagger: 0.55, easing: ENTER },
          progress: tween(0, 1, { start, duration: 1.1, easing: 'linear' }),
        }),
      ],
    });
  });
  const rules = [420, 690].map((ry, i) =>
    path({
      id: `lock-rule-${i}`,
      d: `M ${MARGIN} ${ry} H 1480`,
      stroke: INK,
      strokeWidth: BOLD,
      strokeCap: 'butt',
      fill: null,
      trimEnd: tween(0, 1, { start: section('lockup', 0.35 + i * 0.15), duration: SLOW, easing: ENTER }),
    }),
  );
  const brand = group({
    id: 'brand',
    x: 1700,
    y: 150,
    window: [section('lockup'), DURATION],
    children: [
      rect({
        id: 'brand-bar',
        y: 400,
        width: 200,
        height: 800,
        originY: -400,
        fill: RED,
        scaleY: tween(0, 1, { start: section('lockup'), duration: SLOW, easing: ENTER }),
      }),
      text({
        id: 'brand-name',
        text: 'OMNI',
        font: L.tokens['type.family.display'] as string,
        size: 150,
        weight: 800,
        fill: BG,
        y: 400,
        rotation: -90,
        opacity: tween(0, 1, { start: section('lockup', 0.6), duration: BASE }),
      }),
    ],
  });
  return [...lines, ...rules, brand];
}

// ---------------------------------------------------------------- sound

function sound() {
  const hit = (
    role: Parameters<typeof sfx>[0],
    id: string,
    start: ReturnType<typeof at>,
    extra: { gain?: number; pitch?: number } = {},
  ) => sfx(role, start, { id: `sfx-${id}`, palette: L.palette, ...extra });
  // A soft tick on every beat, a firmer one on each downbeat; the bars' beats ring higher.
  const ticks = Array.from({ length: BEATS - 1 }, (_, i) => i + 1).map((b) =>
    hit(b >= 8 && b < 14 ? 'highlight' : 'tick', `beat-${b}`, beat(b), {
      gain: b % 4 === 0 ? -17 : -25,
      pitch: b % 4 === 0 ? 2 : 0,
    }),
  );
  const sections = [
    hit('hit', 'word-1', section('word-1'), { gain: -2 }),
    hit('hit', 'word-2', section('word-2'), { gain: -2, pitch: -2 }),
    hit('hit', 'word-3', section('word-3'), { gain: -2, pitch: -4 }),
    hit('hit', 'lockup', section('lockup'), { gain: 0, pitch: -6 }),
    hit('transition', 'exit-1', section('word-1', 5 * BEAT), { gain: -9 }),
    hit('transition', 'exit-2', section('word-2', 5 * BEAT), { gain: -9, pitch: 2 }),
    hit('transition', 'exit-3', section('word-3', 5 * BEAT), { gain: -9, pitch: 4 }),
    hit('swipe', 'ladder-1', section('lockup', 2.0), { gain: -8 }),
    hit('swipe', 'ladder-2', section('lockup', 2.4), { gain: -8, pitch: -3 }),
    hit('highlight', 'ladder-done', section('lockup', 3.6), { gain: -8, pitch: -2 }),
    hit('swipe', 'flip-1', section('lockup', 4.0), { gain: -8 }),
    hit('swipe', 'flip-2', section('lockup', 4.3), { gain: -8, pitch: -3 }),
    hit('success', 'end', section('lockup', 5.4), { gain: -4 }),
    synth({ id: 'riser', recipe: 'riser', start: beat(16), gain: -16 }),
  ];
  const all = [...ticks, ...sections];
  return audioGraph({
    nodes: [...all, bus({ id: 'master', inputs: all.map((s) => s.id) })],
    output: 'master',
    master: { normalize: { platform: 'youtube' } },
  });
}

export default composition({
  id: 'gallery-kinetic-title',
  width: W,
  height: H,
  fps: FPS,
  duration: DURATION,
  seed: 36,
  theme: { id: 'swiss' },
  anchors,
  audio: sound(),
  children: [...frame(), ...words(), ...lockup()],
});
