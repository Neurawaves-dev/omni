/**
 * Shared helpers of the demo scenes (T35b): a scene's narration and cue anchors, burned-in captions, the screen
 * footage window with its frame blending, rings and chips that mark what the voice is talking about, and the
 * wipe that opens every scene after the first. Nothing here reads the clock or draws randomly.
 */
import {
  type AssetRef,
  at,
  type Easing,
  group,
  image,
  keyframes,
  type NodeSpec,
  path,
  rect,
  type TimeRef,
  tween,
} from '@omni/core';
import { column, row } from '@omni/layout';
import { captions, cueAnchor, narrationAnchors } from '@omni/speech';
import { loadNarration } from '@omni/speech/node';
import { text } from '@omni/text';
import { look } from '../gallery/kit-a.ts';
import footageData from './data/footage.json' with { type: 'json' };
import { LEAD, type UnitId, unitDuration } from './timeline.ts';

export const W = 1920;
export const H = 1080;
export const FPS = 30;
export { look };
export type Look = ReturnType<typeof look>;

/** A scene's narration, its cue anchors (composition time = narration time + LEAD) and its length. */
export async function unit(id: UnitId) {
  const n = await loadNarration(new URL(`./data/narration/${id}.json`, import.meta.url));
  return {
    id,
    n,
    duration: unitDuration(id),
    anchors: narrationAnchors(n, { start: LEAD }),
    /** The time a `{show name}` cue of the script fires, as a TimeRef, with an optional offset in seconds. */
    cue: (name: string, offset = 0): TimeRef => at(cueAnchor(n, 'show', name), { offset }),
    /** The same time in seconds, for the things that are computed instead of animated. */
    cueSeconds: (name: string): number => {
      const id = cueAnchor(n, 'show', name);
      const found = n.cues.find((c) => c.id === id);
      if (found === undefined)
        throw new Error(`No cue "${name}" in the narration of ${String(n.script).slice(0, 40)}.`);
      return LEAD + found.start;
    },
  };
}
export type Unit = Awaited<ReturnType<typeof unit>>;

/** Burned-in captions with the spoken word marked, drawn in the scene's theme. */
export function captionBar(u: Unit, o: { y?: number; size?: number } = {}): NodeSpec {
  return captions({ id: 'captions', narration: u.n, x: W / 2, y: o.y ?? 1000, size: o.size ?? 40, maxChars: 62 });
}

/** A full-frame bar of one color that sweeps off to the right in the first third of a second. */
export function wipe(color: string, easing: Easing): NodeSpec {
  return rect({
    id: 'wipe',
    x: tween(W / 2, W / 2 + W + 40, { start: 0, duration: 0.42, easing }),
    y: H / 2,
    width: W + 40,
    height: H,
    fill: color,
  });
}

/** A time reference moved by `seconds`. */
export const shift = (t: TimeRef, seconds: number): TimeRef =>
  typeof t === 'number' ? t + seconds : ({ ...t, offset: (t.offset ?? 0) + seconds } as TimeRef);

/** The theme's ground as a full-frame rect. */
export const ground = (L: Look): NodeSpec =>
  rect({ id: 'ground', x: W / 2, y: H / 2, width: W, height: H, fill: L.color('bg') });

// ----------------------------------------------------------------------------
// Screen footage
// ----------------------------------------------------------------------------

/** A cue the tutor's page logged as fired: what it did, what fired it, and how many ms after the phrase. */
export type LoggedCue = { at: number; verb: string; args: string[]; reason: string; delayMs: number };

/** One captured clip in `data/footage.json`: its frames (file, seconds) and, for a lesson, what the page logged. */
export type Clip = {
  frames: [string, number][];
  ranSeconds?: number;
  studioLedgerUsd?: number;
  cues?: LoggedCue[];
  steps?: { at: number; index: number; id: string }[];
  tutor?: string;
};
const CLIPS = (footageData as unknown as { clips: Record<string, Clip> }).clips;

/** The captured clip's data from `data/footage.json`. */
export function clipOf(name: string): Clip {
  const clip = CLIPS[name];
  if (clip === undefined) throw new Error(`No clip "${name}" in data/footage.json.`);
  return clip;
}

/** The frame size of every clip; footage is drawn 1:1. */
export const FRAME = { width: 1280, height: 800 } as const;
/** The footage window: its center on the canvas, and so the canvas point of a footage pixel. */
export const WINDOW = { x: 704, y: 452 } as const;
export const frameX = (px: number): number => WINDOW.x - FRAME.width / 2 + px;
export const frameY = (py: number): number => WINDOW.y - FRAME.height / 2 + py;

/** One shown frame: from this scene time on, until the next entry. */
export type Shot = { time: number; file: string };

/**
 * Shots of a clip's captured frames between clip times `from` and `to`, placed from scene time `sceneStart` at
 * `rate` (1 is real time), thinned so no two are closer than `1 / maxFps` seconds. The first frame at or after
 * `from` is always taken, and the clip's last frame before `to`.
 */
export function shotsOf(
  clip: string,
  o: { from: number; to: number; sceneStart: number; rate?: number; maxFps?: number },
): Shot[] {
  const rate = o.rate ?? 1;
  const gap = 1 / (o.maxFps ?? 6);
  const frames = clipOf(clip).frames.filter(([, t]) => t >= o.from && t < o.to);
  const shots: Shot[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (const [file, t] of frames) {
    if (t - last < gap - 1e-9) continue;
    last = t;
    shots.push({ time: o.sceneStart + (t - o.from) / rate, file });
  }
  return shots;
}

/** Shots of named frames of a stepped clip, each held for `hold` seconds from `start`. */
export function holdShots(clip: string, files: readonly string[], o: { start: number; hold: number }): Shot[] {
  const known = new Set(clipOf(clip).frames.map(([f]) => f));
  return files.map((file, i) => {
    if (!known.has(file)) throw new Error(`Clip ${clip} has no frame ${file}.`);
    return { time: o.start + i * o.hold, file };
  });
}

/** The frame files of a stepped clip whose names carry `label` (`0012-play.png` has label `play`), in order. */
export function labelled(clip: string, label: string): string[] {
  return clipOf(clip)
    .frames.map(([f]) => f)
    .filter((f) => f.endsWith(`-${label}.png`));
}

/**
 * The picture layers of a footage window: two image nodes whose `asset` steps through the shots, the second one
 * showing the next frame at an opacity that rises across the gap to it, so frames taken a few times a second blend
 * into each other instead of jumping. Gaps longer than `blendUnder` seconds are cuts. Returns the nodes and the
 * assets they use (relative paths, resolved against the scene's folder, which is `examples/demo/scenes`).
 */
export function footageLayers(
  id: string,
  clip: string,
  shots: readonly Shot[],
  o: { blendUnder?: number } = {},
): { nodes: NodeSpec[]; assets: Record<string, AssetRef> } {
  if (shots.length === 0) throw new Error(`Footage ${id} has no shots.`);
  const blendUnder = o.blendUnder ?? 0.7;
  const assets: Record<string, AssetRef> = {};
  const assetId = (file: string): string => {
    const key = `${clip}-${file.slice(0, 4)}`;
    assets[key] = { kind: 'image', src: `../../../out/demo/footage/${clip}/${file}` };
    return key;
  };
  const a: [number, string, 'hold'][] = [];
  const b: [number, string, 'hold'][] = [];
  const opacity: [number, number, 'hold' | 'linear'][] = [[0, 0, 'hold']];
  shots.forEach((shot, i) => {
    const here = assetId(shot.file);
    const next = shots[i + 1];
    a.push([shot.time, here, 'hold']);
    if (next === undefined) return;
    const gap = next.time - shot.time;
    b.push([shot.time, assetId(next.file), 'hold']);
    if (gap <= blendUnder) {
      // Rise across the gap, then drop to zero at the instant the first layer takes the same frame.
      opacity.push([shot.time, 0, 'hold'], [next.time - 1e-3, 1, 'linear']);
    } else {
      opacity.push([shot.time, 0, 'hold']);
    }
  });
  const first = a[0] as [number, string, 'hold'];
  const sameFirst = (list: [number, string, 'hold'][]): [number, string, 'hold'][] => [[0, first[1], 'hold'], ...list];
  const layer = (name: string, frames: [number, string, 'hold'][], extra: object) =>
    image({
      id: name,
      x: WINDOW.x,
      y: WINDOW.y,
      width: FRAME.width,
      height: FRAME.height,
      fit: 'fill',
      asset: keyframes(sameFirst(frames)) as never,
      ...extra,
    });
  const nodes = [layer(`${id}-a`, a, {})];
  if (b.length > 0) {
    nodes.push(
      layer(`${id}-b`, b, {
        opacity: keyframes(opacity.map(([t, v, e]) => [t, v, e] as [number, number, 'hold'])),
      }),
    );
  }
  return { nodes, assets };
}

/** The footage window: a soft shadow, the footage clipped to its box, and a hairline border. */
export function footageWindow(L: Look, layers: NodeSpec[], opens: number): NodeSpec[] {
  const shadow = (i: number) =>
    rect({
      id: `shadow-${i}`,
      x: WINDOW.x,
      y: WINDOW.y + 10 + i * 5,
      width: FRAME.width + i * 14,
      height: FRAME.height + i * 14,
      fill: '#000000',
      opacity: 0.045,
    });
  return [
    shadow(0),
    shadow(1),
    shadow(2),
    group({
      id: 'footage',
      opacity: tween(0, 1, { start: opens, duration: 0.3 }),
      clip: {
        shape: 'rect',
        x: WINDOW.x - FRAME.width / 2,
        y: WINDOW.y - FRAME.height / 2,
        width: FRAME.width,
        height: FRAME.height,
      },
      children: layers,
    }),
    rect({
      id: 'footage-border',
      x: WINDOW.x,
      y: WINDOW.y,
      width: FRAME.width,
      height: FRAME.height,
      stroke: L.color('grid'),
      strokeWidth: 2,
      opacity: tween(0, 1, { start: opens, duration: 0.3 }),
    }),
  ];
}

// ----------------------------------------------------------------------------
// Marks on the footage and the side column
// ----------------------------------------------------------------------------

/**
 * A ring drawn around a region of the footage (frame pixels: left, top, width, height) from `start` to `end`.
 */
export function ring(
  L: Look,
  id: string,
  box: { left: number; top: number; width: number; height: number },
  start: TimeRef,
  end: TimeRef,
  color?: string,
): NodeSpec {
  const x0 = frameX(box.left) - 8;
  const y0 = frameY(box.top) - 8;
  const x1 = x0 + box.width + 16;
  const y1 = y0 + box.height + 16;
  return path({
    id,
    d: `M ${x0} ${y0} H ${x1} V ${y1} H ${x0} Z`,
    stroke: color ?? L.color('accent'),
    strokeWidth: 6,
    strokeJoin: 'round',
    fill: null,
    trimEnd: tween(0, 1, { start, duration: 0.45, easing: L.easing('enter') }),
    opacity: keyframes([
      [0, 1],
      [end, 1],
      [shift(end, 0.3), 0],
    ]),
  });
}

/**
 * A pill with a small mark and a label, placed by its parent column. It fades in at `start` and (optionally) out at
 * `end`; layout ignores visibility, so the column never shifts.
 */
export type LabelPart = { text: string; rtl?: boolean };

export function chip(
  L: Look,
  id: string,
  label: string | LabelPart[],
  start: TimeRef,
  o: { end?: TimeRef; tone?: 'plain' | 'accent' | 'good'; size?: number } = {},
): NodeSpec {
  const tone = o.tone ?? 'plain';
  const fill = tone === 'accent' ? L.color('accent') : tone === 'good' ? L.color('positive') : L.color('surface');
  const ink = tone === 'plain' ? L.color('ink') : L.color('bg');
  const opacity = keyframes([
    [0, 0],
    [start, 0],
    [shift(start, 0.3), 1, L.easing('enter')],
    ...(o.end === undefined
      ? []
      : ([
          [o.end, 1],
          [shift(o.end, 0.3), 0],
        ] as [TimeRef, number][])),
  ]);
  return row({
    id,
    gap: 12,
    padding: [10, 20, 10, 16],
    align: 'center',
    radius: 999,
    fill,
    stroke: tone === 'plain' ? L.color('grid') : fill,
    strokeWidth: 2,
    opacity,
    children: [
      rect({ id: `${id}-dot`, width: 12, height: 12, radius: 6, fill: tone === 'plain' ? L.color('accent') : ink }),
      ...(typeof label === 'string' ? [{ text: label }] : label).map((part: LabelPart, i: number) =>
        text({
          id: `${id}-label-${i}`,
          text: part.text,
          style: 'label',
          size: o.size ?? 26,
          fill: ink,
          // A long label wraps inside the chip instead of running out of the column.
          ...(typeof label === 'string' && label.length > 34 ? { width: 372, anchorX: 0 } : {}),
          ...(part.rtl === true ? { direction: 'rtl' as const } : {}),
        }),
      ),
    ],
  });
}

/**
 * The column to the right of the footage: a small kicker, a headline, then the chips. Everything in it is placed by
 * the column, so a chip that is still hidden keeps its place.
 */
export function sideColumn(
  L: Look,
  o: { kicker: string; headline: string; chips: NodeSpec[]; opens: number; headlineSize?: number },
): NodeSpec {
  const enter = L.easing('enter');
  const fade = (start: number) => tween(0, 1, { start, duration: 0.4, easing: enter });
  return column({
    id: 'side',
    x: 1632,
    y: WINDOW.y,
    width: 456,
    height: FRAME.height,
    gap: 22,
    align: 'start',
    justify: 'start',
    children: [
      row({
        id: 'kicker',
        gap: 12,
        align: 'center',
        opacity: fade(o.opens),
        children: [
          rect({ id: 'kicker-mark', width: 14, height: 14, fill: L.color('accent') }),
          text({ id: 'kicker-label', text: o.kicker, style: 'label', size: 24, fill: L.color('accent') }),
        ],
      }),
      text({
        id: 'headline',
        text: o.headline,
        style: 'headline',
        size: o.headlineSize ?? 60,
        width: 456,
        anchorX: 0,
        fill: L.color('ink'),
        opacity: fade(o.opens + 0.1),
      }),
      ...o.chips,
    ],
  });
}
