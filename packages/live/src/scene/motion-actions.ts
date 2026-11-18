/**
 * Generative motion verbs: what lets a model invent visuals while it speaks,
 * beyond boxes and labels. Function plots whose named values tween or flow
 * forever (a travelling wave is `{plot w "sin(k*x - p)" ... k=2 p=0}` then
 * `{flow w p 3}`), TeX equations, free SVG paths drawn on, arrows, rings,
 * ripples, bar charts, counters and a camera. Every verb still turns into
 * timed JSON mutations, so the session log replays to the same frames.
 *
 * New nodes go under a `stage` group when the base scene has one, so a
 * camera move or a glow on the stage carries everything the model adds.
 * Plots and equations need `@omni/math` imported (it registers their node
 * types). Browser-safe.
 */
import type { Json, Keyframe } from '@omni/core';
import { liveError } from '../errors.ts';
import { type CueActions, claimId, colorArg, resolveId, retire } from './actions.ts';
import type { LiveScene, Mutation, NodeInput } from './live-scene.ts';

const bad = (message: string) => liveError('OMNI_LIVE_CUE', message);

/** How long a flow runs when nothing stops it: longer than any session. */
export const FLOW_SPAN = 3600;

type Named = Record<string, string>;

/** Split `k=v` arguments from positional ones. Quoted text with "=" stays positional. */
function split(args: readonly string[]): { pos: string[]; named: Named } {
  const pos: string[] = [];
  const named: Named = {};
  for (const a of args) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.+)$/.exec(a);
    if (m !== null && !a.includes(' ')) named[m[1] as string] = m[2] as string;
    else pos.push(a);
  }
  return { pos, named };
}

function num(raw: string | undefined, name: string, fallback?: number): number {
  if (raw === undefined || raw === '') {
    if (fallback !== undefined) return fallback;
    throw bad(`The cue needs ${name}.`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) throw bad(`${name} must be a number, got "${raw}".`);
  return n;
}

function pair(raw: string | undefined, name: string, fallback: [number, number]): [number, number] {
  if (raw === undefined) return fallback;
  const parts = raw.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 2 || !parts.every(Number.isFinite) || !((parts[1] as number) > (parts[0] as number))) {
    throw bad(`${name} must be "min,max" with min < max, got "${raw}".`);
  }
  return parts as [number, number];
}

/** A node id for a new name, and the fade-out of what the name named before (names are reusable). */
function fresh(scene: LiveScene, name: string | undefined, verb: string, at: number): [string, Mutation[]] {
  if (name === undefined || !/^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/.test(name)) {
    throw bad(`{${verb}} needs a new node id of letters, digits, "_", "-", "." or ":".`);
  }
  const old = retire(scene, name, at);
  return [claimId(scene, name), old];
}

function existing(scene: LiveScene, name: string | undefined, verb: string): string {
  if (name === undefined || name === '') throw bad(`{${verb}} needs a node id.`);
  const id = resolveId(scene, name);
  if (!scene.has(id)) throw bad(`{${verb} ${name}} names no node.`);
  return id;
}

const accent = (scene: LiveScene, given?: string) => colorArg(scene, given, 'accent');

/** A #rrggbb color with an alpha, for tinted fills; other color forms are returned as they are. */
function tint(color: string, alpha: number): string {
  return /^#[0-9a-fA-F]{6}$/.test(color)
    ? `${color}${Math.round(alpha * 255)
        .toString(16)
        .padStart(2, '0')}`
    : color;
}
const ink = (scene: LiveScene, given?: string) =>
  given === undefined && typeof scene.theme.text !== 'string' ? '#f8fafc' : colorArg(scene, given, 'text');

/** Under the stage group when there is one. */
function add(scene: LiveScene, at: number, node: NodeInput): Mutation {
  const parent = node.parent ?? (scene.has('stage') ? 'stage' : undefined);
  return { op: 'add', at, node: parent === undefined ? node : { ...node, parent } };
}

const fadeIn = (id: string, at: number, seconds = 0.35): Mutation => ({
  op: 'keyframes',
  at,
  id,
  prop: 'opacity',
  frames: [
    [0, 0],
    [seconds, 1, 'cubic-out'],
  ],
});

const drawOn = (id: string, at: number, prop: string, seconds: number): Mutation => ({
  op: 'keyframes',
  at,
  id,
  prop,
  frames: [
    [0, 0],
    [seconds, 1, 'cubic-in-out'],
  ],
});

// ---- plot values: tweens and endless flows -------------------------------------------------------------------

/** Flow rates per scene, node and value name (units per second). */
const FLOWS = new WeakMap<LiveScene, Map<string, Map<string, number>>>();

function flowsOf(scene: LiveScene, id: string): Map<string, number> {
  let byScene = FLOWS.get(scene);
  if (byScene === undefined) {
    byScene = new Map();
    FLOWS.set(scene, byScene);
  }
  let byNode = byScene.get(id);
  if (byNode === undefined) {
    byNode = new Map();
    byScene.set(id, byNode);
  }
  return byNode;
}

/** The curve layers of each plot (a glow under a sharp line), by the plot group's id. */
const LAYERS = new WeakMap<LiveScene, Map<string, string[]>>();

/** The plot.function nodes that make up a plot: its layers, or the node itself. */
export function plotLayers(scene: LiveScene, id: string): string[] {
  return LAYERS.get(scene)?.get(id) ?? [id];
}

const isRecord = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The `values` record of a plot at session time t, numbers blended linearly between keyframes. */
export function valuesAt(scene: LiveScene, plot: string, t: number): Record<string, number> {
  const id = plotLayers(scene, plot)[0] as string;
  const prop = scene.node(id)?.props.values;
  const toNumbers = (v: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (isRecord(v)) for (const [k, x] of Object.entries(v)) if (typeof x === 'number') out[k] = x;
    return out;
  };
  if (!isRecord(prop)) return {};
  if (prop.kind === 'const') return toNumbers(prop.value);
  if (prop.kind !== 'keyframes') return toNumbers(prop);
  const frames = prop.frames as unknown as Keyframe[];
  if (frames.length === 0) return {};
  let i = 0;
  while (i + 1 < frames.length && (frames[i + 1]?.at as number) <= t) i++;
  const a = frames[i] as Keyframe;
  const b = frames[i + 1];
  const va = toNumbers(a.value);
  if (b === undefined || (a.at as number) >= t) return va;
  const vb = toNumbers(b.value);
  const u = Math.min(1, Math.max(0, (t - (a.at as number)) / ((b.at as number) - (a.at as number))));
  const out: Record<string, number> = {};
  for (const [k, a] of Object.entries(va)) {
    const b = vb[k];
    out[k] = b === undefined ? a : a + (b - a) * u;
  }
  return out;
}

/**
 * Frames for `values` from `at`: the values now, an optional eased change over `seconds`, then every flowing value
 * keeps moving at its rate until FLOW_SPAN.
 */
function valueFrames(
  scene: LiveScene,
  id: string,
  at: number,
  change: Record<string, number>,
  seconds: number,
): Mutation[] {
  const now = valuesAt(scene, id, at);
  const flows = flowsOf(scene, id);
  const after = (dt: number, base: Record<string, number>) => {
    const out = { ...base };
    for (const [k, rate] of flows) out[k] = (out[k] ?? 0) + rate * dt;
    return out;
  };
  const frames: [number, Json, string?][] = [[0, now]];
  let base = now;
  let t = 0;
  if (Object.keys(change).length > 0 && seconds > 0) {
    base = after(seconds, { ...now, ...change });
    for (const k of Object.keys(change)) if (!flows.has(k)) base[k] = change[k] as number;
    frames.push([seconds, base, 'cubic-in-out']);
    t = seconds;
  } else if (Object.keys(change).length > 0) {
    base = { ...now, ...change };
    frames.push([0.0001, base]);
    t = 0.0001;
  }
  if (flows.size > 0) frames.push([FLOW_SPAN, after(FLOW_SPAN - t, base)]);
  return plotLayers(scene, id).map((layer) => ({
    op: 'keyframes',
    at,
    id: layer,
    prop: 'values',
    frames: frames as never,
  }));
}

/**
 * Bar labels: split on "|" when there is one, else on commas, joining a piece back when a comma was a thousands
 * separator ("5,000 hertz"), so the labels line up with the bars.
 */
export function chartLabels(raw: string | undefined, count: number): string[] {
  if (raw === undefined || raw.trim() === '') return [];
  if (raw.includes('|')) return raw.split('|').map((s) => s.trim());
  const pieces = raw.split(',');
  const out: string[] = [];
  for (const piece of pieces) {
    const last = out.length - 1;
    if (last >= 0 && /^\d{3}(\D|$)/.test(piece) && /\d$/.test(out[last] as string) && pieces.length > count) {
      out[last] = `${out[last]},${piece}`;
    } else out.push(piece);
  }
  return out.map((s) => s.trim());
}

const PLOT_NAMES = new Set(['xRange', 'yRange', 'stroke', 'width', 'height', 'draw', 'dash']);

/** The math pack's functions and constants (packages/math/src/expr.ts): names a plot expression may use freely. */
const MATH_WORDS = new Set(
  'sin cos tan asin acos atan atan2 sinh cosh tanh sec csc cot exp ln log log10 log2 sqrt cbrt abs sign floor ceil round frac min max pow hypot mod clamp lerp step smoothstep pi e tau'.split(
    ' ',
  ),
);

/** Names in an expression that need a value: everything but x (or t), the functions and the constants. */
export function freeNames(expr: string, variables: readonly string[] = ['x']): string[] {
  const names = new Set<string>();
  for (const m of expr.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
    const name = m[0];
    // "2pi" and "3x" are implicit products: the scanner sees "pi" and "x", which is what the parser does too.
    if (!MATH_WORDS.has(name) && !variables.includes(name)) names.add(name);
  }
  return [...names];
}

function plotValues(named: Named, fn: string, verb: string): Record<string, number> {
  const values: Record<string, number> = {};
  for (const [k, v] of Object.entries(named)) {
    if (PLOT_NAMES.has(k)) continue;
    values[k] = num(v, `${k}=`);
  }
  if (fn.trim() === '') throw bad(`{${verb}} needs the expression, quoted: {${verb} w1 "sin(x - p)" 960 540 p=0}.`);
  const missing = freeNames(fn).filter((n) => !(n in values));
  if (missing.length > 0) {
    throw bad(
      `{${verb}} "${fn}" uses ${missing.join(', ')} with no value: add ${missing.map((n) => `${n}=1`).join(' ')} (only x is free; write k*x, not kx).`,
    );
  }
  return values;
}

// ---- the verbs ----------------------------------------------------------------------------------------------------

export const MOTION_ACTIONS: CueActions = {
  rect: {
    usage:
      'rect <new id> <x> <y> <width> <height> [color]: a card centered on x, y (tinted, outlined); put a text label on it',
    run: ({ scene, at, args }) => {
      const [target, old] = fresh(scene, args[0], 'rect', at);
      const color = accent(scene, args[5]);
      return [
        ...old,
        add(scene, at, {
          id: target,
          type: 'rect',
          props: {
            x: num(args[1], 'x'),
            y: num(args[2], 'y'),
            width: num(args[3], 'width'),
            height: num(args[4], 'height'),
            radius: 22,
            fill: tint(color, 0.16),
            stroke: color,
            strokeWidth: 3,
            opacity: 0,
            scale: 0.86,
          },
        }),
        fadeIn(target, at, 0.3),
        {
          op: 'keyframes',
          at,
          id: target,
          prop: 'scale',
          frames: [
            [0, 0.86],
            [0.45, 1, 'back-out'],
          ],
        },
      ];
    },
  },
  circle: {
    usage: 'circle <new id> <x> <y> <diameter> [color]: a disc centered on x, y (tinted, outlined)',
    run: ({ scene, at, args }) => {
      const [target, old] = fresh(scene, args[0], 'circle', at);
      const color = accent(scene, args[4]);
      const d = num(args[3], 'diameter');
      return [
        ...old,
        add(scene, at, {
          id: target,
          type: 'ellipse',
          props: {
            x: num(args[1], 'x'),
            y: num(args[2], 'y'),
            width: d,
            height: d,
            fill: tint(color, 0.18),
            stroke: color,
            strokeWidth: 3,
            opacity: 0,
            scale: 0.8,
          },
        }),
        fadeIn(target, at, 0.3),
        {
          op: 'keyframes',
          at,
          id: target,
          prop: 'scale',
          frames: [
            [0, 0.8],
            [0.45, 1, 'back-out'],
          ],
        },
      ];
    },
  },
  text: {
    usage: 'text <new id> <x> <y> "<words>" [size] [color]: a label centered on x, y; its words rise in one by one',
    run: ({ scene, at, args }) => {
      const { pos } = split(args);
      const [target, old] = fresh(scene, pos[0], 'text', at);
      if (pos[3] === undefined) throw bad('{text} needs the words, quoted: {text t1 960 200 "Area = base x height"}.');
      const size = num(pos[4], 'size', 56);
      return [
        ...old,
        add(scene, at, {
          id: target,
          type: 'text',
          props: {
            x: num(pos[1], 'x'),
            y: num(pos[2], 'y'),
            text: pos[3],
            size,
            weight: size >= 64 ? 640 : 460,
            fill: ink(scene, pos[5]),
            kinetic: { by: 'word', from: { opacity: 0, y: size * 0.35 }, stagger: 0.4, easing: 'cubic-out' },
            progress: 0,
          },
        }),
        drawOn(target, at, 'progress', 0.55 + 0.06 * Math.min(10, pos[3].split(/\s+/).length)),
      ];
    },
  },
  plot: {
    usage:
      'plot <new id> "<y in x>" <x> <y> [width] [height] [color] [name=value ...] [xRange=a,b] [yRange=a,b] [stroke=4]: draw a function curve centered on x, y; every other name in the expression needs name=value',
    run: ({ scene, at, args }) => {
      const { pos, named } = split(args);
      const [target, old] = fresh(scene, pos[0], 'plot', at);
      const fn = pos[1] ?? '';
      const values = plotValues(named, fn, 'plot');
      const stroke = accent(scene, pos[6]);
      const width = num(named.stroke, 'stroke', 5);
      const frame = {
        width: num(pos[4], 'width', 1400),
        height: num(pos[5], 'height', 360),
        fn,
        values,
        xRange: pair(named.xRange, 'xRange', [0, 4 * Math.PI]),
        yRange: pair(named.yRange, 'yRange', [-1.6, 1.6]),
        stroke,
        samples: 400,
        draw: 0,
      };
      // A plot is a group of the same curve three times: two wide, faint strokes for a glow, then the sharp line.
      const layers: [string, number, number][] = [
        [`${target}.halo`, width * 6, 0.07],
        [`${target}.glow`, width * 2.6, 0.2],
        [`${target}.line`, width, 1],
      ];
      let byScene = LAYERS.get(scene);
      if (byScene === undefined) {
        byScene = new Map();
        LAYERS.set(scene, byScene);
      }
      byScene.set(
        target,
        layers.map(([id]) => id),
      );
      return [
        ...old,
        add(scene, at, { id: target, type: 'group', props: { x: num(pos[2], 'x'), y: num(pos[3], 'y') } }),
        ...layers.flatMap(([id, strokeWidth, opacity]): Mutation[] => [
          {
            op: 'add',
            at,
            node: {
              id,
              type: 'plot.function',
              parent: target,
              props: { ...frame, strokeWidth, opacity },
            },
          },
          drawOn(id, at, 'draw', 0.9),
        ]),
      ];
    },
  },
  tween: {
    usage: 'tween <plot id> <name> <value> [seconds]: change a plot value smoothly (amplitude, phase, frequency...)',
    run: ({ scene, at, args }) => {
      const target = existing(scene, args[0], 'tween');
      const name = args[1];
      if (name === undefined || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw bad('{tween} needs a value name.');
      const seconds = num(args[3], 'seconds', 0.8);
      if (!(name in valuesAt(scene, target, at)))
        throw bad(`{tween ${target} ${name}}: the plot has no value "${name}".`);
      return valueFrames(scene, target, at, { [name]: num(args[2], 'value') }, seconds);
    },
  },
  flow: {
    usage:
      'flow <plot id> <name> <rate>: keep a plot value moving forever at rate per second (a travelling wave); rate 0 stops it',
    run: ({ scene, at, args }) => {
      const target = existing(scene, args[0], 'flow');
      const name = args[1];
      if (name === undefined || !(name in valuesAt(scene, target, at))) {
        throw bad(`{flow ${target} ${name ?? ''}}: the plot has no value "${name ?? ''}".`);
      }
      const rate = num(args[2], 'rate');
      const flows = flowsOf(scene, target);
      if (rate === 0) flows.delete(name);
      else flows.set(name, rate);
      return valueFrames(scene, target, at, {}, 0);
    },
  },
  tex: {
    usage: 'tex <new id> <x> <y> "<TeX>" [size] [color]: an equation centered on x, y, for example "y = A\\sin(kx)"',
    run: ({ scene, at, args }) => {
      const { pos } = split(args);
      const [target, old] = fresh(scene, pos[0], 'tex', at);
      const src = pos[3];
      if (src === undefined || src === '') throw bad('{tex} needs the TeX, quoted: {tex e1 960 200 "E = mc^2"}.');
      return [
        ...old,
        add(scene, at, {
          id: target,
          type: 'tex',
          props: {
            x: num(pos[1], 'x'),
            y: num(pos[2], 'y'),
            tex: src,
            size: num(pos[4], 'size', 64),
            fill: ink(scene, pos[5]),
            opacity: 0,
          },
        }),
        fadeIn(target, at, 0.45),
      ];
    },
  },
  path: {
    usage: 'path <new id> "<SVG path d>" [color] [width]: any outline in canvas pixels, drawn on as you speak',
    run: ({ scene, at, args }) => {
      const [target, old] = fresh(scene, args[0], 'path', at);
      const d = args[1];
      if (d === undefined || !/^\s*[Mm]/.test(d)) throw bad('{path} needs SVG path data starting with M, quoted.');
      return [
        ...old,
        add(scene, at, {
          id: target,
          type: 'path',
          props: {
            d,
            stroke: accent(scene, args[2]),
            strokeWidth: num(args[3], 'width', 5),
            strokeCap: 'round',
            strokeJoin: 'round',
            trimEnd: 0,
          },
        }),
        drawOn(target, at, 'trimEnd', 0.9),
      ];
    },
  },
  arrow: {
    usage: 'arrow <new id> <x1> <y1> <x2> <y2> [color]: an arrow drawn from the first point to the second',
    run: ({ scene, at, args }) => {
      const [target, old] = fresh(scene, args[0], 'arrow', at);
      const [x1, y1, x2, y2] = [1, 2, 3, 4].map((i) => num(args[i], ['x1', 'y1', 'x2', 'y2'][i - 1] as string));
      const angle = Math.atan2((y2 as number) - (y1 as number), (x2 as number) - (x1 as number));
      const head = 26;
      const wing = (side: number) => {
        const a = angle + Math.PI + side * 0.5;
        return `${((x2 as number) + head * Math.cos(a)).toFixed(1)} ${((y2 as number) + head * Math.sin(a)).toFixed(1)}`;
      };
      return [
        ...old,
        add(scene, at, {
          id: target,
          type: 'path',
          props: {
            d: `M ${x1} ${y1} L ${x2} ${y2} M ${wing(1)} L ${x2} ${y2} L ${wing(-1)}`,
            stroke: accent(scene, args[5]),
            strokeWidth: 6,
            strokeCap: 'round',
            strokeJoin: 'round',
            trimEnd: 0,
          },
        }),
        drawOn(target, at, 'trimEnd', 0.6),
      ];
    },
  },
  ring: {
    usage: 'ring <new id> <x> <y> <diameter> [color] [width]: a circle outline drawn around a point',
    run: ({ scene, at, args }) => {
      const [target, old] = fresh(scene, args[0], 'ring', at);
      const d = num(args[3], 'diameter');
      return [
        ...old,
        add(scene, at, {
          id: target,
          type: 'ellipse',
          props: {
            x: num(args[1], 'x'),
            y: num(args[2], 'y'),
            width: d,
            height: d,
            fill: null,
            stroke: accent(scene, args[4]),
            strokeWidth: num(args[5], 'width', 5),
            trimEnd: 0,
          },
        }),
        drawOn(target, at, 'trimEnd', 0.7),
      ];
    },
  },
  ripple: {
    usage: 'ripple <new id> <x> <y> [color] [count]: rings that spread out and fade, like sound leaving a source',
    run: ({ scene, at, args }) => {
      const [target, old] = fresh(scene, args[0], 'ripple', at);
      const x = num(args[1], 'x');
      const y = num(args[2], 'y');
      const color = accent(scene, args[3]);
      const count = Math.max(1, Math.min(6, Math.round(num(args[4], 'count', 3))));
      const out: Mutation[] = [...old, add(scene, at, { id: target, type: 'group', props: { x, y } })];
      for (let i = 0; i < count; i++) {
        const ring = `${target}.${i}`;
        const start = i * 0.35;
        out.push(
          {
            op: 'add',
            at,
            node: {
              id: ring,
              type: 'ellipse',
              parent: target,
              props: { width: 40, height: 40, fill: null, stroke: color, strokeWidth: 4, opacity: 0 },
            },
          },
          {
            op: 'keyframes',
            at,
            id: ring,
            prop: 'opacity',
            frames: [
              [start, 0],
              [start + 0.05, 0.9],
              [start + 1.6, 0, 'cubic-out'],
            ],
          },
          {
            op: 'keyframes',
            at,
            id: ring,
            prop: 'width',
            frames: [
              [start, 40],
              [start + 1.6, 520, 'cubic-out'],
            ],
          },
          {
            op: 'keyframes',
            at,
            id: ring,
            prop: 'height',
            frames: [
              [start, 40],
              [start + 1.6, 520, 'cubic-out'],
            ],
          },
        );
      }
      return out;
    },
  },
  chart: {
    usage:
      'chart <new id> <x> <y> <width> <height> "<v1,v2,...>" ["<label1|label2|...>"] [color]: bars that grow from a baseline at y + height/2',
    run: ({ scene, at, args }) => {
      const [target, old] = fresh(scene, args[0], 'chart', at);
      const [x, y, w, h] = [1, 2, 3, 4].map((i) => num(args[i], ['x', 'y', 'width', 'height'][i - 1] as string)) as [
        number,
        number,
        number,
        number,
      ];
      const values = (args[5] ?? '').split(',').map((s) => Number(s.trim()));
      if (values.length === 0 || values.length > 12 || !values.every((v) => Number.isFinite(v) && v >= 0)) {
        throw bad('{chart} needs 1 to 12 values of 0 or more, quoted and comma separated: "3,5,8".');
      }
      const labels = chartLabels(args[6], values.length);
      const color = accent(scene, args[7]);
      const max = Math.max(...values, 1e-9);
      const slot = w / values.length;
      const barW = slot * 0.62;
      const base = y + h / 2;
      const out: Mutation[] = [...old, add(scene, at, { id: target, type: 'group', props: {} })];
      values.forEach((v, i) => {
        const cx = x - w / 2 + slot * (i + 0.5);
        const bh = (v / max) * h * 0.86;
        const bar = `${target}.bar${i}`;
        const delay = i * 0.12;
        out.push(
          {
            op: 'add',
            at,
            node: {
              id: bar,
              type: 'rect',
              parent: target,
              props: { x: cx, y: base, width: barW, height: 0.001, radius: 8, fill: color, originY: 0 },
            },
          },
          {
            op: 'keyframes',
            at,
            id: bar,
            prop: 'height',
            frames: [
              [delay, 0.001],
              [delay + 0.7, bh, 'cubic-out'],
            ],
          },
          {
            op: 'keyframes',
            at,
            id: bar,
            prop: 'y',
            frames: [
              [delay, base],
              [delay + 0.7, base - bh / 2, 'cubic-out'],
            ],
          },
        );
        const label = labels[i];
        if (label !== undefined && label !== '') {
          const lid = `${target}.label${i}`;
          out.push(
            {
              op: 'add',
              at,
              node: {
                id: lid,
                type: 'text',
                parent: target,
                props: { x: cx, y: base + 40, text: label, size: 30, fill: ink(scene), opacity: 0 },
              },
            },
            fadeIn(lid, at + delay, 0.4),
          );
        }
      });
      return out;
    },
  },
  count: {
    usage: 'count <new id> <x> <y> <from> <to> [seconds] [size] ["suffix"]: a number that counts up on screen',
    run: ({ scene, at, args }) => {
      const [target, old] = fresh(scene, args[0], 'count', at);
      const from = num(args[3], 'from');
      const to = num(args[4], 'to');
      const seconds = Math.max(0.1, num(args[5], 'seconds', 1.2));
      const suffix = args[7] ?? '';
      const decimals = [from, to].some((v) => !Number.isInteger(v)) ? 1 : 0;
      const steps = Math.max(2, Math.min(60, Math.round(seconds * 24)));
      const fmt = (v: number) =>
        `${v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix}`;
      const frames: [number, Json, string?][] = [];
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const eased = 1 - (1 - u) ** 3;
        frames.push([seconds * u, fmt(from + (to - from) * eased)]);
      }
      return [
        ...old,
        add(scene, at, {
          id: target,
          type: 'text',
          props: {
            x: num(args[1], 'x'),
            y: num(args[2], 'y'),
            text: fmt(from),
            size: num(args[6], 'size', 96),
            fill: ink(scene),
            opacity: 0,
          },
        }),
        fadeIn(target, at, 0.25),
        { op: 'keyframes', at, id: target, prop: 'text', frames: frames as never },
      ];
    },
  },
  camera: {
    usage:
      'camera <x> <y> [zoom] [seconds]: glide the view so canvas point x, y is centered, zoomed (1 is the whole canvas)',
    run: ({ scene, at, args }) => {
      if (!scene.has('stage')) throw bad('{camera} needs a "stage" group in the scene.');
      const zoom = num(args[2], 'zoom', 1);
      if (!(zoom > 0.2 && zoom <= 4)) throw bad('{camera} zoom must be between 0.2 and 4.');
      const seconds = num(args[3], 'seconds', 1.2);
      const w = scene.ir.width;
      const h = scene.ir.height;
      const x = num(args[0], 'x', w / 2);
      const y = num(args[1], 'y', h / 2);
      const ease = 'cubic-in-out';
      return [
        { op: 'animate', at, id: 'stage', prop: 'x', to: w / 2 - zoom * x, duration: seconds, easing: ease },
        { op: 'animate', at, id: 'stage', prop: 'y', to: h / 2 - zoom * y, duration: seconds, easing: ease },
        { op: 'animate', at, id: 'stage', prop: 'scale', to: zoom, duration: seconds, easing: ease },
      ];
    },
  },
  fade: {
    usage: 'fade <id> <opacity> [seconds]: dim or restore a node (0 hidden, 1 full)',
    run: ({ scene, at, args }) => [
      {
        op: 'animate',
        at,
        id: existing(scene, args[0], 'fade'),
        prop: 'opacity',
        to: Math.max(0, Math.min(1, num(args[1], 'opacity'))),
        duration: num(args[2], 'seconds', 0.4),
        easing: 'cubic-in-out',
      },
    ],
  },
};
