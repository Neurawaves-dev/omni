/**
 * Cue verbs: what `{verb target args...}` does to the live scene. Each verb
 * turns its arguments into timed mutations that start at the cue's word, can
 * declare the assets it needs (prepared as soon as the cue is parsed, R15.2),
 * and has a one-line usage that goes into the model's prompt card. Pass your
 * own verbs with `actions`; they merge over these. Browser-safe.
 */
import type { AssetRef, Json } from '@omni/core';
import { liveError } from '../errors.ts';
import type { LiveScene, Mutation } from './live-scene.ts';
import { pathBox } from './summary.ts';

export type CueContext = {
  scene: LiveScene;
  /** Session time the cue fires at (its word). */
  at: number;
  /** Session time a `~` span ends (the next cue), else equal to `at`. */
  end: number;
  span: boolean;
  args: string[];
  /** A loaded asset by id, with what loading learned (an image's size). */
  asset?: (id: string) => AssetRef | undefined;
};

export type CueAction = {
  /** Usage for the prompt card, for example "show <id>: fade a node in". */
  usage: string;
  /** Assets the cue needs, by asset id. Loading starts when the cue is parsed. */
  assets?(args: string[]): { id: string; asset: AssetRef }[];
  /** The mutations, all at or after ctx.at. Throw OMNI_LIVE_CUE for bad arguments. */
  run(ctx: CueContext): Mutation[];
};

export type CueActions = Record<string, CueAction>;

const bad = (message: string) => liveError('OMNI_LIVE_CUE', message);

function num(args: string[], i: number, name: string, fallback?: number): number {
  const raw = args[i];
  if (raw === undefined) {
    if (fallback !== undefined) return fallback;
    throw bad(`The cue needs ${name} (argument ${i + 1}).`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) throw bad(`${name} must be a number, got "${raw}".`);
  return n;
}

function id(args: string[], scene: LiveScene | null, verb: string): string {
  const target = args[0];
  if (target === undefined || target === '') throw bad(`{${verb}} needs a node id: {${verb} <id> ...}.`);
  if (scene !== null && !scene.has(target)) {
    throw bad(
      `{${verb} ${target}} names no node; the scene has ${Object.keys(scene.ir.nodes).slice(0, 12).join(', ')}.`,
    );
  }
  return target;
}

function freshId(args: string[], scene: LiveScene, verb: string): string {
  const target = args[0];
  if (target === undefined || !/^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/.test(target)) {
    throw bad(`{${verb}} needs a new node id of letters, digits, "_", "-", "." or ":".`);
  }
  if (scene.has(target)) throw bad(`{${verb} ${target}}: a node "${target}" already exists.`);
  return target;
}

/** A cue argument as a value: numbers, true, false and null, else the text. */
export function argValue(raw: string): Json {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  const n = Number(raw);
  return raw.trim() !== '' && Number.isFinite(n) ? n : raw;
}

const accent = (scene: LiveScene, given: string | undefined): string =>
  given ?? (typeof scene.theme.accent === 'string' ? scene.theme.accent : '#38bdf8');

/** Fade a new node in from `at`. */
const appear = (target: string, at: number, seconds = 0.3): Mutation => ({
  op: 'keyframes',
  at,
  id: target,
  prop: 'opacity',
  frames: [
    [0, 0],
    [seconds, 1, 'cubic-out'],
  ],
});

const hasProp = (scene: LiveScene, target: string, prop: string): boolean => {
  const node = scene.node(target);
  return node !== undefined && prop in (scene.registry.get(node.type)?.props ?? {});
};

export const BUILTIN_ACTIONS: CueActions = {
  show: {
    usage: 'show <id>: fade a node in (with ~, out again at the next cue)',
    run: ({ scene, at, end, span, args }) => {
      const target = id(args, scene, 'show');
      const out: Mutation[] = [
        { op: 'animate', at, id: target, prop: 'opacity', to: 1, duration: 0.35, easing: 'cubic-out' },
      ];
      if (span && end > at) out.push({ op: 'animate', at: end, id: target, prop: 'opacity', to: 0, duration: 0.25 });
      return out;
    },
  },
  hide: {
    usage: 'hide <id>: fade a node out',
    run: ({ scene, at, args }) => [
      { op: 'animate', at, id: id(args, scene, 'hide'), prop: 'opacity', to: 0, duration: 0.25, easing: 'cubic-in' },
    ],
  },
  write: {
    usage: 'write <id> [seconds]: draw a line or outline along its path (fades other nodes in)',
    run: ({ scene, at, args }) => {
      const target = id(args, scene, 'write');
      const seconds = num(args, 1, 'seconds', 0.8);
      const opacity: Mutation = { op: 'animate', at, id: target, prop: 'opacity', to: 1, duration: 0 };
      if (!hasProp(scene, target, 'trimEnd')) return [{ ...opacity, duration: Math.min(seconds, 0.4) }];
      return [
        opacity,
        {
          op: 'keyframes',
          at,
          id: target,
          prop: 'trimEnd',
          frames: [
            [0, 0],
            [seconds, 1, 'cubic-in-out'],
          ],
        },
      ];
    },
  },
  move: {
    usage: 'move <id> <x> <y> [seconds]: move a node to a point',
    run: ({ scene, at, args }) => {
      const target = id(args, scene, 'move');
      const x = num(args, 1, 'x');
      const y = num(args, 2, 'y');
      const seconds = num(args, 3, 'seconds', 0.5);
      return [
        { op: 'animate', at, id: target, prop: 'x', to: x, duration: seconds, easing: 'cubic-in-out' },
        { op: 'animate', at, id: target, prop: 'y', to: y, duration: seconds, easing: 'cubic-in-out' },
      ];
    },
  },
  set: {
    usage: 'set <id> <prop> <value> [seconds]: change any prop (numbers and colors animate)',
    run: ({ scene, at, args }) => {
      const target = id(args, scene, 'set');
      const prop = args[1];
      if (prop === undefined) throw bad('{set} needs a prop name: {set <id> <prop> <value>}.');
      if (args[2] === undefined) throw bad('{set} needs a value: {set <id> <prop> <value>}.');
      return [{ op: 'animate', at, id: target, prop, to: argValue(args[2]), duration: num(args, 3, 'seconds', 0.3) }];
    },
  },
  color: {
    usage: 'color <id> <color>: change a color (the fill, or the line of an outline)',
    run: ({ scene, at, args }) => {
      const target = id(args, scene, 'color');
      if (args[1] === undefined) throw bad('{color} needs a color: {color <id> #f59e0b}.');
      // Lines and outlines have no fill: color their stroke instead.
      const outline =
        hasProp(scene, target, 'stroke') &&
        scene.valueAt(target, 'fill', at) === null &&
        scene.valueAt(target, 'stroke', at) !== null;
      return [{ op: 'animate', at, id: target, prop: outline ? 'stroke' : 'fill', to: args[1], duration: 0.3 }];
    },
  },
  pulse: {
    usage: 'pulse <id>: a short scale pulse to draw the eye',
    run: ({ scene, at, args }) => {
      const target = id(args, scene, 'pulse');
      const out: Mutation[] = [];
      // A path is drawn in its own coordinates: pulse it about the middle of its bounds, not its origin.
      const d = scene.node(target)?.type === 'path' ? scene.valueAt(target, 'd', at) : null;
      const box = typeof d === 'string' ? pathBox(d) : null;
      if (box !== null) {
        out.push(
          { op: 'animate', at, id: target, prop: 'originX', to: box[0] + box[2] / 2, duration: 0 },
          { op: 'animate', at, id: target, prop: 'originY', to: box[1] + box[3] / 2, duration: 0 },
        );
      }
      out.push({
        op: 'keyframes',
        at,
        id: target,
        prop: 'scale',
        frames: [
          [0, 1],
          [0.15, 1.15, 'cubic-out'],
          [0.4, 1, 'cubic-in-out'],
        ],
      });
      return out;
    },
  },
  rect: {
    usage: 'rect <new id> <x> <y> <width> <height> [color]: add a rounded box centered on x, y',
    run: ({ scene, at, args }) => {
      const target = freshId(args, scene, 'rect');
      return [
        {
          op: 'add',
          at,
          node: {
            id: target,
            type: 'rect',
            props: {
              x: num(args, 1, 'x'),
              y: num(args, 2, 'y'),
              width: num(args, 3, 'width'),
              height: num(args, 4, 'height'),
              radius: 12,
              fill: accent(scene, args[5]),
              opacity: 0,
            },
          },
        },
        appear(target, at),
      ];
    },
  },
  circle: {
    usage: 'circle <new id> <x> <y> <diameter> [color]: add a circle centered on x, y',
    run: ({ scene, at, args }) => {
      const target = freshId(args, scene, 'circle');
      const d = num(args, 3, 'diameter');
      return [
        {
          op: 'add',
          at,
          node: {
            id: target,
            type: 'ellipse',
            props: {
              x: num(args, 1, 'x'),
              y: num(args, 2, 'y'),
              width: d,
              height: d,
              fill: accent(scene, args[4]),
              opacity: 0,
            },
          },
        },
        appear(target, at),
      ];
    },
  },
  line: {
    usage: 'line <new id> <x1> <y1> <x2> <y2> [color] [width]: draw a line from one point to another',
    run: ({ scene, at, args }) => {
      const target = freshId(args, scene, 'line');
      const [x1, y1, x2, y2] = [1, 2, 3, 4].map((i) => num(args, i, ['x1', 'y1', 'x2', 'y2'][i - 1] as string));
      return [
        {
          op: 'add',
          at,
          node: {
            id: target,
            type: 'path',
            props: {
              d: `M ${x1} ${y1} L ${x2} ${y2}`,
              stroke: accent(scene, args[5]),
              strokeWidth: num(args, 6, 'width', 6),
              strokeCap: 'round',
              trimEnd: 0,
            },
          },
        },
        {
          op: 'keyframes',
          at,
          id: target,
          prop: 'trimEnd',
          frames: [
            [0, 0],
            [0.6, 1, 'cubic-in-out'],
          ],
        },
      ];
    },
  },
  text: {
    usage: 'text <new id> <x> <y> "<words>" [size] [color]: add a label centered on x, y',
    run: ({ scene, at, args }) => {
      const target = freshId(args, scene, 'text');
      if (args[3] === undefined) throw bad('{text} needs the words, quoted: {text t1 960 200 "Area = base x height"}.');
      return [
        {
          op: 'add',
          at,
          node: {
            id: target,
            type: 'text',
            props: {
              x: num(args, 1, 'x'),
              y: num(args, 2, 'y'),
              text: args[3],
              size: num(args, 4, 'size', 56),
              fill: args[5] ?? (typeof scene.theme.text === 'string' ? scene.theme.text : '#f8fafc'),
              opacity: 0,
            },
          },
        },
        appear(target, at),
      ];
    },
  },
  image: {
    usage: 'image <new id> <url> <x> <y> <width> <height>: add a picture (it loads while you speak)',
    assets: (args) => {
      const target = args[0];
      const src = args[1];
      return target === undefined || src === undefined ? [] : [{ id: target, asset: { kind: 'image', src } }];
    },
    run: ({ scene, at, args, asset }) => {
      const target = freshId(args, scene, 'image');
      if (args[1] === undefined) throw bad('{image} needs a URL: {image pic /media/pic.png 960 540 400 300}.');
      const ref = asset?.(target) ?? { kind: 'image', src: args[1] };
      return [
        ...(scene.ir.assets[target] === undefined
          ? [{ op: 'asset', at, id: target, asset: ref } satisfies Mutation]
          : []),
        {
          op: 'add',
          at,
          node: {
            id: target,
            type: 'image',
            props: {
              asset: target,
              x: num(args, 2, 'x'),
              y: num(args, 3, 'y'),
              width: num(args, 4, 'width'),
              height: num(args, 5, 'height'),
              // "contain" needs the picture's own size; without it the box is filled.
              fit: ref.width !== undefined && ref.height !== undefined ? 'contain' : 'fill',
              opacity: 0,
            },
          },
        },
        appear(target, at, 0.4),
      ];
    },
  },
  clear: {
    usage: 'clear: fade out everything added during the lesson',
    run: ({ scene, at }) =>
      scene.log
        .filter((e) => e.mutation.op === 'add')
        .map((e) => (e.mutation as Extract<Mutation, { op: 'add' }>).node.id)
        .filter((n) => scene.has(n))
        .map((n): Mutation => ({ op: 'animate', at, id: n, prop: 'opacity', to: 0, duration: 0.3 })),
  },
};
