/**
 * The layout hook: how a layout package (@omni/layout) sets positions and
 * sizes during evaluation without core knowing how layout works. A pass is
 * installed in a node-type registry; `prepare` compiles it once per
 * composition, and each frame solves it at most once, the first time a prop
 * it owns is read. Owned props then come from the solution, every other prop
 * is evaluated as usual.
 */
import type { Plan, PlanNode } from './prepare.ts';

/** What a layout pass reads at one frame. */
export type LayoutReader = {
  /** Composition time in seconds, and the frame index (t * fps). */
  readonly t: number;
  readonly frame: number;
  /** A prop's value before layout: for a prop the pass owns, the node's own value (usually its default). */
  authored(node: PlanNode, name: string): unknown;
  /** The node's local time (after its time ops). */
  localTime(node: PlanNode): number;
  /** Whether the node and every ancestor are inside their windows and visible at this frame. */
  shown(node: PlanNode): boolean;
};

/** Props a pass sets at one frame, by node id. A missing prop keeps its own value. */
export type LayoutValues = ReadonlyMap<string, Readonly<Record<string, unknown>>>;

/** The result of solving one frame. Passes may add their own fields (reports); core reads only `values`. */
export type LayoutSolution = { readonly values: LayoutValues };

export type PreparedLayout = {
  /** Props the pass may set, by node id. */
  readonly owns: ReadonlyMap<string, ReadonlySet<string>>;
  /** Solve one frame. Must be pure: equal inputs give equal solutions. */
  solve(reader: LayoutReader): LayoutSolution;
};

/** A layout pass. Install one with `registry.setLayoutPass(pass)`; @omni/layout does this when imported. */
export type LayoutPass = {
  /** Compile a composition's layout once; null when nothing in it needs layout. Throws OmniError for bad specs. */
  prepare(plan: Plan): PreparedLayout | null;
};
