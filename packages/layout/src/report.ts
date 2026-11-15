/**
 * The layout report of one frame: every laid-out box, and what checks (T17)
 * need to flag: overlaps left after the collision pass, nodes clamped into
 * the safe zone or stuck outside it, and required relations that could not
 * hold. Issues carry OMNI_LAYOUT_* codes with hints and doc anchors.
 */
import { errorDocAnchor, type Rect } from '@omni/core';
import { LAYOUT_ERRORS, type LayoutErrorCode } from './errors.ts';
import type { RelationKind, Strength } from './spec.ts';

export type Box = Rect;

export type LayoutIssue = {
  code: LayoutErrorCode;
  severity: 'error' | 'warning' | 'info';
  nodeId: string;
  message: string;
  hint: string;
  docAnchor: string;
  path: string;
  /** The other node of an overlap. */
  otherId?: string;
};

export type Overlap = { a: string; b: string; area: number };
export type Clamped = { node: string; from: Box; to: Box };
export type Outside = { node: string; box: Box };
export type Unsatisfiable = {
  node: string;
  relation: RelationKind | 'aspect';
  target: string | null;
  strength: Strength;
  path: string;
};

export type LayoutReport = {
  t: number;
  frame: number;
  safeZone: Box;
  /** Every laid-out node's box in canvas pixels (rotation and scale ignored), and every relation target's. */
  boxes: Record<string, Box>;
  /** Pairs of shown `avoid` nodes that still overlap. */
  overlaps: Overlap[];
  /** `safe` nodes the safe zone moved or resized. */
  clamped: Clamped[];
  /** `safe` nodes that could not fit inside the safe zone. */
  outside: Outside[];
  /** Required relations that conflicted with others and were applied as strong. */
  unsatisfiable: Unsatisfiable[];
  /** Sizes had not settled after the last round of re-measuring. */
  unstable: boolean;
  issues: LayoutIssue[];
};

function issue(
  code: LayoutErrorCode,
  severity: LayoutIssue['severity'],
  nodeId: string,
  message: string,
  path: string,
  otherId?: string,
): LayoutIssue {
  return {
    code,
    severity,
    nodeId,
    message,
    hint: LAYOUT_ERRORS[code].hint,
    docAnchor: errorDocAnchor(code),
    path,
    ...(otherId === undefined ? {} : { otherId }),
  };
}

const show = (b: Box): string => `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`;

/** The issues of a report, in a stable order: unsatisfiable, outside, overlaps, clamped, unstable. */
export function reportIssues(r: Omit<LayoutReport, 'issues'>, rootId: string): LayoutIssue[] {
  const out: LayoutIssue[] = [];
  for (const u of r.unsatisfiable) {
    const what = u.target === null ? u.relation : `${u.relation} "${u.target}"`;
    out.push(
      issue(
        'OMNI_LAYOUT_UNSATISFIABLE',
        'error',
        u.node,
        `"${u.node}": ${what} cannot hold with the other required relations.`,
        u.path,
      ),
    );
  }
  for (const o of r.outside) {
    out.push(
      issue(
        'OMNI_LAYOUT_UNSAFE',
        'error',
        o.node,
        `"${o.node}" (${show(o.box)}) does not fit inside the safe zone (${show(r.safeZone)}).`,
        `nodes.${o.node}.layout.safe`,
      ),
    );
  }
  for (const o of r.overlaps) {
    out.push(
      issue(
        'OMNI_LAYOUT_OVERLAP',
        'error',
        o.a,
        `"${o.a}" and "${o.b}" overlap by ${o.area.toFixed(1)} px² after the collision pass.`,
        `nodes.${o.a}.layout.avoid`,
        o.b,
      ),
    );
  }
  for (const c of r.clamped) {
    out.push(
      issue(
        'OMNI_LAYOUT_CLAMPED',
        'info',
        c.node,
        `"${c.node}" was moved from ${show(c.from)} to ${show(c.to)} to stay inside the safe zone.`,
        `nodes.${c.node}.layout.safe`,
      ),
    );
  }
  if (r.unstable) {
    out.push(
      issue('OMNI_LAYOUT_UNSTABLE', 'warning', rootId, 'Layout sizes did not settle in 4 rounds.', `nodes.${rootId}`),
    );
  }
  return out;
}
