/** Test helpers: small compositions and readers for laid-out boxes. */
import { type Composition, composition, group, type NodeSpec, prepare, type RectOp } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import type { LayoutReport, LayoutSolutionWithReport } from '../src/index.ts';

export type Scene = { ir: Composition; at(t?: number): LayoutReport; ops(t?: number): RectOp[] };

/** A 1000x800 composition at 10 fps whose root may set a safe zone. */
export function scene(
  children: NodeSpec[],
  options: { safeZone?: unknown; width?: number; height?: number } = {},
): Scene {
  const ir = composition({
    id: 'test',
    width: options.width ?? 1000,
    height: options.height ?? 800,
    fps: 10,
    duration: 2,
    root: group({
      id: 'root',
      ...(options.safeZone === undefined ? {} : { layout: { safeZone: options.safeZone as never } }),
      children,
    }),
  });
  const prepared = prepare(ir);
  return {
    ir,
    at: (t = 0) =>
      withPurityGuard(() => (prepared.layoutAt(t) as LayoutSolutionWithReport | null)?.report) as LayoutReport,
    ops: (t = 0) => withPurityGuard(() => prepared.evaluate(t)).ops.filter((o): o is RectOp => o.op === 'rect'),
  };
}

/** A rect's box in canvas space from its op (no rotation or scale in these tests). */
export function opBox(op: RectOp): { x: number; y: number; width: number; height: number } {
  return { x: op.matrix[4] + op.rect.x, y: op.matrix[5] + op.rect.y, width: op.rect.width, height: op.rect.height };
}

export const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;
