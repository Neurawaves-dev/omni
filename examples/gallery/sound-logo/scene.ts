/**
 * Sound logo (T34b): an eight second logo sting for an invented film company
 * (NEURAWAVES PRESENTS, the owner's own name, so no third-party mark), in the noir theme. A synthesized score (a heartbeat
 * pulse and a low drone) is analyzed for beats; the beats become anchors; the
 * riser, whoosh, impact, chime and closing thud are theme sound effects placed
 * on those anchors, and every picture change lands on the same anchors. The
 * picture is graded with a LUT made in code, with a vignette and moving film
 * grain on top. Nothing comes from outside: the mark is drawn, the sound is
 * synthesized and the name is made up.
 *
 * Beats at 120 BPM, from beat-0 at 0.5 s:
 *   beat-0  the pulse starts; a crimson line draws from the center
 *   beat-1  the riser starts
 *   beat-4  the whoosh; the line opens into a split disc
 *   beat-5  the impact: flash, a punch of scale, the name appears letter by letter
 *   beat-7  the chime; the tagline and its two rules
 *   beat-12 one low thud; the picture fades to black
 *
 * Every color, font, easing and the sound palette come from the noir theme;
 * the grain is the theme's 0.4 at a fifth of its strength, because eight
 * seconds of full grain lift the blacks. The only expression is the frame
 * counter that moves the grain.
 *
 * 8 s at 1080p30, -14 LUFS.
 * Render: pnpm omni render examples/gallery/sound-logo/scene.ts -o out/gallery/sound-logo.mp4 --workers 1
 */
import {
  type AudioGraph,
  audioGraph,
  beatAnchors,
  bus,
  detectBeats,
  fade as fadeNode,
  gain,
  mix,
  reverb,
  type SynthRecipe,
  sfx,
  synth,
} from '@omni/audio';
import {
  at,
  composition,
  type Easing,
  ellipse,
  group,
  type KeyframeInput,
  keyframes,
  type NodeSpec,
  path,
  rect,
  tween,
} from '@omni/core';
import '@omni/scene'; // installs the `omni` expression language the grain uses
import { text } from '@omni/text';
import { getTheme, soundPalette, tokensOf } from '@omni/themes';
import { adjust, lutAsset, writeCube } from '@omni/vector';

const THEME = getTheme('noir');
const T = tokensOf(THEME);
const C = {
  bg: T['color.bg'] as string,
  ink: T['color.ink'] as string,
  crimson: T['color.accent'] as string,
  gold: T['color.accent2'] as string,
};
const ENTER = T['motion.easing.enter'] as Easing;
const EXIT = T['motion.easing.exit'] as Easing;
const MOVE = T['motion.easing.move'] as Easing;
const DUR = {
  fast: T['motion.duration.fast'] as number,
  base: T['motion.duration.base'] as number,
  slow: T['motion.duration.slow'] as number,
};

export const W = 1920;
export const H = 1080;
export const SECONDS = 8;
export const FPS = 30;
const BEAT = 0.5;
const FIRST_BEAT = 0.5;
/** Thumps of the heartbeat, one per beat from beat-0. */
export const THUMPS = 13;

// ----------------------------------------------------------------------------
// The score: a heartbeat pulse and a drone. The beats are found in it.
// ----------------------------------------------------------------------------
const exp = (points: [number, number][]) => ({ points, shape: 'exponential' as const });

const THUMP: SynthRecipe = {
  duration: 0.35,
  layers: [
    {
      source: {
        type: 'osc',
        wave: 'sine',
        freq: exp([
          [0, 120],
          [0.12, 44],
        ]),
      },
      env: { attack: 0.003, decay: 0.4, sustain: 0, release: 0.03 },
    },
    {
      source: { type: 'noise', color: 'brown' },
      gain: -14,
      filter: { type: 'lowpass', cutoff: 240 },
      env: { attack: 0.002, decay: 0.08, sustain: 0, release: 0.02 },
    },
  ],
};

const DRONE: SynthRecipe = {
  duration: 6,
  note: 45,
  gain: -20,
  layers: [
    ...[-9, 9].map((detune, i) => ({
      source: { type: 'osc' as const, wave: 'saw' as const, freq: 110, detune },
      pan: i === 0 ? -0.5 : 0.5,
      filter: {
        type: 'lowpass' as const,
        cutoff: exp([
          [0, 160],
          [3, 520],
          [6, 240],
        ]),
        q: 1.2,
      },
      env: { attack: 2.6, decay: 0.5, sustain: 0.8, release: 1.4 },
    })),
    {
      source: { type: 'osc' as const, wave: 'sine' as const, freq: 55 },
      gain: -4,
      env: { attack: 2.2, decay: 0.5, sustain: 0.9, release: 1.4 },
    },
  ],
};

const palette = soundPalette(THEME);

function scoreGraph(): AudioGraph {
  return audioGraph({
    nodes: [
      synth({
        id: 'pulse',
        recipe: THUMP,
        notes: Array.from({ length: THUMPS }, (_, k) => ({ at: FIRST_BEAT + k * BEAT })),
      }),
      synth({ id: 'drone', recipe: DRONE, notes: [{ at: 0, duration: 6 }] }),
      // The bed swells to the impact, then sits lower under the name.
      bus({
        id: 'bed',
        inputs: ['pulse', 'drone'],
        gain: keyframes([
          [0, -24],
          [3, -9, 'cubic-in'],
          [3.15, -15, 'cubic-out'],
          [6.5, -15],
        ]),
      }),
      sfx('build', at('beat-5', { offset: -2 }), { id: 'riser', palette }),
      sfx('transition', at('beat-4', { offset: -0.15 }), { id: 'whoosh', palette }),
      sfx('hit', at('beat-5'), { id: 'impact', palette }),
      sfx('appear', at('beat-5', { offset: 0.05 }), { id: 'swoosh', palette }),
      sfx('highlight', at('beat-7'), { id: 'chime', palette }),
      sfx('hit', at('beat-12'), { id: 'thud', palette, gain: -7, pitch: -12 }),
      bus({ id: 'sfx', inputs: ['riser', 'whoosh', 'impact', 'swoosh', 'chime', 'thud'] }),
      gain({ id: 'send', inputs: ['sfx'], gain: -9 }),
      reverb({ id: 'room', inputs: ['send'], decay: 2.6, damping: 0.6, mix: 1 }),
      bus({ id: 'mixdown', inputs: ['bed', 'sfx', 'room'] }),
      fadeNode({ id: 'master', inputs: ['mixdown'], out: { start: 6.6, duration: 1.4, curve: 'equal-power' } }),
    ],
    output: 'master',
    master: { normalize: { platform: 'youtube' } },
  });
}

export const graph = scoreGraph();

/** The beats found in the bed alone (before the effects and the master stage). */
export const beatAnalysis = detectBeats(
  mix(graph, { duration: SECONDS, output: 'bed', master: false, measure: false }).audio,
);
export const anchors = beatAnchors(beatAnalysis);

const beat = (n: number, offset = 0) => at(`beat-${n}`, offset === 0 ? {} : { offset });

// ----------------------------------------------------------------------------
// The grade: a LUT written in code. Quieter colors, cool shadows, warm
// highlights, an S-curve, and blacks lifted a little so the picture feels
// printed on film.
// ----------------------------------------------------------------------------
const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);
const smooth = (x: number): number => x * x * (3 - 2 * x);

export function noirGradeCube(): string {
  return writeCube('noir grade', 9, (r, g, b) => {
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const shadow = (1 - l) * (1 - l);
    const light = l * l;
    const channel = (x: number, shadowTint: number, lightTint: number): number => {
      const muted = clamp01(l + (x - l) * 0.74);
      const curved = muted + (smooth(muted) - muted) * 0.55;
      return clamp01(curved * 0.988 + 0.012 + shadowTint * shadow + lightTint * light);
    };
    return [channel(r, -0.004, 0.02), channel(g, 0.002, 0.006), channel(b, 0.014, -0.02)];
  });
}

// ----------------------------------------------------------------------------
// The picture
// ----------------------------------------------------------------------------
const CX = W / 2;
const MARK_Y = 430;
const RADIUS = 130;
const HALF_LINE = 280;
const GAP = 4; // half the gap between the two halves of the disc

/** The crimson line, drawn from the center, brightening on every pulse and retracting into the disc. */
function line(): NodeSpec[] {
  const pulse: KeyframeInput<number>[] = [[0, 0.5]];
  for (let k = 0; k <= 4; k++) {
    pulse.push([beat(k), 1, 'hold'], [beat(k, 0.35), 0.55, ENTER]);
  }
  const half = (id: string, to: number): NodeSpec =>
    path({
      id,
      d: `M ${CX} ${MARK_Y} V ${to}`,
      fill: null,
      stroke: C.crimson,
      strokeWidth: 3,
      strokeCap: 'butt',
      dash: [],
      opacity: keyframes(pulse),
      trimEnd: keyframes([
        [0, 0],
        [beat(0), 0],
        [beat(3), 1, MOVE],
        [beat(4), 1],
        [beat(5), 0, MOVE],
      ]),
    });
  return [half('line-up', MARK_Y - HALF_LINE), half('line-down', MARK_Y + HALF_LINE)];
}

/** The mark: two half discs that open from the line, one ink, one crimson. */
function mark(): NodeSpec {
  const open = keyframes([
    [0, 0],
    [beat(4), 0],
    [beat(5), 1, MOVE],
  ]);
  return group({
    id: 'mark',
    x: CX,
    y: MARK_Y,
    scale: keyframes([
      [0, 1],
      [beat(5), 1.045, 'hold'],
      [beat(5, 0.5), 1, ENTER],
    ]),
    children: [
      path({
        id: 'half-ink',
        x: -GAP,
        d: `M 0 ${-RADIUS} A ${RADIUS} ${RADIUS} 0 0 0 0 ${RADIUS} Z`,
        fill: C.ink,
        scaleX: open,
      }),
      path({
        id: 'half-crimson',
        x: GAP,
        d: `M 0 ${-RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 0 ${RADIUS} Z`,
        fill: C.crimson,
        scaleX: open,
      }),
    ],
  });
}

function name(): NodeSpec {
  return text({
    id: 'name',
    text: 'NEURAWAVES',
    style: 'display',
    fill: C.ink,
    x: CX,
    y: 712,
    kinetic: { by: 'grapheme', from: { opacity: 0, y: 16 }, stagger: 0.4, easing: ENTER },
    progress: tween(0, 1, { start: beat(5, 0.05), duration: DUR.slow * 0.9, easing: 'linear' }),
    letterSpacing: tween(60, 22, { start: beat(5), duration: DUR.slow * 1.6, easing: MOVE }),
  });
}

/** The tagline arrives on the chime, between two gold rules that draw outward. */
function tagline(): NodeSpec[] {
  const y = 806;
  const rule = (id: string, from: number, to: number): NodeSpec =>
    path({
      id,
      d: `M ${from} ${y} H ${to}`,
      fill: null,
      stroke: C.gold,
      strokeWidth: 1.5,
      dash: [],
      trimEnd: tween(0, 1, { start: beat(7), duration: DUR.base, easing: ENTER }),
    });
  return [
    text({
      id: 'tagline',
      text: 'PRESENTS',
      style: 'label',
      size: 24,
      letterSpacing: 16,
      fill: C.gold,
      x: CX + 8,
      y,
      opacity: tween(0, 1, { start: beat(7), duration: DUR.base, easing: ENTER }),
    }),
    rule('rule-left', CX - 140, CX - 260),
    rule('rule-right', CX + 156, CX + 276),
  ];
}

/** A white flash on the impact, and the fade to black on the last thud. */
function flash(): NodeSpec {
  return rect({
    id: 'flash',
    x: CX,
    y: H / 2,
    width: W,
    height: H,
    fill: C.ink,
    opacity: keyframes([
      [0, 0],
      [beat(5), 0.3, 'hold'],
      [beat(5, 0.45), 0, ENTER],
    ]),
  });
}

function blackout(): NodeSpec {
  return rect({
    id: 'blackout',
    x: CX,
    y: H / 2,
    width: W,
    height: H,
    fill: C.bg,
    opacity: tween(0, 1, { start: beat(12), duration: DUR.slow * 0.65, easing: EXIT }),
  });
}

/** A faint ring that settles around the mark on the impact. */
function ring(): NodeSpec {
  return ellipse({
    id: 'ring',
    x: CX,
    y: MARK_Y,
    width: RADIUS * 2 + 44,
    height: RADIUS * 2 + 44,
    fill: null,
    stroke: C.ink,
    strokeWidth: 1.5,
    dash: [],
    opacity: keyframes([
      [0, 0],
      [beat(5), 0, 'hold'],
      [beat(5, 0.2), 0.7, ENTER],
      [beat(6), 0.25, MOVE],
    ]),
    scale: tween(0.82, 1, { start: beat(5), duration: DUR.slow, easing: ENTER }),
  });
}

export default composition({
  id: 'gallery-sound-logo',
  width: W,
  height: H,
  fps: FPS,
  duration: SECONDS,
  seed: 37,
  theme: { id: 'noir' },
  anchors,
  assets: { grade: lutAsset(noirGradeCube()) },
  audio: graph,
  children: [
    rect({ id: 'ground', x: CX, y: H / 2, width: W, height: H, fill: C.bg }),
    group({
      id: 'stage',
      originX: CX,
      originY: H / 2,
      scale: tween(1, 1.035, { start: 0, duration: SECONDS, easing: 'sine-in-out' }),
      children: [...line(), ring(), mark(), name(), ...tagline(), flash(), blackout()],
    }),
    adjust('lut', { id: 'grade', lut: 'grade', intensity: 1 }),
    adjust('vignette', { id: 'vignette', amount: 0.55, radius: 0.5, softness: 0.6 }),
    adjust('grain', {
      id: 'grain',
      amount: (T['texture.grain'] as number) * 0.2,
      size: 1.5,
      phase: { kind: 'expr', lang: 'omni', src: 'frame' },
    }),
  ],
});
