/**
 * Layout reports for checks and tools: solve one frame (or many) of a
 * composition and return its boxes and problems, without drawing.
 */
import { type Composition, type FrameInputs, type PrepareOptions, prepare } from '@omni/core';
import type { LayoutSolutionWithReport } from './pass.ts';
import type { LayoutIssue, LayoutReport } from './report.ts';

/** The layout report at a frame index, or null when the composition uses no layout. Text needs textReady(). */
export function layoutReport(
  ir: Composition,
  frame: number,
  options: PrepareOptions & FrameInputs = {},
): LayoutReport | null {
  const t = (frame * ir.fps.den) / ir.fps.num;
  const solution = prepare(ir, options).layoutAt(t, options) as LayoutSolutionWithReport | null;
  return solution?.report ?? null;
}

/**
 * Issues across frames (default: every frame), each kept once per code,
 * node and other node, with the first frame it appears in.
 */
export function layoutIssues(
  ir: Composition,
  frames?: readonly number[],
  options: PrepareOptions & FrameInputs = {},
): (LayoutIssue & { frame: number })[] {
  const prepared = prepare(ir, options);
  const list = frames ?? Array.from({ length: ir.durationFrames }, (_, i) => i);
  const seen = new Map<string, LayoutIssue & { frame: number }>();
  for (const frame of list) {
    const t = (frame * ir.fps.den) / ir.fps.num;
    const solution = prepared.layoutAt(t, options) as LayoutSolutionWithReport | null;
    if (solution === null) return [];
    for (const issue of solution.report.issues) {
      const key = `${issue.code}|${issue.nodeId}|${issue.otherId ?? ''}|${issue.path}`;
      if (!seen.has(key)) seen.set(key, { ...issue, frame });
    }
  }
  return [...seen.values()];
}
