/**
 * The scene shape the screen-footage scenes share (T35b): a window of captured frames on the left, and on the right a
 * column whose chips and rings are placed at the scene times of real events (a tutor's cue firing, a step ending),
 * read from `data/footage.json`, so what a chip says happened at that moment in the footage.
 */
import { composition, type NodeSpec } from '@omni/core';
import '@omni/layout';
import '@omni/themes';
import {
  type CameraMove,
  captionBar,
  chip,
  FPS,
  footageLayers,
  footageWindow,
  ground,
  H,
  type LabelPart,
  look,
  ring,
  type Shot,
  shotsOf,
  sideColumn,
  unit,
  type View,
  W,
  wipe,
} from './kit.ts';
import type { UnitId } from './timeline.ts';

/** A stretch of a clip placed in the scene: clip time `from` to `to` starts at scene time `sceneStart`. */
export type Segment = { from: number; to: number; sceneStart: number };

export type Box = { left: number; top: number; width: number; height: number };

/** Where things sit in the lesson page's frame (footage pixels), English and right to left. */
export const LESSON_BOXES = {
  en: {
    board: { left: 147, top: 118, width: 659, height: 371 },
    cues: { left: 147, top: 502, width: 659, height: 83 },
    transcript: { left: 826, top: 118, width: 307, height: 378 },
    setup: { left: 826, top: 118, width: 307, height: 640 },
    step: { left: 940, top: 66, width: 193, height: 36 },
  },
  // Measured on the T35c capture, whose Arabic interface sits about 18 px lower than the English one.
  ar: {
    board: { left: 474, top: 136, width: 659, height: 370 },
    cues: { left: 474, top: 519, width: 659, height: 92 },
    transcript: { left: 147, top: 137, width: 307, height: 385 },
    setup: { left: 147, top: 118, width: 307, height: 640 },
    step: { left: 222, top: 81, width: 166, height: 25 },
  },
} as const;

/**
 * What the camera shows of the lesson page (frame pixels, 16:10). `page` is the whole lesson (pills, board,
 * transcript, cue strip) at 1.22 times; `setup` the setup form beside the stage at 1.21 times; `board` the board and
 * its cue strip at about 1.63 times, so the page's own text reads at 720p (audit T36 F12). The board view's inner edge
 * sits in the gap between the board and the transcript, so no cut-off line of text shows.
 */
export const LESSON_VIEWS = {
  en: {
    page: { left: 116, top: 56, width: 1048 },
    setup: { left: 200, top: 108, width: 1056 },
    board: { left: 40, top: 110, width: 776 },
  },
  ar: {
    page: { left: 116, top: 56, width: 1048 },
    setup: { left: 24, top: 108, width: 1056 },
    board: { left: 462, top: 126, width: 792 },
  },
} as const satisfies Record<'en' | 'ar', Record<string, View>>;

export type Mark = {
  /** Scene time the chip appears (and the ring, when there is one). */
  at: number;
  label: string | LabelPart[];
  tone?: 'plain' | 'accent' | 'good';
  ring?: Box;
  /** Scene time the ring leaves. Default: 2.4 s after it starts. */
  ringEnd?: number;
};

export type FootageSceneOptions = {
  unitId: UnitId;
  clip: string;
  segments: Segment[];
  shots?: Shot[];
  maxFps?: number;
  kicker: string;
  headline: string;
  marks: Mark[];
  /** Blend frames closer than this many seconds (default 0.7). */
  blendUnder?: number;
  /** Where the camera looks, and when it moves (default: the whole frame at 1:1). */
  camera?: CameraMove[];
};

export async function footageScene(o: FootageSceneOptions) {
  const u = await unit(o.unitId);
  const L = look('clay');
  const shots =
    o.shots ??
    o.segments.flatMap((s) =>
      shotsOf(o.clip, { from: s.from, to: s.to, sceneStart: s.sceneStart, maxFps: o.maxFps ?? 4.2 }),
    );
  const footage = footageLayers('lesson', o.clip, shots, { blendUnder: o.blendUnder ?? 0.7 });
  const rings: NodeSpec[] = [];
  const chips: NodeSpec[] = [];
  o.marks.forEach((m, i) => {
    chips.push(chip(L, `mark-${i}`, m.label, m.at, { tone: m.tone ?? 'plain', size: 24 }));
    // Rings sit under the camera with the footage; a thinner line keeps them about 6 px wide once zoomed.
    if (m.ring !== undefined) rings.push(ring(L, `ring-${i}`, m.ring, m.at, m.ringEnd ?? m.at + 2.4, undefined, 4));
  });
  return composition({
    id: `demo-${o.unitId}`,
    width: W,
    height: H,
    fps: FPS,
    duration: u.duration,
    seed: 35,
    theme: { id: 'clay' },
    anchors: u.anchors,
    assets: footage.assets,
    children: [
      ground(L),
      ...footageWindow(L, footage.nodes, 0.05, {
        overlay: rings,
        ...(o.camera === undefined ? {} : { camera: o.camera }),
      }),
      sideColumn(L, { kicker: o.kicker, headline: o.headline, opens: 0.3, chips }),
      captionBar(u),
      wipe(L.color('accent'), L.easing('enter')),
    ],
  });
}

/** The label of a tutor cue that fired: what it did, what fired it, and how long after. */
export function cueLabel(c: { verb: string; args: string[]; reason: string; delayMs: number }): string {
  const what = `${c.verb} ${c.args.join(' ')}`;
  return c.reason.startsWith('phrase')
    ? `${what} · on ${c.reason.slice('phrase '.length)} · +${c.delayMs} ms`
    : `${what} · at the step end`;
}

/**
 * The same label for a phrase in Arabic: the Arabic words sit in a text node of their own, set right to left, so
 * the number after them keeps its place in the line.
 */
export function cueParts(c: { verb: string; args: string[]; reason: string; delayMs: number }): LabelPart[] {
  const phrase = /^phrase "(.*)"$/.exec(c.reason)?.[1];
  if (phrase === undefined) return [{ text: cueLabel({ ...c, delayMs: c.delayMs }) }];
  return [
    { text: `${c.verb} ${c.args.join(' ')} · on “` },
    { text: phrase, rtl: true },
    { text: `” · +${c.delayMs} ms` },
  ];
}
