/**
 * P7: required relations hold within epsilon, and safe-zone nodes stay
 * inside or are reported. Random relation sets over rects and rows of rects
 * (whose children are relation targets too), with random sizes, raw
 * positions, strengths, margins, aspects and flags. Also checked: every
 * relation reported unsatisfiable really fails, raw positions and fixed
 * sizes hold, overlaps left among avoid nodes are all reported, and the
 * drawn rects sit exactly on the reported boxes. Runs under the purity guard.
 */
import { composition, group, type NodeSpec, prepare, type RectOp, rect } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import fc from 'fast-check';
import { describe, it } from 'vitest';
import { checkProperty } from '../../core/test/property.ts';
import { type LayoutReport, type LayoutSolutionWithReport, row } from './index.ts';
import type { Box } from './report.ts';
import { RELATION_KINDS, type RelationKind, STRENGTHS, type Strength } from './spec.ts';

const W = 1000;
const H = 800;
const SAFE = { x: 100, y: 80, width: 800, height: 640 };
const EPS = 1e-3;

type Rel = { kind: RelationKind; to: string; margin: number; strength: Strength; edge?: string };
type Item = {
  id: string;
  width: number | null;
  height: number | null;
  x: number | null;
  y: number | null;
  rels: Rel[];
  aspect: number | null;
  safe: boolean;
  avoid: boolean;
  /** Children of a row container; empty for a plain rect. */
  kids: { id: string; width: number | null; height: number }[];
};

const size = fc.option(fc.integer({ min: 20, max: 320 }), { nil: null, freq: 2 });
const strength = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Strength>('required') },
  { weight: 1, arbitrary: fc.constantFrom<Strength>(...STRENGTHS) },
);

/** One node's shape; targets are filled in once every id is known. */
const shape = fc.record({
  width: size,
  height: size,
  x: fc.option(fc.integer({ min: 0, max: W }), { nil: null, freq: 8 }),
  y: fc.option(fc.integer({ min: 0, max: H }), { nil: null, freq: 8 }),
  rels: fc.uniqueArray(
    fc.record({
      kind: fc.constantFrom(...RELATION_KINDS),
      target: fc.nat(),
      margin: fc.integer({ min: -20, max: 40 }),
      strength,
      edge: fc.nat({ max: 3 }),
    }),
    { maxLength: 4, selector: (r) => r.kind },
  ),
  aspect: fc.option(fc.constantFrom(0.5, 1, 4 / 3, 16 / 9), { nil: null, freq: 8 }),
  safe: fc.boolean(),
  avoid: fc.boolean(),
  kids: fc.option(
    fc.array(fc.record({ width: size, height: fc.integer({ min: 10, max: 120 }) }), { minLength: 1, maxLength: 3 }),
    {
      nil: null,
      freq: 3,
    },
  ),
});

const EDGES_X = ['left', 'center', 'right', 'stretch'];
const EDGES_Y = ['top', 'center', 'bottom', 'stretch'];

const items = fc.array(shape, { minLength: 2, maxLength: 7 }).map((shapes): Item[] => {
  const ids: string[] = [];
  shapes.forEach((s, i) => {
    ids.push(`n${i}`);
    for (let k = 0; k < (s.kids?.length ?? 0); k++) ids.push(`n${i}k${k}`);
  });
  return shapes.map((s, i) => {
    const id = `n${i}`;
    const own = new Set([id, ...(s.kids ?? []).map((_, k) => `n${i}k${k}`)]);
    const targets = [...ids.filter((t) => !own.has(t)), 'frame', 'safe', 'parent'];
    return {
      id,
      width: s.kids === null ? s.width : null,
      height: s.kids === null ? s.height : null,
      x: s.x,
      y: s.y,
      rels: s.rels.map((r) => ({
        kind: r.kind,
        to: targets[r.target % targets.length] as string,
        margin: r.margin,
        strength: r.strength,
        ...(r.kind === 'alignX' ? { edge: EDGES_X[r.edge] } : r.kind === 'alignY' ? { edge: EDGES_Y[r.edge] } : {}),
      })),
      aspect: s.kids === null ? s.aspect : null,
      safe: s.safe,
      avoid: s.avoid,
      kids: (s.kids ?? []).map((k, n) => ({ id: `n${i}k${n}`, width: k.width, height: k.height })),
    };
  });
});

function build(list: Item[]) {
  const children: NodeSpec[] = list.map((it) => {
    // margin 0 changes nothing, but makes every node take part even without relations.
    const layout: Record<string, unknown> = { margin: 0 };
    for (const r of it.rels) {
      layout[r.kind] = {
        to: r.to,
        margin: r.margin,
        strength: r.strength,
        ...(r.edge === undefined ? {} : { edge: r.edge }),
      };
    }
    if (it.aspect !== null) layout.aspect = it.aspect;
    if (it.safe) layout.safe = true;
    if (it.avoid) layout.avoid = true;
    const common = {
      id: it.id,
      layout: layout as never,
      ...(it.x === null ? {} : { x: it.x }),
      ...(it.y === null ? {} : { y: it.y }),
    };
    if (it.kids.length > 0) {
      return row({
        ...common,
        gap: 6,
        padding: 4,
        children: it.kids.map((k) =>
          rect({ id: k.id, height: k.height, fill: '#fff', ...(k.width === null ? {} : { width: k.width }) }),
        ),
      });
    }
    return rect({
      ...common,
      fill: '#fff',
      ...(it.width === null ? {} : { width: it.width }),
      ...(it.height === null ? {} : { height: it.height }),
    });
  });
  return composition({
    id: 'p7',
    width: W,
    height: H,
    fps: 10,
    duration: 1,
    root: group({ id: 'root', layout: { safeZone: SAFE }, children }),
  });
}

const FRAME: Box = { x: 0, y: 0, width: W, height: H };

/** How far a relation is from holding (0 when it holds). */
function residual(kind: RelationKind | 'aspect', r: Rel | null, a: Box, b: Box, ratio = 1): number {
  const m = r?.margin ?? 0;
  const R = (x: Box) => x.x + x.width;
  const B = (x: Box) => x.y + x.height;
  const cx = (x: Box) => x.x + x.width / 2;
  const cy = (x: Box) => x.y + x.height / 2;
  switch (kind) {
    case 'below':
      return Math.abs(a.y - (B(b) + m));
    case 'above':
      return Math.abs(B(a) - (b.y - m));
    case 'leftOf':
      return Math.abs(R(a) - (b.x - m));
    case 'rightOf':
      return Math.abs(a.x - (R(b) + m));
    case 'alignX': {
      const e = r?.edge;
      if (e === 'left') return Math.abs(a.x - (b.x + m));
      if (e === 'right') return Math.abs(R(a) - (R(b) - m));
      if (e === 'stretch') return Math.max(Math.abs(a.x - (b.x + m)), Math.abs(R(a) - (R(b) - m)));
      return Math.abs(cx(a) - (cx(b) + m));
    }
    case 'alignY': {
      const e = r?.edge;
      if (e === 'top') return Math.abs(a.y - (b.y + m));
      if (e === 'bottom') return Math.abs(B(a) - (B(b) - m));
      if (e === 'stretch') return Math.max(Math.abs(a.y - (b.y + m)), Math.abs(B(a) - (B(b) - m)));
      return Math.abs(cy(a) - (cy(b) + m));
    }
    case 'centerIn':
      return Math.max(Math.abs(cx(a) - cx(b)), Math.abs(cy(a) - cy(b)));
    case 'inside':
      return Math.max(0, b.x + m - a.x, R(a) - (R(b) - m), b.y + m - a.y, B(a) - (B(b) - m));
    case 'aspect':
      return Math.abs(a.width - ratio * a.height);
  }
}

const inside = (a: Box, z: Box) =>
  a.x >= z.x - EPS &&
  a.y >= z.y - EPS &&
  a.x + a.width <= z.x + z.width + EPS &&
  a.y + a.height <= z.y + z.height + EPS;

function solve(list: Item[]): { report: LayoutReport; ops: RectOp[] } {
  const p = prepare(build(list));
  return withPurityGuard(() => {
    const solution = p.layoutAt(0) as LayoutSolutionWithReport;
    const ops = p.evaluate(0).ops.filter((o): o is RectOp => o.op === 'rect');
    return { report: solution.report, ops };
  });
}

function fail(message: string, report: LayoutReport): never {
  throw new Error(`${message}\nboxes ${JSON.stringify(report.boxes)}\nunsat ${JSON.stringify(report.unsatisfiable)}`);
}

function checkP7(list: Item[]): void {
  const { report, ops } = solve(list);
  const boxOf = (id: string): Box =>
    id === 'frame' || id === 'parent' ? FRAME : id === 'safe' ? SAFE : (report.boxes[id] as Box);
  const unsat = new Set(report.unsatisfiable.map((u) => `${u.node}.${u.relation}`));
  for (const it of list) {
    const a = boxOf(it.id);
    for (const r of it.rels) {
      const res = residual(r.kind, r, a, boxOf(r.to));
      const key = `${it.id}.${r.kind}`;
      if (r.strength === 'required' && !unsat.has(key) && res > EPS) fail(`${key} -> ${r.to} is off by ${res}`, report);
      if (unsat.has(key) && res <= EPS) fail(`${key} was reported unsatisfiable but holds`, report);
    }
    if (it.aspect !== null) {
      const res = residual('aspect', null, a, a, it.aspect);
      if (!unsat.has(`${it.id}.aspect`) && res > EPS) fail(`${it.id}.aspect is off by ${res}`, report);
    }
    if (it.x !== null && Math.abs(a.x + a.width / 2 - it.x) > EPS) fail(`${it.id} left its raw x`, report);
    if (it.y !== null && Math.abs(a.y + a.height / 2 - it.y) > EPS) fail(`${it.id} left its raw y`, report);
    if (it.width !== null && Math.abs(a.width - it.width) > EPS) fail(`${it.id} lost its width`, report);
    if (it.height !== null && Math.abs(a.height - it.height) > EPS) fail(`${it.id} lost its height`, report);
    if (it.safe && !inside(a, SAFE) && !report.outside.some((o) => o.node === it.id)) {
      fail(`${it.id} is outside the safe zone and not reported`, report);
    }
  }
  const avoiders = list.filter((it) => it.avoid);
  for (let i = 0; i < avoiders.length; i++) {
    for (let j = i + 1; j < avoiders.length; j++) {
      const p = boxOf((avoiders[i] as Item).id);
      const q = boxOf((avoiders[j] as Item).id);
      const ox = Math.min(p.x + p.width, q.x + q.width) - Math.max(p.x, q.x);
      const oy = Math.min(p.y + p.height, q.y + q.height) - Math.max(p.y, q.y);
      const listed = report.overlaps.some(
        (o) =>
          (o.a === avoiders[i]?.id && o.b === avoiders[j]?.id) || (o.b === avoiders[i]?.id && o.a === avoiders[j]?.id),
      );
      if (ox > 0.02 && oy > 0.02 && !listed)
        fail(`${avoiders[i]?.id} and ${avoiders[j]?.id} overlap, unreported`, report);
    }
  }
  for (const op of ops) {
    const b = report.boxes[op.id] as Box;
    const drawn = {
      x: op.matrix[4] + op.rect.x,
      y: op.matrix[5] + op.rect.y,
      width: op.rect.width,
      height: op.rect.height,
    };
    if (
      Object.keys(b).some(
        (k) =>
          Math.abs(((b as Record<string, number>)[k] as number) - ((drawn as Record<string, number>)[k] as number)) >
          EPS,
      )
    ) {
      fail(`${op.id} is drawn at ${JSON.stringify(drawn)}, not at its box`, report);
    }
  }
}

/** Satisfiable by construction: each node relates to earlier ones at most once per axis, with no stretch. */
const trees = fc
  .array(
    fc.record({
      width: size,
      height: size,
      v: fc.option(
        fc.record({
          kind: fc.constantFrom<RelationKind>('below', 'above', 'alignY'),
          target: fc.nat(),
          margin: fc.integer({ min: 0, max: 40 }),
          edge: fc.nat({ max: 2 }),
        }),
        { nil: null },
      ),
      h: fc.option(
        fc.record({
          kind: fc.constantFrom<RelationKind>('leftOf', 'rightOf', 'alignX'),
          target: fc.nat(),
          margin: fc.integer({ min: 0, max: 40 }),
          edge: fc.nat({ max: 2 }),
        }),
        { nil: null },
      ),
    }),
    { minLength: 1, maxLength: 8 },
  )
  .map((shapes): Item[] =>
    shapes.map((s, i) => {
      const rel = (r: typeof s.v, edges: string[]): Rel[] =>
        r === null || i === 0
          ? []
          : [
              {
                kind: r.kind,
                to: `n${r.target % i}`,
                margin: r.margin,
                strength: 'required',
                ...(r.kind.startsWith('align') ? { edge: edges[r.edge] } : {}),
              },
            ];
      return {
        id: `n${i}`,
        width: s.width,
        height: s.height,
        x: i === 0 ? 500 : null,
        y: i === 0 ? 400 : null,
        rels: [...rel(s.v, EDGES_Y), ...rel(s.h, EDGES_X)],
        aspect: null,
        safe: false,
        avoid: false,
        kids: [],
      };
    }),
  );

describe('P7: relations and safe zones', () => {
  it('required relations hold within epsilon, and safe nodes stay inside or are reported', () => {
    checkProperty(
      fc.property(items, (list) => checkP7(list)),
      { numRuns: 300 },
    );
  });

  it('satisfiable relation trees report nothing unsatisfiable and hold exactly', () => {
    checkProperty(
      fc.property(trees, (list) => {
        const { report } = solve(list);
        if (report.unsatisfiable.length > 0) fail('a satisfiable set was reported unsatisfiable', report);
        checkP7(list);
      }),
      { numRuns: 200 },
    );
  });
});
