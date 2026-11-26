/**
 * The finished episode: the recorded live session, replayed frame-exact from
 * its mutation log, with what a YouTube video needs on top. A title card
 * over the seconds the agent took to start, a LIVE strip with the model and
 * numbers read from the session log (how far the agent ran ahead of its
 * voice, how late cues fired), the viewer's question as it was transcribed,
 * captions with the spoken word marked, a progress line, a music bed ducked
 * under the voices, a soft sound on each new section, and an end card.
 * Nothing the agent drew is changed; every number comes from events.jsonl.
 *
 *   OMNI_LIVE_TAKE=<dir written by run.ts> omni render examples/live-agent/film.ts -o episode.mp4
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audioGraph, bus, clip, duck, fade as fadeNode, gain, reverb, sfx, synth } from '@omni/audio';
import {
  type Composition,
  composition,
  ellipse,
  group,
  keyframes,
  type NodeSpec,
  parse,
  rect,
  validateComposition,
} from '@omni/core';
import '@omni/math';
import { captions, type NarrationData, narrationAnchors } from '@omni/speech';
import { text } from '@omni/text';
import { getTheme, soundPalette } from '@omni/themes';
import { BASS, notes, PAD, PLUCK } from '../demo/music.ts';

/** The recorded take: OMNI_LIVE_TAKE, else the committed one (take 11, 2026-11-18). */
const TAKE = process.env.OMNI_LIVE_TAKE ?? fileURLToPath(new URL('./take', import.meta.url));
const read = (name: string) => readFileSync(join(TAKE, name), 'utf8');

type Event = { t: number; kind: string } & Record<string, unknown>;
const events: Event[] = read('events.jsonl')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l) as Event);
const summary = JSON.parse(read('summary.json')) as { model: string; duration: number; viewerStart: number | null };
const words = JSON.parse(read('words.json')) as { text: string; start: number; end: number; turn?: number }[];
const session = parse(read('session.ir.json'));

const W = 1920;
const H = 1080;
const FPS = 30;
const END_CARD = 6;
const C = {
  cyan: '#22d3ee',
  pink: '#f472b6',
  amber: '#fbbf24',
  ink: '#f1f5f9',
  muted: '#7c8aa5',
  red: '#ef4444',
  panel: '#0b1222',
};
const SANS = ['Inter'];
const MONO = ['JetBrains Mono'];

// ---- what the log says ----------------------------------------------------------------------------------------
const first = (kind: string) => events.find((e) => e.kind === kind)?.t ?? null;
const firstWord = first('first-word') ?? 3;
const firstSpeak = first('speak') ?? firstWord;
const lastWord = words.reduce((a, w) => Math.max(a, w.end), 0);
const sessionEnd = Math.max(summary.duration, lastWord + 1);
const total = sessionEnd + END_CARD;
const viewerStart = summary.viewerStart;
const viewerEnd = first('viewer-end');
const asr = events.find((e) => e.kind === 'asr') as
  | (Event & { text: string; seconds: number; mode?: string })
  | undefined;
/** When the question ended: logged since streaming came in; older takes logged 0.35 s of silence after it. */
const spokenUntil = events.find((e) => e.kind === 'viewer-end')?.spokenUntil;
const questionEnd = typeof spokenUntil === 'number' ? spokenUntil : viewerEnd === null ? null : viewerEnd - 0.35;
const streamed = asr?.mode === 'stream';
/** The realtime model's live drafts while the viewer speaks. */
const drafts = events.filter((e) => e.kind === 'asr-draft') as (Event & { text: string })[];
const delivered = first('viewer-delivered');
const answerWord =
  viewerStart === null ? null : (words.find((w) => w.start > (delivered ?? viewerStart))?.start ?? null);
const fired = events.filter((e) => e.kind === 'cue' && e.status === 'fired');
const errs = fired.map((e) => Math.abs(Number(e.errorMs))).sort((a, b) => a - b);
const p95 = errs.length === 0 ? 0 : (errs[Math.min(errs.length - 1, Math.floor(errs.length * 0.95))] as number);
const leads = events.filter(
  (e) => e.kind === 'speak-return' && typeof e.ahead === 'number' && (e.ahead as number) < 20,
);
const clears = fired.filter((e) => e.verb === 'clear').map((e) => e.t);
/**
 * The take's sentences in session seconds: a run of words that ends at a word with . ? or !, or at the end of a
 * turn (an interrupted sentence ends there, unfinished). Films cut the episode at these boundaries.
 */
const sentences = (() => {
  const out: { start: number; end: number; complete: boolean }[] = [];
  let cur: { start: number; end: number; turn: number } | null = null;
  for (const w of words) {
    if (cur !== null && w.turn !== cur.turn) {
      out.push({ start: cur.start, end: cur.end, complete: false });
      cur = null;
    }
    cur ??= { start: w.start, end: w.end, turn: w.turn ?? 0 };
    cur.end = w.end;
    if (/[.?!]$/.test(w.text)) {
      out.push({ start: cur.start, end: cur.end, complete: true });
      cur = null;
    }
  }
  if (cur !== null) out.push({ start: cur.start, end: cur.end, complete: false });
  return out;
})();
const speaks = events.filter((e) => e.kind === 'speak');
const model = summary.model
  .replace('claude-haiku-5.5', 'Claude Haiku 5.5')
  .replace('claude-sonnet-5.5', 'Claude Sonnet 5.5');

// ---- overlay ------------------------------------------------------------------------------------------------------
const fadeWindow = (from: number, to: number, ramp = 0.35) =>
  keyframes([
    [Math.max(0, from - 0.001), 0],
    [from + ramp, 1, 'cubic-out'],
    [Math.max(from + ramp, to - ramp), 1],
    [to, 0, 'cubic-in'],
  ] as never);

/** Held at `level` from a to b, with short fades. */
const kf = (a: number, b: number, level: number) =>
  keyframes([
    [Math.max(0, a - 0.001), 0],
    [a + 0.3, level, 'cubic-out'],
    [Math.max(a + 0.3, b - 0.3), level],
    [b, 0, 'cubic-in'],
  ] as never);

const label = (id: string, x: number, y: number, s: string, o: Partial<Record<string, unknown>> = {}): NodeSpec =>
  text({ id, x, y, text: s, size: 26, font: MONO, fill: C.muted, align: 'left', anchorX: 0, ...o } as never);

/** The title card, over the seconds before the first word (the agent was writing its first lines then). */
const titleOut = Math.max(1.6, firstWord - 0.15);
const titleCard = group({
  id: 'ov-title',
  opacity: keyframes([
    [0, 1],
    [titleOut - 0.4, 1],
    [titleOut, 0, 'cubic-in'],
  ] as never),
  children: [
    rect({ id: 'ov-title-bg', x: W / 2, y: H / 2, width: W, height: H, fill: '#04060bee' }),
    text({
      id: 'ov-title-kicker',
      x: W / 2,
      y: 380,
      text: 'LIVE EPISODE  ·  MADE IN REAL TIME',
      size: 30,
      font: MONO,
      letterSpacing: 6,
      fill: C.cyan,
    } as never),
    text({
      id: 'ov-title-main',
      x: W / 2,
      y: 500,
      text: 'How noise-cancelling headphones erase sound',
      size: 84,
      weight: 680,
      font: SANS,
      fill: C.ink,
      kinetic: { by: 'word', from: { opacity: 0, y: 40 }, stagger: 0.45, easing: 'cubic-out' },
      progress: keyframes([
        [0.1, 0],
        [1.3, 1, 'cubic-out'],
      ] as never),
    } as never),
    text({
      id: 'ov-title-credit',
      x: W / 2,
      y: 620,
      text: `${model} over ACP  ·  Neurawaves voice  ·  Omni engine`,
      size: 30,
      font: SANS,
      fill: C.muted,
    } as never),
    text({
      id: 'ov-title-wait',
      x: W / 2,
      y: 760,
      text: keyframes(
        Array.from({ length: Math.max(2, Math.ceil(firstSpeak * 10)) }, (_, i) => [
          i / 10,
          `agent writing its first lines  ${(i / 10).toFixed(1)} s`,
        ]) as never,
      ),
      size: 26,
      font: MONO,
      fill: C.amber,
    } as never),
  ],
});

/** Top strip: LIVE pill and title on the left, the live numbers on the right. */
const leadFrames: [number, string][] = [[0, 'agent lead  --']];
for (const e of leads) leadFrames.push([e.t, `agent lead  +${(e.ahead as number).toFixed(1)} s`]);
const sectionFrames: [number, string][] = [[0, 'section 1']];
clears.forEach((t, i) => {
  sectionFrames.push([t, `section ${i + 2}`]);
});
const strip = group({
  id: 'ov-strip',
  opacity: fadeWindow(titleOut, sessionEnd, 0.5),
  children: [
    // A dark band, so a camera push-in on the stage passes under the strip instead of through it.
    rect({
      id: 'ov-band',
      x: W / 2,
      y: 75,
      width: W,
      height: 150,
      fill: {
        type: 'linear',
        from: [0, -75],
        to: [0, 75],
        stops: [
          { offset: 0, color: '#04060bff' },
          { offset: 0.62, color: '#04060be6' },
          { offset: 1, color: '#04060b00' },
        ],
      },
    }),
    rect({
      id: 'ov-pill',
      x: 150,
      y: 72,
      width: 132,
      height: 44,
      radius: 22,
      fill: '#ef444422',
      stroke: C.red,
      strokeWidth: 2,
    }),
    ellipse({
      id: 'ov-dot',
      x: 112,
      y: 72,
      width: 14,
      height: 14,
      fill: C.red,
      opacity: keyframes(
        Array.from({ length: Math.ceil(total) }, (_, i) => [i, i % 2 === 0 ? 1 : 0.35, 'sine-in-out']) as never,
      ),
    }),
    label('ov-live', 130, 72, 'LIVE', { fill: C.ink, size: 24, anchorY: 0.5, letterSpacing: 3 }),
    label('ov-ep', 246, 72, 'How noise-cancelling headphones erase sound', {
      fill: C.ink,
      font: SANS,
      size: 26,
      anchorY: 0.5,
    }),
    label('ov-model', W - 80, 56, `${model} · ACP`, { anchorX: 1, anchorY: 0.5, fill: C.ink }),
    label('ov-lead', W - 80, 92, keyframes(leadFrames as never) as never, { anchorX: 1, anchorY: 0.5, fill: C.cyan }),
    label('ov-cue', W - 420, 92, `cues on word  p95 ${p95} ms`, { anchorX: 1, anchorY: 0.5 }),
  ],
});

/** The viewer's question, as transcribed, and the wait for the answer. */
const viewer: NodeSpec[] = [];
if (viewerStart !== null && asr !== undefined) {
  const heardAt = (viewerEnd ?? viewerStart + 3) + asr.seconds;
  const until = (answerWord ?? viewerStart + 8) + 1.4;
  const think = answerWord === null || questionEnd === null ? null : answerWord - questionEnd;
  const left = W / 2 - 500;
  viewer.push(
    // The stage dims while the viewer speaks and the agent re-plans, and the question sits in the middle.
    rect({
      id: 'ov-v-veil',
      x: W / 2,
      y: H / 2,
      width: W,
      height: H,
      fill: '#04060b',
      opacity: kf(viewerStart, until, 0.62),
    }),
    group({
      id: 'ov-viewer',
      opacity: fadeWindow(viewerStart, until, 0.3),
      scale: keyframes([
        [viewerStart, 0.94],
        [viewerStart + 0.45, 1, 'back-out'],
      ] as never),
      originX: W / 2,
      originY: 540,
      children: [
        rect({
          id: 'ov-v-card',
          x: W / 2,
          y: 540,
          width: 1080,
          height: 250,
          radius: 30,
          fill: '#0b1222f2',
          stroke: C.pink,
          strokeWidth: 2,
        }),
        label('ov-v-who', left, 450, 'VIEWER  ·  synthetic voice, interrupting', { fill: C.pink, size: 24 }),
        label(
          'ov-v-said',
          left,
          535,
          keyframes([
            [0, 'listening…'],
            ...drafts.filter((d) => d.t < heardAt).map((d) => [d.t, d.text]),
            [heardAt, `“${asr.text}”`],
          ] as never) as never,
          { fill: C.ink, font: SANS, size: 44, weight: 560, width: 1000 },
        ),
        label(
          'ov-v-state',
          left,
          622,
          keyframes([
            [0, 'the agent was cut off mid-sentence'],
            ...(drafts.length > 0 ? [[drafts[0]?.t, 'live transcript, streaming as the viewer speaks']] : []),
            [
              heardAt,
              streamed
                ? `final ${asr.seconds.toFixed(2)} s after the question  ·  Haiku is re-planning…`
                : `transcribed in ${asr.seconds.toFixed(2)} s  ·  Haiku is re-planning…`,
            ],
            ...(answerWord === null || think === null
              ? []
              : [[answerWord, `answer started ${think.toFixed(1)} s after the question`]]),
          ] as never) as never,
          { fill: C.amber, size: 24 },
        ),
      ],
    }),
  );
}

/** Captions with the spoken word marked. */
const narration: NarrationData = {
  version: 1,
  script: '',
  lang: 'en',
  provider: 'live',
  model: null,
  voice: null,
  voices: {},
  speed: 1,
  timing: 'exact',
  sampleRate: 44_100,
  duration: lastWord,
  words: words.map((w) => ({ text: w.text, start: w.start, end: w.end, speaker: null, source: 'exact' }) as never),
  cues: [],
  marks: [],
  requests: [],
  alignment: { words: words.length, matched: words.length, ratio: 1 },
};
const captionNode = captions({
  id: 'ov-captions',
  narration,
  x: W / 2,
  y: 985,
  size: 38,
  maxChars: 58,
  font: SANS,
  fill: '#e2e8f0',
  highlight: C.cyan,
  background: '#04060bcc',
  padding: [22, 10],
  radius: 14,
} as never);

/** Progress line along the bottom edge. */
const progress = rect({
  id: 'ov-progress',
  x: keyframes([
    [0, 0],
    [sessionEnd, W / 2, 'linear'],
  ] as never),
  y: H - 3,
  width: keyframes([
    [0, 0],
    [sessionEnd, W, 'linear'],
  ] as never),
  height: 6,
  fill: C.cyan,
  opacity: fadeWindow(titleOut, sessionEnd, 0.5),
});

/** End card. */
const endCard = group({
  id: 'ov-end',
  opacity: fadeWindow(sessionEnd - 0.2, total + 1, 0.6),
  children: [
    rect({ id: 'ov-end-bg', x: W / 2, y: H / 2, width: W, height: H, fill: '#04060b' }),
    text({
      id: 'ov-end-1',
      x: W / 2,
      y: 400,
      text: 'Every visual was invented while it was spoken.',
      size: 58,
      weight: 640,
      font: SANS,
      fill: C.ink,
    } as never),
    text({
      id: 'ov-end-2',
      x: W / 2,
      y: 500,
      text: `${speaks.length} tool calls · ${fired.length} cues · ${Math.round(sessionEnd)} s · this video is the session's replay, frame-exact`,
      size: 30,
      font: MONO,
      fill: C.muted,
    } as never),
    text({
      id: 'ov-end-3',
      x: W / 2,
      y: 640,
      text: 'OMNI',
      size: 120,
      weight: 760,
      font: SANS,
      fill: C.cyan,
      letterSpacing: 18,
    } as never),
    text({
      id: 'ov-end-4',
      x: W / 2,
      y: 740,
      text: 'offline and live motion, one engine  ·  Apache-2.0',
      size: 30,
      font: SANS,
      fill: C.muted,
    } as never),
  ],
});

const overlay = composition({
  id: 'ov',
  width: W,
  height: H,
  fps: FPS,
  duration: total,
  anchors: narrationAnchors(narration),
  check: false,
  children: [captionNode, progress, strip, ...viewer, titleCard, endCard],
});

// ---- sound --------------------------------------------------------------------------------------------------------
const palette = soundPalette(getTheme('noir'));
const score = notes(total, { arpeggioFrom: Math.max(4, firstWord), hatFrom: total + 10 });
const cuts = clears.map((t, i) => sfx('transition', t - 0.05, { id: `cut-${i}`, palette, gain: -16 }));
const audio = audioGraph({
  nodes: [
    clip({ id: 'voice', asset: 'voice', start: 0 }),
    ...(viewerStart === null ? [] : [clip({ id: 'viewer', asset: 'viewer', start: viewerStart })]),
    bus({ id: 'voices', inputs: ['voice', ...(viewerStart === null ? [] : ['viewer'])] }),
    synth({ id: 'pad', recipe: PAD, notes: score.pad }),
    synth({ id: 'pluck', recipe: PLUCK, notes: score.pluck, pan: 0.15 }),
    synth({ id: 'bass', recipe: BASS, notes: score.bass }),
    gain({ id: 'pad-level', inputs: ['pad'], gain: -4 }),
    gain({ id: 'pluck-level', inputs: ['pluck'], gain: -9 }),
    gain({ id: 'bass-level', inputs: ['bass'], gain: -6 }),
    bus({ id: 'bed', inputs: ['pad-level', 'pluck-level', 'bass-level'], gain: -17 }),
    duck({
      id: 'bed-ducked',
      inputs: ['bed'],
      sidechain: 'voices',
      amount: 10,
      threshold: -45,
      attack: 0.08,
      release: 0.7,
      hold: 0.3,
    }),
    ...cuts,
    sfx('success', sessionEnd + 0.3, { id: 'close-chime', palette, gain: -10 }),
    bus({ id: 'effects', inputs: [...cuts.map((c) => c.id), 'close-chime'] }),
    gain({ id: 'send', inputs: ['effects'], gain: -10 }),
    reverb({ id: 'room', inputs: ['send'], decay: 1.6, damping: 0.6, mix: 1 }),
    bus({ id: 'mixdown', inputs: ['voices', 'bed-ducked', 'effects', 'room'] }),
    fadeNode({ id: 'master', inputs: ['mixdown'], out: { start: total - 2.5, duration: 2.5, curve: 'equal-power' } }),
  ],
  output: 'master',
  master: { normalize: { target: -14 }, limiter: { ceiling: -1.4 } },
});

// ---- merge: the session's nodes as they are, the overlay on top ------------------------------------------------
function merge(base: Composition, top: Composition): Composition {
  const nodes = { ...base.nodes };
  const root = nodes[base.root];
  if (root === undefined) throw new Error('The session has no root node.');
  const topRoot = top.nodes[top.root];
  for (const [id, node] of Object.entries(top.nodes)) {
    if (id === top.root) continue;
    if (id in nodes) throw new Error(`Overlay id "${id}" is taken by the session.`);
    nodes[id] = node.parent === top.root ? { ...node, parent: base.root } : node;
  }
  nodes[base.root] = { ...root, children: [...root.children, ...(topRoot?.children ?? [])] };
  return {
    ...base,
    id: 'live-episode-film',
    durationFrames: Math.ceil(total * FPS),
    nodes,
    anchors: { ...(base.anchors ?? {}), ...(top.anchors ?? {}) },
    assets: {
      ...base.assets,
      voice: { kind: 'audio', src: join(TAKE, 'voice.wav'), duration: summary.duration },
      ...(viewerStart === null ? {} : { viewer: { kind: 'audio', src: join(TAKE, 'viewer.wav') } }),
    },
    audio,
  } as Composition;
}

const film = merge(session, overlay);
const problems = validateComposition(film);
if (problems.length > 0)
  throw new Error(`The film is invalid: ${problems.map((p) => `${p.path ?? ''} ${p.message}`).join('; ')}`);

/** What the session log says, for the showreel's callouts. Seconds are session (and film) time. */
const cameraIn = fired.find((e) => e.verb === 'camera' && Number((e.args as string[] | undefined)?.[2] ?? 1) > 1.05);
export const FACTS = {
  take: TAKE,
  model,
  firstWord,
  firstSpeak,
  sessionEnd,
  viewerStart,
  viewerEnd,
  questionEnd,
  asrSeconds: asr?.seconds ?? null,
  asrStreamed: streamed,
  answerWord,
  answerThink: answerWord === null || questionEnd === null ? null : answerWord - questionEnd,
  cueP95Ms: p95,
  cues: fired.length,
  toolCalls: speaks.length,
  firstScript: String(speaks[0]?.script ?? ''),
  /** Session times where a new section starts ({clear}), and of the first camera push-in, if any. */
  sections: clears,
  /** The take's sentences (start and end in session seconds), for cutting at their boundaries. */
  sentences,
  cameraIn: cameraIn?.t ?? null,
};
export default film;
