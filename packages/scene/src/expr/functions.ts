/**
 * The whitelist: the only functions and variables an expression can name.
 * Each lookup goes through a Map built here, never through an object's
 * properties, so names such as "constructor" or "__proto__" are simply
 * unknown. Functions get copied values and return new values.
 */
import {
  compileEasing,
  type EasingFn,
  type EasingName,
  type ExprContext,
  mixColor,
  parseColor,
  type Rng,
} from '@omni/core';
import { noise1, noise2, wiggle } from './noise.ts';
import { fromHost, kindOf, Opaque, type Value } from './values.ts';

/** Per-evaluation state: the context and the streams drawn from it. */
export type Env = {
  ctx: ExprContext;
  /** The node and prop's 32-bit noise seed, drawn once from rng(seed, nodeId, prop). */
  noiseSeed: () => number;
};

/** Raised by functions; the interpreter adds the expression, path and column. */
export class TypeFault extends Error {}

export type FnDef = {
  min: number;
  max: number;
  /** One line for docs and errors, for example "lerp(a, b, u)". */
  sig: string;
  call: (args: readonly Value[], env: Env) => Value;
};

const fault = (message: string): never => {
  throw new TypeFault(message);
};

export function num(v: Value, what: string): number {
  if (typeof v !== 'number') fault(`${what} must be a number, got ${kindOf(v)}`);
  return v as number;
}

function text(v: Value, what: string): string {
  if (typeof v !== 'string') fault(`${what} must be text, got ${kindOf(v)}`);
  return v as string;
}

const isList = (v: Value): v is readonly number[] => Array.isArray(v);

/** Apply a number function to a number, or to each item of a list. */
function each(name: string, fn: (x: number) => number): FnDef {
  return {
    min: 1,
    max: 1,
    sig: `${name}(x)`,
    call: ([x]) => {
      const v = x as Value;
      if (isList(v)) return Object.freeze(v.map(fn));
      return fn(num(v, `${name}(x)`));
    },
  };
}

/** Numbers or equal-length lists, element by element. */
function zip(name: string, a: Value, b: Value, fn: (x: number, y: number) => number): Value {
  if (typeof a === 'number' && typeof b === 'number') return fn(a, b);
  if (isList(a) && isList(b)) {
    if (a.length !== b.length) fault(`${name} got lists of ${a.length} and ${b.length}; they must be the same length`);
    return Object.freeze(a.map((x, i) => fn(x, b[i] as number)));
  }
  if (isList(a) && typeof b === 'number') return Object.freeze(a.map((x) => fn(x, b)));
  if (typeof a === 'number' && isList(b)) return Object.freeze(b.map((y) => fn(a, y)));
  return fault(`${name} needs numbers or lists of numbers, got ${kindOf(a)} and ${kindOf(b)}`);
}

const easings = new Map<string, EasingFn>();
function easing(name: string): EasingFn {
  let fn = easings.get(name);
  if (fn === undefined) {
    try {
      fn = compileEasing(name as EasingName);
    } catch {
      return fault(`ease() has no easing "${name}"; use a name such as "cubic-out" or "back-in-out"`);
    }
    easings.set(name, fn);
  }
  return fn;
}

function color(v: Value, what: string): [number, number, number, number] {
  try {
    return parseColor(v instanceof Opaque ? v.value : v);
  } catch {
    return fault(`${what} must be a color such as #ff8800 or [r, g, b, a], got ${kindOf(v)}`);
  }
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : Math.min(x, hi));

function minMax(name: string, pick: (a: number, b: number) => number): FnDef {
  return {
    min: 1,
    max: 16,
    sig: `${name}(a, b, ...)`,
    call: (args) => {
      const values = args.length === 1 && isList(args[0] as Value) ? (args[0] as readonly number[]) : args;
      if (values.length === 0) fault(`${name}() of an empty list`);
      let best = num(values[0] as Value, `${name}()`);
      for (let i = 1; i < values.length; i++) best = pick(best, num(values[i] as Value, `${name}()`));
      return best;
    },
  };
}

function key(v: Value, what: string): string | number {
  if (typeof v === 'number' || typeof v === 'string') return v;
  return fault(`${what} must be a number or text, got ${kindOf(v)}`);
}

const rngOf = (env: Env): Rng => env.ctx.rng;

/** Every function an expression may call. `if` is listed for arity checks; the interpreter evaluates it lazily. */
export const FUNCTIONS: ReadonlyMap<string, FnDef> = new Map<string, FnDef>([
  ['abs', each('abs', Math.abs)],
  ['sign', each('sign', Math.sign)],
  ['floor', each('floor', Math.floor)],
  ['ceil', each('ceil', Math.ceil)],
  ['sqrt', each('sqrt', Math.sqrt)],
  ['exp', each('exp', Math.exp)],
  ['log', each('log', Math.log)],
  ['sin', each('sin', Math.sin)],
  ['cos', each('cos', Math.cos)],
  ['tan', each('tan', Math.tan)],
  ['asin', each('asin', Math.asin)],
  ['acos', each('acos', Math.acos)],
  ['atan', each('atan', Math.atan)],
  ['fract', each('fract', (x) => x - Math.floor(x))],
  [
    'round',
    {
      min: 1,
      max: 2,
      sig: 'round(x, step?)',
      call: ([x, step]) => {
        if (step === undefined) {
          const v = x as Value;
          return isList(v) ? Object.freeze(v.map(Math.round)) : Math.round(num(v, 'round(x)'));
        }
        const s = num(step, 'round(x, step): step');
        if (s <= 0) fault('round(x, step): step must be > 0');
        return zip('round', x as Value, s, (a, b) => Math.round(a / b) * b);
      },
    },
  ],
  ['min', minMax('min', Math.min)],
  ['max', minMax('max', Math.max)],
  ['pow', { min: 2, max: 2, sig: 'pow(a, b)', call: ([a, b]) => zip('pow', a as Value, b as Value, Math.pow) }],
  [
    'mod',
    {
      min: 2,
      max: 2,
      sig: 'mod(a, b)',
      call: ([a, b]) => zip('mod', a as Value, b as Value, (x, y) => ((x % y) + y) % y),
    },
  ],
  [
    'atan2',
    {
      min: 2,
      max: 2,
      sig: 'atan2(y, x)',
      call: ([y, x]) => Math.atan2(num(y as Value, 'atan2(y, x): y'), num(x as Value, 'atan2(y, x): x')),
    },
  ],
  [
    'len',
    {
      min: 1,
      max: 1,
      sig: 'len(v)',
      call: ([v]) => (isList(v as Value) ? Math.hypot(...(v as number[])) : Math.abs(num(v as Value, 'len(v)'))),
    },
  ],
  [
    'get',
    {
      min: 2,
      max: 2,
      sig: 'get(list, i)',
      call: ([list, i]) => {
        if (!isList(list as Value)) fault(`get(list, i): list must be a list, got ${kindOf(list as Value)}`);
        const items = list as readonly number[];
        const index = num(i as Value, 'get(list, i): i');
        if (!Number.isInteger(index) || index < 0 || index >= items.length) {
          fault(`get(list, i): i must be a whole number from 0 to ${items.length - 1}, got ${index}`);
        }
        return items[index] as number;
      },
    },
  ],
  [
    'lerp',
    {
      min: 3,
      max: 3,
      sig: 'lerp(a, b, u)',
      call: ([a, b, u]) => {
        const k = num(u as Value, 'lerp(a, b, u): u');
        return zip('lerp', a as Value, b as Value, (x, y) => x + (y - x) * k);
      },
    },
  ],
  [
    'invlerp',
    {
      min: 3,
      max: 3,
      sig: 'invlerp(a, b, x)',
      call: ([a, b, x]) => {
        const lo = num(a as Value, 'invlerp(a, b, x): a');
        const hi = num(b as Value, 'invlerp(a, b, x): b');
        const v = num(x as Value, 'invlerp(a, b, x): x');
        return hi === lo ? 0 : (v - lo) / (hi - lo);
      },
    },
  ],
  [
    'remap',
    {
      min: 5,
      max: 5,
      sig: 'remap(x, a0, a1, b0, b1)',
      call: (args) => {
        const [x, a0, a1, b0, b1] = args.map((v, i) => num(v, `remap() argument ${i + 1}`)) as number[];
        const u = a1 === a0 ? 0 : ((x as number) - (a0 as number)) / ((a1 as number) - (a0 as number));
        return (b0 as number) + ((b1 as number) - (b0 as number)) * u;
      },
    },
  ],
  [
    'clamp',
    {
      min: 3,
      max: 3,
      sig: 'clamp(x, lo, hi)',
      call: ([x, lo, hi]) => {
        const a = num(lo as Value, 'clamp(x, lo, hi): lo');
        const b = num(hi as Value, 'clamp(x, lo, hi): hi');
        const v = x as Value;
        if (isList(v)) return Object.freeze(v.map((n) => clamp(n, a, b)));
        return clamp(num(v, 'clamp(x, lo, hi): x'), a, b);
      },
    },
  ],
  [
    'smoothstep',
    {
      min: 3,
      max: 3,
      sig: 'smoothstep(e0, e1, x)',
      call: ([e0, e1, x]) => {
        const a = num(e0 as Value, 'smoothstep: e0');
        const b = num(e1 as Value, 'smoothstep: e1');
        const u =
          a === b
            ? num(x as Value, 'smoothstep: x') < a
              ? 0
              : 1
            : clamp((num(x as Value, 'smoothstep: x') - a) / (b - a), 0, 1);
        return u * u * (3 - 2 * u);
      },
    },
  ],
  [
    'step',
    {
      min: 2,
      max: 2,
      sig: 'step(edge, x)',
      call: ([edge, x]) => (num(x as Value, 'step(edge, x): x') < num(edge as Value, 'step(edge, x): edge') ? 0 : 1),
    },
  ],
  [
    'ease',
    {
      min: 2,
      max: 2,
      sig: 'ease(name, u)',
      call: ([name, u]) =>
        easing(text(name as Value, 'ease(name, u): name'))(clamp(num(u as Value, 'ease(name, u): u'), 0, 1)),
    },
  ],
  [
    'mix',
    {
      min: 3,
      max: 3,
      sig: 'mix(color1, color2, u)',
      call: ([a, b, u]) =>
        Object.freeze(
          mixColor(
            color(a as Value, 'mix(): color1'),
            color(b as Value, 'mix(): color2'),
            clamp(num(u as Value, 'mix(): u'), 0, 1),
          ),
        ),
    },
  ],
  [
    'alpha',
    {
      min: 2,
      max: 2,
      sig: 'alpha(color, a)',
      call: ([c, a]) => {
        const [r, g, b] = color(c as Value, 'alpha(color, a): color');
        return Object.freeze([r, g, b, clamp(num(a as Value, 'alpha(color, a): a'), 0, 1)]);
      },
    },
  ],
  [
    'fixed',
    {
      min: 1,
      max: 2,
      sig: 'fixed(x, digits?)',
      call: ([x, digits]) => {
        const d = digits === undefined ? 0 : num(digits, 'fixed(x, digits): digits');
        if (!Number.isInteger(d) || d < 0 || d > 10)
          fault('fixed(x, digits): digits must be a whole number from 0 to 10');
        const v = num(x as Value, 'fixed(x, digits): x');
        const s = v.toFixed(d);
        return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
      },
    },
  ],
  [
    'rng',
    {
      min: 0,
      max: 1,
      sig: 'rng(key?)',
      call: (args, env) =>
        args.length === 0
          ? rngOf(env).next()
          : rngOf(env)
              .fork(key(args[0] as Value, 'rng(key)'))
              .next(),
    },
  ],
  [
    'noise',
    {
      min: 1,
      max: 2,
      sig: 'noise(x, y?)',
      call: (args, env) =>
        args.length === 1
          ? noise1(env.noiseSeed(), num(args[0] as Value, 'noise(x)'))
          : noise2(env.noiseSeed(), num(args[0] as Value, 'noise(x, y): x'), num(args[1] as Value, 'noise(x, y): y')),
    },
  ],
  [
    'wiggle',
    {
      min: 2,
      max: 3,
      sig: 'wiggle(frequency, amount, octaves?)',
      call: (args, env) => {
        const octaves = args[2] === undefined ? 1 : num(args[2], 'wiggle(): octaves');
        if (!Number.isInteger(octaves) || octaves < 1 || octaves > 8)
          fault('wiggle(): octaves must be a whole number from 1 to 8');
        return wiggle(
          env.noiseSeed(),
          env.ctx.t,
          num(args[0] as Value, 'wiggle(): frequency'),
          num(args[1] as Value, 'wiggle(): amount'),
          octaves,
        );
      },
    },
  ],
  [
    'anchor',
    {
      min: 1,
      max: 2,
      sig: "anchor(id, 'start' | 'end')",
      call: ([id, edge], env) => {
        const e = edge === undefined ? 'start' : text(edge, 'anchor(id, edge): edge');
        if (e !== 'start' && e !== 'end') fault(`anchor(id, edge): edge must be 'start' or 'end', got '${e}'`);
        return env.ctx.anchors.time(text(id as Value, 'anchor(id): id'), e as 'start' | 'end');
      },
    },
  ],
  [
    'prop',
    {
      min: 1,
      max: 2,
      sig: 'prop(name) or prop(node, name)',
      call: (args, env) => {
        if (args.length === 1) {
          const name = text(args[0] as Value, 'prop(name)');
          const props = env.ctx.props;
          if (!Object.hasOwn(props, name)) fault(`This node has no prop "${name}"`);
          return fromHost(props[name]);
        }
        return fromHost(
          env.ctx.prop(
            text(args[0] as Value, 'prop(node, name): node'),
            text(args[1] as Value, 'prop(node, name): name'),
          ),
        );
      },
    },
  ],
  [
    'theme',
    {
      min: 1,
      max: 2,
      sig: 'theme(token, fallback?)',
      call: (args, env) => {
        const token = text(args[0] as Value, 'theme(token)');
        const tokens = env.ctx.theme;
        if (Object.hasOwn(tokens, token)) return fromHost(tokens[token]);
        if (args.length === 2) return args[1] as Value;
        return fault(`The theme has no token "${token}"; give a fallback: theme('${token}', ...)`);
      },
    },
  ],
  ['if', { min: 3, max: 3, sig: 'if(condition, then, else)', call: () => fault('if is evaluated lazily') }],
]);

/** Variables an expression may read. */
export const VARIABLES: ReadonlyMap<string, (env: Env) => number> = new Map<string, (env: Env) => number>([
  ['t', (env) => env.ctx.t],
  ['time', (env) => env.ctx.time],
  ['frame', (env) => env.ctx.frame],
  ['fps', (env) => env.ctx.fps],
  ['duration', (env) => env.ctx.duration],
  ['width', (env) => env.ctx.width],
  ['height', (env) => env.ctx.height],
  ['PI', () => Math.PI],
  ['TAU', () => Math.PI * 2],
]);
