/**
 * The three-minute demo film. One Omni composition cut from other Omni compositions:
 *
 * - the showreel (examples/showreel), nested once, with a time-remap curve that plays the parts of it this film uses
 *   in this film's order, with a cut inside the viewer excerpt that removes 3.3 s of the agent re-planning (labelled
 *   on screen; the episode has the gap in full);
 * - four scenes of the earlier demo (examples/demo), which are drawn over footage captured from the real studio,
 *   the agent's terminal loop and two real hosted lessons, each with its own narration;
 * - one more excerpt of the live episode (examples/live-agent), where the agent draws a chain of arrows and pushes
 *   the camera in.
 *
 * Every frame is drawn by Omni; nothing is a video file. The sound is the narration of each part, the live episode's
 * own voice and viewer, a synthesized bed ducked under them, and a sound on every cut.
 *
 *   FILM_VOICE_MODULE=module:<provider> node examples/film/narrate.ts   (once)
 *   omni render examples/film/film.ts -o out/film/omni-demo.mp4 --workers 2
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { audioGraph, bus, clip, duck, fade as fadeNode, gain, reverb, sfx, synth } from '@omni/audio';
import {
  type AssetRef,
  type Composition,
  composition,
  group,
  type Keyframe,
  keyframes,
  type NodeSpec,
  nest,
  path,
  rect,
} from '@omni/core';
import '@omni/layout';
import '@omni/math';
import { captions, type NarrationData, narrationAnchors } from '@omni/speech';
import { text } from '@omni/text';
import { getTheme, soundPalette } from '@omni/themes';
import { BASS, HAT, notes, PAD, PLUCK } from '../demo/music.ts';
import s1Scene from '../demo/scenes/s1-problem.ts';
import s3Scene from '../demo/scenes/s3-loop.ts';
import s4aScene from '../demo/scenes/s4a-studio.ts';
import s4bScene from '../demo/scenes/s4b-themes.ts';
import s5bScene from '../demo/scenes/s5b-lesson-en-visuals.ts';
import s6aScene from '../demo/scenes/s6a-lesson-ar.ts';
import episodeScene, { FACTS } from '../live-agent/film.ts';
import showreelScene, { SHOWREEL } from '../showreel/showreel.ts';

const W = 1920;
const H = 1080;
const FPS = 30;
const C = { cyan: '#22d3ee', pink: '#f472b6', amber: '#fbbf24', ink: '#f1f5f9', muted: '#8794ad', line: '#1d2840' };
const SANS = ['Inter'];
const MONO = ['JetBrains Mono'];
const at = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));

/** A nested copy without sound, with relative asset paths made absolute against the folder they were written for. */
function prepare(c: Composition, baseUrl: URL, drop: readonly string[] = []): Composition {
  const assets: Record<string, AssetRef> = {};
  for (const [id, a] of Object.entries(c.assets)) {
    if (a.kind === 'audio') continue;
    assets[id] = /^(\/|[a-z]+:)/i.test(a.src) ? a : { ...a, src: fileURLToPath(new URL(a.src, baseUrl)) };
  }
  const nodes = { ...c.nodes };
  for (const id of drop) {
    const node = nodes[id];
    if (node === undefined) continue;
    delete nodes[id];
    const parent = node.parent === undefined ? undefined : nodes[node.parent];
    if (parent !== undefined && node.parent !== undefined) {
      nodes[node.parent] = { ...parent, children: parent.children.filter((x) => x !== id) };
    }
  }
  const { audio: _audio, ...rest } = c as Composition & { audio?: unknown };
  return { ...rest, nodes, assets } as Composition;
}
const DEMO = new URL('../demo/scenes/', import.meta.url);
const s1 = prepare(s1Scene, DEMO);
const s3 = prepare(s3Scene, DEMO);
const s4a = prepare(s4aScene, DEMO);
const s4b = prepare(s4bScene, DEMO);
const s5b = prepare(s5bScene, DEMO, ['captions']);
const s6a = prepare(s6aScene, DEMO, ['captions']);
const episode = prepare(episodeScene, new URL('../live-agent/', import.meta.url));
const showreel = prepare(showreelScene, new URL('../showreel/', import.meta.url));

// ---- the cut --------------------------------------------------------------------------------------------------
const R = SHOWREEL.starts as Record<string, number>;
const unit = (id: string) => SHOWREEL.units.find((u) => u.id === id) as (typeof SHOWREEL.units)[number];
const reelEnd = (id: string) => (R[id] as number) + unit(id).dur;
/** The second excerpt, already cut inside the showreel (its re-planning gap, labelled there). */
const EXB = SHOWREEL.excerpts.b;
const viewerStart = FACTS.viewerStart ?? 70;
const answer = FACTS.answerWord ?? viewerStart + 10;
/** Seconds into the excerpt where its cut is, and the showreel time of the end this film uses (answer + 5 s). */
const exbCutAt = EXB.cut === null ? EXB.to - EXB.from : EXB.cut.from - EXB.from;
const exbEnd = reelEnd('exB') - (EXB.to - (answer + 5));
/** Where the cut lands in the film, and what it removed, for the captions. */
const GAP = { cutAt: exbCutAt, cut: EXB.cut };
/**
 * The third excerpt: 8 s ending just after the take's camera push-in, else the section after the first excerpt,
 * and never overlapping the other two excerpts.
 */
const EXC = (() => {
  const a = SHOWREEL.excerpts.a;
  const b = SHOWREEL.excerpts.b;
  const fits = (from: number) =>
    from >= a.to + 0.5 && (from + 8 <= b.from - 0.5 || from >= b.to + 0.5) && from + 8 <= FACTS.sessionEnd;
  const pushed = FACTS.cameraIn === null ? null : FACTS.cameraIn - 6.5;
  const section = (FACTS.sections as number[]).find((t) => fits(t + 0.3));
  const from = pushed !== null && fits(pushed) ? pushed : section !== undefined ? section + 0.3 : a.to + 0.5;
  return { from, to: from + 8 };
})();

type Seg =
  | { id: string; kind: 'reel'; parts: [number, number][]; voice?: { file: string; at: number } }
  | { id: string; kind: 'scene'; scene: Composition; len: number; voice: { file: string; at: number } }
  | { id: string; kind: 'episode'; from: number; len: number }
  | { id: string; kind: 'hosted'; len: number; voice: { file: string; at: number } };

const reelVoice = (u: string) => ({
  file: at(`../../out/showreel/narration/${unit(u).narration}.wav`),
  at: unit(u).voiceAt ?? 0.35,
});
const demoVoice = (id: string) => ({ file: at(`../../out/demo/narration/${id}.wav`), at: 0.35 });

const SEGS: Seg[] = [
  { id: 'open', kind: 'reel', parts: [[0, R.offline as number]], voice: reelVoice('cold') },
  { id: 'problem', kind: 'scene', scene: s1, len: 11.3, voice: demoVoice('s1-problem') },
  { id: 'offline', kind: 'reel', parts: [[R.offline as number, reelEnd('offline')]], voice: reelVoice('offline') },
  { id: 'montage', kind: 'reel', parts: [[R.montage as number, (R.montage as number) + 5.2]] },
  { id: 'loop', kind: 'scene', scene: s3, len: 20.3, voice: demoVoice('s3-loop') },
  { id: 'studio', kind: 'scene', scene: s4a, len: 10.8, voice: demoVoice('s4a-studio') },
  { id: 'themes', kind: 'scene', scene: s4b, len: 6.8, voice: demoVoice('s4b-themes') },
  { id: 'live', kind: 'reel', parts: [[R.live as number, reelEnd('live')]], voice: reelVoice('live') },
  { id: 'exA', kind: 'reel', parts: [[R.exA as number, reelEnd('exA')]] },
  { id: 'exC', kind: 'episode', from: EXC.from, len: EXC.to - EXC.from },
  {
    id: 'exB',
    kind: 'reel',
    parts: [[R.exB as number, exbEnd]],
    voice: reelVoice('exB'),
  },
  { id: 'after', kind: 'reel', parts: [[R.after as number, reelEnd('after')]], voice: reelVoice('after') },
  { id: 'hosted', kind: 'hosted', len: 7.6, voice: { file: at('../../out/film/narration/f-hosted.wav'), at: 0.35 } },
  { id: 'rate', kind: 'reel', parts: [[R.rate as number, reelEnd('rate')]], voice: reelVoice('rate') },
  { id: 'byok', kind: 'reel', parts: [[R.byok as number, reelEnd('byok')]], voice: reelVoice('byok') },
  { id: 'close', kind: 'reel', parts: [[R.close as number, reelEnd('close')]], voice: reelVoice('close') },
];

const lenOf = (s: Seg) =>
  s.kind === 'reel' ? s.parts.reduce((n, [a, b]) => n + (b - a), 0) : s.kind === 'episode' ? s.len : s.len;
const START: Record<string, number> = {};
let clock = 0;
for (const s of SEGS) {
  START[s.id] = clock;
  clock += Math.round(lenOf(s) * FPS) / FPS;
}
const TOTAL = clock;
const S = (id: string) => START[id] as number;

// ---- the showreel, nested once, played through a remap curve --------------------------------------------------
const remap: Keyframe[] = [];
const visible: [number, number, string][] = [[0, 1, 'hold']];
const HIDDEN_AT = 0;
for (const s of SEGS) {
  const t0 = S(s.id);
  if (s.kind !== 'reel') {
    remap.push({ at: t0 + 1e-4, value: HIDDEN_AT, easing: 'hold' });
    visible.push([t0 + 1e-4, 0, 'hold']);
    continue;
  }
  visible.push([t0 + 1e-4, 1, 'hold']);
  let t = t0;
  for (const [a, b] of s.parts) {
    remap.push(
      { at: t === 0 ? 0 : t + 1e-4, value: a, easing: 'hold' },
      { at: t + (b - a), value: b, easing: 'linear' },
    );
    t += b - a;
  }
}
const reelNest = group({
  id: 'reel-layer',
  opacity: keyframes(visible as never),
  children: [nest(showreel, { id: 'reel', time: [{ op: 'remap', frames: remap }], window: [0, SHOWREEL.total] })],
});

// ---- the other parts ------------------------------------------------------------------------------------------
const sceneNests: NodeSpec[] = SEGS.filter((s) => s.kind === 'scene').map((s) =>
  nest((s as Extract<Seg, { kind: 'scene' }>).scene, { id: `p-${s.id}`, start: S(s.id), window: [0, lenOf(s)] }),
);
const exC = nest(episode, { id: 'p-exC', start: S('exC') - EXC.from, window: [EXC.from, EXC.to] });

/** Film time of the cut inside the viewer excerpt (the showreel draws its label). */
const cutAt = S('exB') + exbCutAt;

/** Hosted lessons, English and Arabic side by side, from the earlier demo's real calls. */
const hostedN: NarrationData = JSON.parse(readFileSync(at('./data/narration/f-hosted.json'), 'utf8'));
const hosted = (() => {
  const a = S('hosted');
  const len = 7.6;
  const fade = keyframes([
    [a - 0.001, 0],
    [a + 0.25, 1, 'cubic-out'],
    [a + len - 0.25, 1],
    [a + len, 0, 'cubic-in'],
  ] as never);
  const grid: string[] = [];
  for (let x = 160; x < W; x += 160) grid.push(`M ${x} 0 L ${x} ${H}`);
  for (let y = 180; y < H; y += 180) grid.push(`M 0 ${y} L ${W} ${y}`);
  /** The footage window of a demo scene (1280x800 around canvas point 704, 452), cropped and scaled into a panel. */
  const panel = (id: string, inner: Composition, cx: number, from: number, label: string, color: string) => {
    const width = 860;
    const scale = width / 1280;
    const h = 800 * scale;
    const cy = 590;
    return group({
      id,
      children: [
        rect({ id: `${id}-glow`, x: cx, y: cy, width: width + 24, height: h + 24, radius: 26, fill: `${color}14` }),
        group({
          id: `${id}-crop`,
          clip: { shape: 'rect', x: cx - width / 2, y: cy - h / 2, width, height: h, radius: 14 },
          children: [
            nest(inner, {
              id: `${id}-in`,
              start: a - from,
              window: [from, from + len],
              x: cx - 960 + 256 * scale,
              y: cy - 540 + 88 * scale,
              scale,
              clip: false,
            }),
          ],
        }),
        rect({
          id: `${id}-edge`,
          x: cx,
          y: cy,
          width: width + 2,
          height: h + 2,
          radius: 16,
          fill: null,
          stroke: color,
          strokeWidth: 2,
        }),
        text({
          id: `${id}-l`,
          x: cx - width / 2,
          y: cy - h / 2 - 30,
          text: label,
          size: 24,
          font: MONO,
          letterSpacing: 4,
          fill: color,
          align: 'left',
          anchorX: 0,
        } as never),
      ],
    });
  };
  return group({
    id: 'p-hosted',
    opacity: fade,
    children: [
      rect({
        id: 'h-bg',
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
      path({ id: 'h-grid', d: grid.join(' '), stroke: C.line, strokeWidth: 1, opacity: 0.5 }),
      text({
        id: 'h-k',
        x: 140,
        y: 150,
        text: 'HOSTED VOICE AGENTS',
        size: 26,
        font: MONO,
        letterSpacing: 5,
        fill: C.cyan,
        align: 'left',
        anchorX: 0,
      } as never),
      text({
        id: 'h-h',
        x: 140,
        y: 220,
        text: 'Real calls, two languages, one board.',
        size: 64,
        weight: 700,
        font: SANS,
        fill: C.ink,
        letterSpacing: -1,
        align: 'left',
        anchorX: 0,
      } as never),
      panel('h-en', s5b, 500, 0, 'ENGLISH', C.cyan),
      panel('h-ar', s6a, 1420, 1.0, 'ARABIC · RIGHT TO LEFT', C.pink),
      captions({
        id: 'h-cap',
        narration: hostedN,
        prefix: 'hosted-',
        x: W / 2,
        y: 1000,
        size: 36,
        maxChars: 60,
        font: SANS,
        fill: '#e2e8f0',
        highlight: C.cyan,
        background: '#04060bcc',
        padding: [20, 9],
        radius: 14,
      } as never),
    ],
  });
})();

// ---- sound ----------------------------------------------------------------------------------------------------
const assets: Record<string, AssetRef> = {
  ep: { kind: 'audio', src: `${FACTS.take}/voice.wav` },
  viewer: { kind: 'audio', src: `${FACTS.take}/viewer.wav` },
};
const voiceClips = SEGS.flatMap((s) => {
  const v = (s as { voice?: { file: string; at: number } }).voice;
  if (v === undefined) return [];
  assets[`vo-${s.id}`] = { kind: 'audio', src: v.file };
  return [clip({ id: `vo-${s.id}`, asset: `vo-${s.id}`, start: S(s.id) + v.at })];
});
const epA = SHOWREEL.excerpts.a;
const epClips = [
  clip({ id: 'ep-a', asset: 'ep', start: S('exA'), offset: epA.from, duration: epA.to - epA.from }),
  clip({
    id: 'ep-c',
    asset: 'ep',
    start: S('exC'),
    offset: EXC.from,
    duration: EXC.to - EXC.from,
    fadeIn: 0.15,
    fadeOut: 0.2,
  }),
  // The second excerpt: its first 2.3 s sit under the narrator's line, then the viewer, then the cut to the answer.
  clip({ id: 'ep-b1', asset: 'ep', start: S('exB'), offset: EXB.from, duration: 2.3, fadeOut: 0.3 }),
  clip({
    id: 'ep-b2',
    asset: 'ep',
    start: S('exB') + 2.3,
    offset: EXB.from + 2.3,
    duration: exbCutAt - 2.3,
    fadeIn: 0.25,
    fadeOut: 0.08,
  }),
  ...(EXB.cut === null
    ? []
    : [
        clip({
          id: 'ep-b3',
          asset: 'ep',
          start: S('exB') + exbCutAt,
          offset: EXB.cut.to,
          duration: answer + 5 - EXB.cut.to,
          fadeIn: 0.08,
        }),
      ]),
  clip({ id: 'ep-viewer', asset: 'viewer', start: S('exB') + (viewerStart - EXB.from) }),
];
const palette = soundPalette(getTheme('noir'));
const score = notes(TOTAL, { arpeggioFrom: 7.2, hatFrom: S('montage') });
const cuts = SEGS.slice(1).map((s) => sfx('transition', S(s.id) - 0.04, { id: `cut-${s.id}`, palette, gain: -15 }));
const accents = [
  sfx('hit', (R.title as number) - 0.04, { id: 'title-hit', palette, gain: -8 }),
  sfx('swipe', cutAt - 0.03, { id: 'gap-swipe', palette, gain: -13 }),
  sfx('success', S('close') + 0.4, { id: 'close-chime', palette, gain: -9 }),
];
const audio = audioGraph({
  nodes: [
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
    synth({ id: 'hat', recipe: HAT, notes: score.hat, pan: -0.2, seed: 41 }),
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
    ...accents,
    bus({ id: 'effects', inputs: [...cuts, ...accents].map((c) => c.id) }),
    gain({ id: 'send', inputs: ['effects'], gain: -10 }),
    reverb({ id: 'room', inputs: ['send'], decay: 1.8, damping: 0.6, mix: 1 }),
    bus({ id: 'mixdown', inputs: ['voices', 'bed-ducked', 'effects', 'room'] }),
    fadeNode({ id: 'master', inputs: ['mixdown'], out: { start: TOTAL - 2.2, duration: 2.2, curve: 'equal-power' } }),
  ] as never,
  output: 'master',
  master: { normalize: { target: -14 }, limiter: { ceiling: -1.4 } },
});

/** Where every narrated line sits in the film, for the captions file. */
export const FILM = {
  total: TOTAL,
  starts: START,
  gap: GAP,
  excerptC: EXC,
  lines: SEGS.flatMap((s) => {
    const v = (s as { voice?: { file: string; at: number } }).voice;
    if (v === undefined) return [];
    const json = v.file
      .replace(/\.wav$/, '.json')
      .replace('/out/showreel/narration/', '/examples/showreel/data/narration/')
      .replace('/out/demo/narration/', '/examples/demo/data/narration/')
      .replace('/out/film/narration/', '/examples/film/data/narration/');
    return [{ id: s.id, start: S(s.id) + v.at, json }];
  }),
};

export default composition({
  id: 'omni-demo-film',
  width: W,
  height: H,
  fps: FPS,
  duration: TOTAL,
  seed: 41,
  anchors: narrationAnchors(hostedN, { start: S('hosted') + 0.35, prefix: 'hosted-' }),
  assets,
  audio,
  children: [
    rect({ id: 'ground', x: W / 2, y: H / 2, width: W, height: H, fill: '#04060b' }),
    reelNest,
    ...sceneNests,
    exC,
    hosted,
  ],
});
