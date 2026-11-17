/**
 * Path booleans through CanvasKit's `Path.op` (Skia's PathOps): union,
 * intersect, difference (a minus b), xor and reverse-difference (b minus a).
 * The `path.bool` node applies one to two animatable paths, so shapes can
 * merge, punch holes and cut each other while they move.
 */
import {
  type EmitContext,
  enumOf,
  type FillRule,
  type NodeTypeDef,
  PATH_DATA,
  type Paint,
  type PathOp as PathOpFrame,
  strokeOf,
} from '@omni/core';
import { type CanvasKit, loadedCanvasKit } from '@omni/render';
import type { PathOp as CkPathOp } from 'canvaskit-wasm';
import { vectorError } from '../errors.ts';

export const PATH_OPS = ['union', 'intersect', 'difference', 'xor', 'reverse-difference'] as const;
export type PathOpName = (typeof PATH_OPS)[number];

const cache = new Map<string, string>();

function compute(ck: CanvasKit, op: PathOpName, a: string, b: string): string {
  const one = ck.Path.MakeFromSVGString(a);
  const two = ck.Path.MakeFromSVGString(b);
  try {
    if (one === null || two === null) {
      throw vectorError(
        'OMNI_VECTOR_BAD_PATH',
        `The ${one === null ? 'first' : 'second'} path of a boolean does not parse.`,
      );
    }
    const run = (x: typeof one, y: typeof two, kind: CkPathOp) => {
      const out = ck.Path.MakeFromOp(x, y, kind);
      if (out === null) {
        throw vectorError('OMNI_VECTOR_BAD_OP', `CanvasKit could not compute the ${op} of the two paths.`);
      }
      return out;
    };
    if (op === 'xor') {
      // Skia's XOR is even-odd; (a - b) + (b - a) is the same region with winding fills.
      const left = run(one, two, ck.PathOp.Difference);
      const right = run(two, one, ck.PathOp.Difference);
      const both = run(left, right, ck.PathOp.Union);
      const d = both.toSVGString();
      for (const path of [left, right, both]) path.delete();
      return d;
    }
    const kind = {
      union: ck.PathOp.Union,
      intersect: ck.PathOp.Intersect,
      difference: ck.PathOp.Difference,
      'reverse-difference': ck.PathOp.ReverseDifference,
    }[op];
    const result = run(one, two, kind);
    const d = result.toSVGString();
    result.delete();
    return d;
  } finally {
    one?.delete();
    two?.delete();
  }
}

/** The boolean combination of two paths as path data (nonzero fill). Needs CanvasKit loaded (the renderers load it). */
export function pathOp(op: PathOpName, a: string, b: string, ck: CanvasKit | undefined = loadedCanvasKit()): string {
  if (ck === undefined) throw vectorError('OMNI_VECTOR_NO_CANVASKIT', 'pathOp needs CanvasKit; it is not loaded yet.');
  const key = `${op}\u0000${a}\u0000${b}`;
  const known = cache.get(key);
  if (known !== undefined) return known;
  const d = compute(ck, op, a, b);
  cache.set(key, d);
  if (cache.size > 256) cache.delete(cache.keys().next().value as string);
  return d;
}

/** The `path.bool` node. Its props mirror `path`'s, with `a`, `b` and `op` in place of `d`. */
export function pathBoolNode(pathType: NodeTypeDef): NodeTypeDef {
  const props: NodeTypeDef['props'] = { ...pathType.props };
  delete props.d;
  return {
    type: 'path.bool',
    ...(pathType.themeDefaults === undefined ? {} : { themeDefaults: pathType.themeDefaults }),
    doc: 'A path boolean: `op` of the paths a and b (union, intersect, difference = a minus b, xor, reverse-difference = b minus a), drawn like a path. Both paths animate (and morph) as usual.',
    props: {
      a: { type: PATH_DATA, default: '', doc: 'The first path (SVG path data).' },
      b: { type: PATH_DATA, default: '', doc: 'The second path.' },
      op: { type: enumOf(...PATH_OPS), default: 'union' },
      ...props,
    },
    emit: (ctx: EmitContext): PathOpFrame | null => {
      const p = ctx.props;
      const fill = p.fill as Paint | null;
      const stroke = strokeOf(p);
      const a = p.a as string;
      const b = p.b as string;
      if (fill === null && stroke === null) return null;
      if (a.trim() === '' && b.trim() === '') return null;
      const op = p.op as PathOpName;
      // An empty operand: union and xor give the other path, intersect and difference-from-empty give nothing.
      const d = a.trim() === '' || b.trim() === '' ? emptyCase(op, a, b) : pathOp(op, a, b);
      if (d === '') return null;
      return {
        op: 'path',
        id: ctx.id,
        matrix: ctx.matrix,
        opacity: ctx.opacity,
        blend: ctx.blend,
        d,
        fillRule: p.fillRule as FillRule,
        fill,
        stroke,
      };
    },
  };
}

function emptyCase(op: PathOpName, a: string, b: string): string {
  const aEmpty = a.trim() === '';
  switch (op) {
    case 'union':
    case 'xor':
      return aEmpty ? b : a;
    case 'difference':
      return aEmpty ? '' : a;
    case 'reverse-difference':
      return aEmpty ? b : '';
    case 'intersect':
      return '';
  }
}
