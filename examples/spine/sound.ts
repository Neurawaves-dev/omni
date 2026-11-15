/**
 * Reference scene for the audio engine (T6): 10 s at 1080p30. A synthesized
 * 120 BPM music bed is analyzed for beats, which become beat anchors; sound
 * effects play on those anchors; a formant-synthesized voice line ducks the
 * music. The visuals pulse on the beats, light each spoken word, and meter
 * the ducked music and the voice. The mix is normalized to YouTube's -14
 * LUFS with the limiter's -1 dBTP ceiling.
 *
 * Render: pnpm omni render examples/spine/sound.ts -o out/sound.mp4
 */
import {
  type AudioData,
  type AudioGraph,
  audioGraph,
  beatAnchors,
  bus,
  detectBeats,
  duck,
  eq,
  gain,
  mix,
  reverb,
  type SynthRecipe,
  sfx,
  synth,
  voice,
} from '@omni/audio';
import { readWav } from '@omni/audio/node';
import {
  type Anchor,
  at,
  composition,
  ellipse,
  group,
  type KeyframeInput,
  keyframes,
  type NodeSpec,
  path,
  rect,
  spring,
  tween,
} from '@omni/core';
import { VOICE_PATH, VOICE_TEXT, VOICE_WORDS } from './make-voice.ts';

/** sha256 of assets/voice.wav, which spine/make-voice.ts generates. */
export const VOICE_SHA256 = 'fa729fa94cba9348887dd8b5177b434bbbd464ab9495ec5d75471464b6d0a521';
/** Composition time where the voice line starts. */
export const VOICE_START = 3;

const W = 1920;
const H = 1080;
const SECONDS = 10;
const FPS = 30;
const BEAT = 0.5;
const BEATS = SECONDS / BEAT;

const exp = (points: [number, number][]) => ({ points, shape: 'exponential' as const });

const KICK: SynthRecipe = {
  duration: 0.3,
  layers: [
    {
      source: {
        type: 'osc',
        wave: 'sine',
        freq: exp([
          [0, 160],
          [0.11, 46],
        ]),
      },
      env: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.02 },
    },
    {
      source: { type: 'noise', color: 'white' },
      gain: -16,
      filter: { type: 'highpass', cutoff: 3000 },
      env: { attack: 0.0005, decay: 0.006, sustain: 0, release: 0.003 },
    },
  ],
};
const CLAP: SynthRecipe = {
  duration: 0.02,
  gain: -7,
  repeat: { count: 3, interval: 0.011, decay: -2 },
  layers: [
    {
      source: { type: 'noise', color: 'white' },
      filter: { type: 'bandpass', cutoff: 1400, q: 0.9 },
      env: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.03 },
    },
  ],
};
const HAT: SynthRecipe = {
  duration: 0.03,
  gain: -15,
  layers: [
    {
      source: { type: 'noise', color: 'white' },
      filter: { type: 'highpass', cutoff: 8000 },
      env: { attack: 0.0005, decay: 0.045, sustain: 0, release: 0.01 },
    },
  ],
};
const BASS: SynthRecipe = {
  duration: 0.4,
  note: 45,
  gain: -9,
  layers: [
    {
      source: { type: 'osc', wave: 'saw', freq: 110 },
      filter: {
        type: 'lowpass',
        cutoff: exp([
          [0, 1400],
          [0.25, 500],
        ]),
        q: 1.6,
        keytrack: 0.5,
      },
      env: { attack: 0.004, decay: 0.18, sustain: 0.65, release: 0.08 },
    },
    { source: { type: 'osc', wave: 'sine', freq: 55 }, gain: -4, env: { attack: 0.004, sustain: 1, release: 0.08 } },
  ],
};
const PAD: SynthRecipe = {
  duration: 1.9,
  note: 60,
  gain: -21,
  layers: [-8, 8].map((detune, i) => ({
    source: { type: 'osc' as const, wave: 'saw' as const, freq: 261.63, detune },
    pan: i === 0 ? -0.5 : 0.5,
    filter: {
      type: 'lowpass' as const,
      cutoff: exp([
        [0, 700],
        [1.2, 2200],
        [2, 1200],
      ]),
      q: 1.2,
    },
    env: { attack: 0.35, decay: 0.6, sustain: 0.7, release: 0.5 },
  })),
};

/** Chords per two-second bar (MIDI notes), and their bass roots. */
const CHORDS = [
  [57, 60, 64],
  [53, 57, 60],
  [55, 60, 64],
  [55, 59, 62],
  [57, 60, 64],
];
const ROOTS = [45, 41, 48, 43, 45];

const beats = Array.from({ length: BEATS }, (_, b) => b);
const SFX = [
  'riser',
  'impact',
  'pop-1',
  'pop-2',
  'pop-3',
  'whoosh',
  'chime',
  'success',
  'tick-17',
  'tick-18',
  'tick-19',
];

/** The audio graph. Effects use beat anchors, which come from analyzing the music bus. */
function soundGraph(): AudioGraph {
  return audioGraph({
    nodes: [
      synth({ id: 'kick', recipe: KICK, notes: beats.map((b) => ({ at: b * BEAT })) }),
      synth({
        id: 'clap',
        recipe: CLAP,
        notes: beats.filter((b) => b >= 4 && b % 2 === 1).map((b) => ({ at: b * BEAT })),
      }),
      synth({ id: 'hat', recipe: HAT, notes: beats.map((b) => ({ at: b * BEAT + BEAT / 2 })) }),
      synth({
        id: 'bass',
        recipe: BASS,
        notes: beats.filter((b) => b >= 4).map((b) => ({ at: b * BEAT, note: ROOTS[Math.floor(b / 4)] as number })),
      }),
      synth({
        id: 'pad',
        recipe: PAD,
        notes: CHORDS.flatMap((chord, bar) => chord.map((note) => ({ at: bar * 2, note, duration: 1.9 }))),
      }),
      bus({ id: 'music', inputs: ['kick', 'clap', 'hat', 'bass', 'pad'], gain: -3 }),
      voice({
        id: 'voice',
        asset: 'voice',
        start: VOICE_START,
        text: VOICE_TEXT,
        speaker: 'narrator',
        words: VOICE_WORDS,
      }),
      eq({
        id: 'voice-eq',
        inputs: ['voice'],
        bands: [
          { type: 'highpass', frequency: 90 },
          { type: 'peaking', frequency: 3000, q: 1, gain: 2 },
        ],
      }),
      duck({
        id: 'ducked',
        inputs: ['music'],
        sidechain: 'voice',
        amount: 9,
        threshold: -36,
        attack: 0.06,
        release: 0.35,
        hold: 0.25,
      }),
      sfx('build', at('beat-4', { offset: -2 }), { id: 'riser', gain: -9 }),
      sfx('hit', at('beat-4'), { id: 'impact', gain: -2 }),
      ...[1, 2, 3].map((b) => sfx('appear', at(`beat-${b}`), { id: `pop-${b}`, gain: -7, pitch: (b - 1) * 2 })),
      sfx('transition', at('beat-13', { offset: -0.35 }), { id: 'whoosh', gain: -6 }),
      sfx('highlight', at('beat-14'), { id: 'chime', gain: -7 }),
      sfx('success', at('beat-16'), { id: 'success', gain: -6 }),
      ...[17, 18, 19].map((b) => sfx('tick', at(`beat-${b}`), { id: `tick-${b}`, gain: -9 })),
      bus({ id: 'sfx', inputs: SFX }),
      gain({ id: 'send', inputs: ['sfx', 'voice-eq'], gain: -12 }),
      reverb({ id: 'room', inputs: ['send'], decay: 1.6, damping: 0.6, mix: 1 }),
      bus({ id: 'master', inputs: ['ducked', 'voice-eq', 'sfx', 'room'] }),
    ],
    output: 'master',
    master: { normalize: { platform: 'youtube' } },
  });
}

const graph = soundGraph();

/** Beats detected in the music bus (the bed alone, before ducking and the master stage). */
export const beatAnalysis = detectBeats(
  mix(graph, { duration: SECONDS, output: 'music', master: false, measure: false }).audio,
);

const wordAnchors: Record<string, Anchor> = Object.fromEntries(
  VOICE_WORDS.map((w, i) => [
    `word-${i}`,
    { id: `word-${i}`, kind: 'word', ref: w.text, time: VOICE_START + w.start, end: VOICE_START + w.end },
  ]),
);
const anchors: Record<string, Anchor> = { ...beatAnchors(beatAnalysis), ...wordAnchors };

/** Levels per video frame (0..1 over -48..-6 dBFS) of a node of the graph, for the meters. */
function levels(output: string, assets: Record<string, AudioData>): number[] {
  const audio = mix(graph, { duration: SECONDS, output, master: false, measure: false, anchors, assets }).audio;
  const [l, r] = audio.channels as [Float32Array, Float32Array];
  const per = 48_000 / FPS;
  return Array.from({ length: SECONDS * FPS }, (_, f) => {
    let sum = 0;
    for (let i = f * per; i < (f + 1) * per; i++) sum += ((l[i] as number) ** 2 + (r[i] as number) ** 2) / 2;
    const db = 10 * Math.log10(sum / per + 1e-12);
    return Math.min(1, Math.max(0, (db + 48) / 42));
  });
}

const voiceAudio = await readWav(VOICE_PATH);
const assetsForLevels = { voice: voiceAudio };
const musicLevels = levels('ducked', assetsForLevels);
const voiceLevels = levels('voice-eq', assetsForLevels);

/** A static backdrop in a group, so the renderer's layer cache draws it once. */
function backdrop(): NodeSpec {
  return group({
    id: 'backdrop',
    children: [
      rect({
        id: 'sky',
        x: W / 2,
        y: H / 2,
        width: W,
        height: H,
        fill: {
          type: 'linear',
          from: [-W / 2, -H / 2],
          to: [W / 2, H / 2],
          stops: [
            { offset: 0, color: '#0b1120' },
            { offset: 0.6, color: '#172554' },
            { offset: 1, color: '#2e1065' },
          ],
        },
      }),
      ellipse({
        id: 'glow',
        x: 420,
        y: 560,
        width: 900,
        height: 900,
        fill: {
          type: 'radial',
          center: [0, 0],
          radius: 450,
          stops: [
            { offset: 0, color: 'rgba(56, 189, 248, 0.16)' },
            { offset: 1, color: 'rgba(56, 189, 248, 0)' },
          ],
        },
      }),
    ],
  });
}

/** A ring that kicks on every detected beat. */
function beatRing(): NodeSpec {
  const pulse: KeyframeInput<number>[] = [[0, 1]];
  for (let b = 0; b < beatAnalysis.beats.length; b++) {
    pulse.push([at(`beat-${b}`), 1.14, 'hold'], [at(`beat-${b}`, { offset: 0.3 }), 1, 'cubic-out']);
  }
  return group({
    id: 'beat-ring',
    x: 420,
    y: 560,
    scale: keyframes(pulse),
    children: [
      ellipse({ width: 300, height: 300, stroke: '#38bdf8', strokeWidth: 10 }),
      ellipse({ width: 180, height: 180, fill: [0.22, 0.74, 0.97, 0.18] }),
      ellipse({ width: 60, height: 60, fill: '#e0f2fe' }),
    ],
  });
}

/** Three dots that pop in on beats 1 to 3, as the pop sounds play. */
function dots(): NodeSpec[] {
  return [1, 2, 3].map((b) =>
    ellipse({
      id: `dot-${b}`,
      x: 300 + (b - 1) * 120,
      y: 230,
      width: 70,
      height: 70,
      fill: ['#f472b6', '#facc15', '#4ade80'][b - 1] as string,
      scale: spring(0, 1, { start: at(`beat-${b}`), duration: 0.45, bounce: 0.45 }),
    }),
  );
}

/** A card that drops in on the impact at beat 4. */
function card(): NodeSpec {
  return group({
    id: 'card',
    x: 1230,
    y: spring(-260, 380, { start: at('beat-4', { offset: -0.18 }), duration: 0.55, bounce: 0.3 }),
    children: [
      rect({ width: 900, height: 300, radius: 36, fill: '#1e293b', stroke: [1, 1, 1, 0.25], strokeWidth: 3 }),
      rect({ x: -230, y: -60, width: 340, height: 28, radius: 14, fill: '#f97316' }),
      rect({ x: -150, y: 0, width: 500, height: 20, radius: 10, fill: [1, 1, 1, 0.55] }),
      rect({ x: -200, y: 50, width: 400, height: 20, radius: 10, fill: [1, 1, 1, 0.35] }),
      ellipse({ x: 320, y: 0, width: 150, height: 150, fill: '#38bdf8' }),
    ],
  });
}

/** Meters: the ducked music (cyan) dips while the voice (amber) speaks. */
function meters(): NodeSpec[] {
  const bar = (id: string, y: number, color: string, values: number[]): NodeSpec =>
    group({
      id,
      x: 860,
      y,
      children: [
        rect({ x: 360, width: 720, height: 34, radius: 17, fill: [1, 1, 1, 0.08] }),
        rect({
          originX: -360,
          x: 360,
          width: 720,
          height: 34,
          radius: 17,
          fill: color,
          scaleX: keyframes(values.map((v, f) => [f / FPS, Math.max(0.02, v)] as const)),
        }),
        ellipse({ x: -40, width: 34, height: 34, fill: color }),
      ],
    });
  return [bar('music-meter', 700, '#22d3ee', musicLevels), bar('voice-meter', 770, '#fbbf24', voiceLevels)];
}

/** One pill per spoken word, lit from the word's start to a little after its end. */
function words(): NodeSpec[] {
  const widths = VOICE_WORDS.map((w) => 120 + (w.end - w.start) * 300);
  const gap = 28;
  const total = widths.reduce((s, w) => s + w, 0) + gap * (widths.length - 1);
  let x = W / 2 - total / 2;
  return VOICE_WORDS.map((_, i) => {
    const width = widths[i] as number;
    const cx = x + width / 2;
    x += width + gap;
    const id = `word-${i}`;
    return rect({
      id: `pill-${i}`,
      x: cx,
      y: 940,
      width,
      height: 64,
      radius: 32,
      fill: '#fbbf24',
      opacity: keyframes([
        [0, 0.18],
        [at(id), 0.18],
        [at(id, { offset: 0.06 }), 1, 'cubic-out'],
        [at(id, { edge: 'end' }), 1],
        [at(id, { edge: 'end', offset: 0.4 }), 0.45, 'sine-in-out'],
      ]),
      scale: keyframes([
        [at(id), 1],
        [at(id, { offset: 0.08 }), 1.08, 'cubic-out'],
        [at(id, { offset: 0.3 }), 1, 'sine-in-out'],
      ]),
    });
  });
}

/** A star on the chime, a check on the success sound, and three ticks counting down. */
function accents(): NodeSpec[] {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 70 : 28;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    points.push(`${(Math.cos(a) * r).toFixed(3)} ${(Math.sin(a) * r).toFixed(3)}`);
  }
  return [
    path({
      id: 'star',
      x: 1640,
      y: 210,
      d: `M${points.join(' L')} Z`,
      fill: '#fde047',
      scale: spring(0, 1, { start: at('beat-14'), duration: 0.6, bounce: 0.5 }),
      rotation: tween(0, 72, { start: at('beat-14'), duration: 1.5, easing: 'cubic-out' }),
    }),
    path({
      id: 'check',
      x: 1550,
      y: 380,
      d: 'M -38 2 L -10 30 L 40 -30',
      stroke: '#0f172a',
      strokeWidth: 14,
      strokeCap: 'round',
      strokeJoin: 'round',
      trimEnd: tween(0, 1, { start: at('beat-16'), duration: 0.35, easing: 'cubic-out' }),
    }),
    ...[17, 18, 19].map((b, i) =>
      ellipse({
        id: `tick-${b}`,
        x: 1500 + i * 70,
        y: 600,
        width: 34,
        height: 34,
        fill: '#e2e8f0',
        opacity: keyframes([
          [0, 0.15],
          [at(`beat-${b}`), 1, 'hold'],
          [at(`beat-${b}`, { offset: 0.35 }), 0.4, 'cubic-out'],
        ]),
      }),
    ),
  ];
}

export default composition({
  id: 'spine-sound',
  width: W,
  height: H,
  fps: FPS,
  duration: SECONDS,
  seed: 6,
  anchors,
  assets: { voice: { kind: 'audio', src: 'assets/voice.wav', duration: 3, sha256: VOICE_SHA256 } },
  audio: graph,
  children: [backdrop(), beatRing(), ...dots(), card(), ...meters(), ...words(), ...accents()],
});
