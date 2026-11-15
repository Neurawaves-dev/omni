/**
 * Reference scene for speech (T7): a 12 s narrated explainer at 1080p30. The
 * narration comes from the fake provider (assets/narration-en.wav and its
 * JSON, made by spine/make-narration.ts); every visual is pinned to a cue
 * anchor, so shapes appear on their words, a pop plays on each, and the
 * timeline at the top lights each word as it is spoken and each cue as it
 * fires. Burned-in captions highlight the current word. The `arabic` export
 * is the same scene re-voiced in Arabic through the fake translator, with
 * right-to-left captions, and the shapes and the timeline right to left.
 *
 * Render: pnpm omni render examples/spine/narration.ts -o out/narration.mp4
 *         pnpm omni render examples/spine/narration.ts --export arabic -o out/narration-ar.mp4
 */
import { audioGraph, bus, sfx } from '@omni/audio';
import {
  at,
  type Composition,
  composition,
  ellipse,
  group,
  keyframes,
  type NodeSpec,
  path,
  rect,
  spring,
  tween,
} from '@omni/core';
import { captions, cueAnchor, type NarrationData, narrationAnchors, voiceClip } from '@omni/speech';
import { loadNarration } from '@omni/speech/node';
import { text } from '@omni/text';

const W = 1920;
const H = 1080;
const FPS = 30;
const SECONDS = 12;
/** Composition time where the voice starts. */
export const NARRATION_START = 0.4;

export const narrationEn = await loadNarration(new URL('./assets/narration-en.json', import.meta.url));
export const narrationAr = await loadNarration(new URL('./assets/narration-ar.json', import.meta.url));

type Look = {
  id: string;
  rtl: boolean;
  asset: string;
  title: string;
  labels: [string, string, string, string];
  font: string | string[];
  titleFont: string | string[];
};

const EN: Look = {
  id: 'spine-narration',
  rtl: false,
  asset: 'assets/narration-en.wav',
  title: 'Geometry, word by word',
  labels: ['1 point', '2 points', '3 points', '4 points'],
  font: 'Inter',
  titleFont: 'Inter',
};

const AR: Look = {
  id: 'spine-narration-ar',
  rtl: true,
  asset: 'assets/narration-ar.wav',
  title: 'الهندسة، كلمة بكلمة',
  labels: ['نقطة', 'نقطتان', 'ثلاث نقاط', 'أربع نقاط'],
  font: ['Noto Naskh Arabic', 'Inter'],
  titleFont: ['Noto Kufi Arabic', 'Inter'],
};

const WHITE = '#f8fafc';
const AMBER = '#fbbf24';
const SKY = '#38bdf8';
const TRACK_X = 160;
const TRACK_W = 1600;
const TRACK_Y = 128;

/** Composition time to an x on the timeline track; right to left when `rtl`. */
const trackX = (t: number, rtl = false) =>
  rtl ? TRACK_X + TRACK_W - (TRACK_W * t) / SECONDS : TRACK_X + (TRACK_W * t) / SECONDS;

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
            { offset: 0, color: '#0b1020' },
            { offset: 0.55, color: '#111a3a' },
            { offset: 1, color: '#22114a' },
          ],
        },
      }),
      ellipse({
        id: 'glow',
        x: W / 2,
        y: 560,
        width: 1500,
        height: 760,
        fill: {
          type: 'radial',
          center: [0, 0],
          radius: 760,
          stops: [
            { offset: 0, color: 'rgba(56, 189, 248, 0.10)' },
            { offset: 1, color: 'rgba(56, 189, 248, 0)' },
          ],
        },
      }),
      rect({
        id: 'track',
        x: TRACK_X + TRACK_W / 2,
        y: TRACK_Y,
        width: TRACK_W,
        height: 4,
        radius: 2,
        fill: [1, 1, 1, 0.14],
      }),
    ],
  });
}

/** The timeline: a tick per word that lights when it is spoken, a dot per cue that pops when it fires, a playhead. */
function timeline(n: NarrationData, look: Look): NodeSpec {
  const rtl = look.rtl;
  const ticks = n.words.map((w, i) =>
    rect({
      id: `tick-${i}`,
      x: trackX(NARRATION_START + (w.start + w.end) / 2, rtl),
      y: TRACK_Y,
      width: Math.max(6, (TRACK_W * (w.end - w.start)) / SECONDS),
      height: 12,
      radius: 3,
      fill: WHITE,
      opacity: keyframes([
        [0, 0.22],
        [at(`word-${i}`), 0.9, 'hold'],
        [at(`word-${i}`, { edge: 'end', offset: 0.25 }), 0.5, 'sine-out'],
      ]),
    }),
  );
  const cues = n.cues.map((c, i) => {
    const x = trackX(NARRATION_START + c.start, rtl);
    const fire = at(c.id);
    return group({
      id: `cue-mark-${i}`,
      x,
      y: TRACK_Y,
      children: [
        ellipse({
          width: 22,
          height: 22,
          fill: AMBER,
          scale: spring(0, 1, { start: fire, duration: 0.45, bounce: 0.5 }),
        }),
        ellipse({
          width: 22,
          height: 22,
          stroke: AMBER,
          strokeWidth: 3,
          scale: tween(1, 3.2, { start: fire, duration: 0.6, easing: 'cubic-out' }),
          opacity: keyframes([
            [0, 0],
            [fire, 0.9, 'hold'],
            [at(c.id, { offset: 0.6 }), 0, 'cubic-out'],
          ]),
        }),
        text({
          text: `{${[c.verb, ...c.args].join(' ')}${c.edge === 'end' ? ' @end' : ''}${c.offset !== 0 ? ` +${c.offset}s` : ''}${c.span ? ' ~' : ''}}`,
          font: 'JetBrains Mono',
          size: 19,
          fill: [1, 1, 1, 0.85],
          y: 38 + (i % 2) * 26,
          opacity: tween(0, 1, { start: fire, duration: 0.25 }),
        }),
      ],
    });
  });
  return group({
    id: 'timeline',
    children: [
      ...ticks,
      ...cues,
      rect({
        id: 'playhead',
        y: TRACK_Y,
        width: 3,
        height: 40,
        fill: SKY,
        x: tween(trackX(0, rtl), trackX(SECONDS, rtl), { start: 0, duration: SECONDS, easing: 'linear' }),
      }),
      text({
        id: 'track-label',
        text: rtl ? 'الإشارات تنطلق مع الكلمات' : 'cues fire on spoken words',
        font: look.font,
        size: 22,
        fill: [1, 1, 1, 0.5],
        x: rtl ? TRACK_X + TRACK_W : TRACK_X,
        y: TRACK_Y - 44,
        anchorX: rtl ? 1 : 0,
      }),
    ],
  });
}

/** The four shapes, each pinned to its cue. */
function shapes(n: NarrationData, look: Look): NodeSpec[] {
  const cue = (target: string, options: { offset?: number; edge?: 'start' | 'end' } = {}) =>
    at(cueAnchor(n, 'show', target), options);
  const slots = [420, 780, 1140, 1500];
  const xs = look.rtl ? [...slots].reverse() : slots;
  const y = 560;
  const pop = (target: string) => spring(0, 1, { start: cue(target), duration: 0.5, bounce: 0.45 });
  const label = (i: number, target: string) =>
    text({
      id: `label-${target}`,
      text: look.labels[i] as string,
      font: look.font,
      size: 34,
      fill: [1, 1, 1, 0.78],
      x: xs[i] as number,
      y: y + 190,
      opacity: tween(0, 1, { start: cue(target, { offset: 0.15 }), duration: 0.35 }),
    });
  const dot = group({
    id: 'dot',
    x: xs[0] as number,
    y,
    children: [
      ellipse({ width: 52, height: 52, fill: WHITE, scale: pop('dot') }),
      ellipse({
        width: 52,
        height: 52,
        stroke: AMBER,
        strokeWidth: 4,
        scale: tween(1, 3, { start: cue('dot'), duration: 0.7, easing: 'cubic-out' }),
        opacity: keyframes([
          [0, 0],
          [cue('dot'), 1, 'hold'],
          [cue('dot', { offset: 0.7 }), 0, 'cubic-out'],
        ]),
      }),
    ],
  });
  const line = group({
    id: 'line',
    x: xs[1] as number,
    y,
    children: [
      path({
        d: 'M -120 0 L 120 0',
        stroke: WHITE,
        strokeWidth: 8,
        strokeCap: 'round',
        trimEnd: tween(0, 1, { start: cue('line'), duration: 0.5, easing: 'cubic-out' }),
      }),
      ...[-120, 120].map((x, i) =>
        ellipse({
          x,
          width: 26,
          height: 26,
          fill: SKY,
          scale: spring(0, 1, { start: cue('line', { offset: i * 0.25 }), duration: 0.4, bounce: 0.5 }),
        }),
      ),
    ],
  });
  const tri = 'M 0 -125 L 108 62 L -108 62 Z';
  const triangle = group({
    id: 'triangle',
    x: xs[2] as number,
    y: y + 10,
    children: [
      path({
        d: tri,
        fill: 'rgba(56, 189, 248, 0.22)',
        opacity: tween(0, 1, { start: cue('tri', { offset: 0.3 }), duration: 0.4 }),
      }),
      path({
        d: tri,
        strokeWidth: 8,
        strokeJoin: 'round',
        // The ~ span: amber while the cue lasts (until the square's cue), then white.
        stroke: keyframes([
          [0, AMBER],
          [cue('tri', { edge: 'end' }), AMBER, 'hold'],
          [cue('tri', { edge: 'end', offset: 0.35 }), WHITE, 'sine-in-out'],
        ]),
        trimEnd: tween(0, 1, { start: cue('tri'), duration: 0.6, easing: 'cubic-in-out' }),
      }),
    ],
  });
  const square = group({
    id: 'square',
    x: xs[3] as number,
    y,
    scale: pop('square'),
    rotation: tween(-12, 0, { start: cue('square'), duration: 0.6, easing: 'back-out' }),
    children: [
      rect({ width: 210, height: 210, radius: 12, fill: 'rgba(167, 139, 250, 0.25)', stroke: WHITE, strokeWidth: 8 }),
    ],
  });
  return [dot, line, triangle, square, label(0, 'dot'), label(1, 'line'), label(2, 'tri'), label(3, 'square')];
}

function title(n: NarrationData, look: Look): NodeSpec {
  const show = at(cueAnchor(n, 'show', 'title'));
  return text({
    id: 'title',
    text: look.title,
    font: look.titleFont,
    size: 92,
    weight: 700,
    fill: WHITE,
    x: W / 2,
    y: spring(330, 300, { start: show, duration: 0.7, bounce: 0.2 }),
    opacity: tween(0, 1, { start: show, duration: 0.5, easing: 'cubic-out' }),
  });
}

function sound(n: NarrationData) {
  const pops = n.cues
    .filter((c) => c.verb === 'show' && c.args[0] !== 'title')
    .map((c, i) => sfx('appear', at(c.id), { id: `pop-${i}`, gain: -16, pitch: i * 2 }));
  return audioGraph({
    nodes: [
      voiceClip(n, { id: 'voice', asset: 'voice', start: NARRATION_START }),
      ...pops,
      sfx('highlight', at(cueAnchor(n, 'show', 'title')), { id: 'chime', gain: -14 }),
      bus({ id: 'master', inputs: ['voice', ...pops.map((p) => p.id), 'chime'] }),
    ],
    output: 'master',
    master: { normalize: { platform: 'youtube' } },
  });
}

/** The scene for one narration. */
export function narrationScene(n: NarrationData, look: Look): Composition {
  return composition({
    id: look.id,
    width: W,
    height: H,
    fps: FPS,
    duration: SECONDS,
    seed: 7,
    anchors: narrationAnchors(n, { start: NARRATION_START }),
    assets: {
      voice: {
        kind: 'audio',
        src: look.asset,
        duration: n.duration,
        ...(n.sha256 === undefined ? {} : { sha256: n.sha256 }),
      },
    },
    audio: sound(n),
    children: [
      backdrop(),
      timeline(n, look),
      ...shapes(n, look),
      title(n, look),
      captions({
        id: 'captions',
        narration: n,
        x: W / 2,
        y: 1012,
        size: 50,
        font: look.font,
        mode: 'highlight',
        fill: WHITE,
        highlight: AMBER,
      }),
    ],
  });
}

export default narrationScene(narrationEn, EN);

/** The same explainer re-voiced in Arabic through the fake translator. */
export const arabic = narrationScene(narrationAr, AR);
