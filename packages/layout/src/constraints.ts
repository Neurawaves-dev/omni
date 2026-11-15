/**
 * Relations as kiwi.js (Cassowary) constraints. Boxes are linear
 * expressions: free nodes have four variables (left, top, width, height);
 * nodes inside a container are their flow root's variables plus the offsets
 * Yoga gave them; targets and special boxes are constants or follow their
 * ancestors. A solver wrapper keeps the constraints it accepted, so a
 * required constraint that turns out unsatisfiable is rejected cleanly.
 */
import * as kiwi from 'kiwi.js';
import type { Relation, Strength } from './spec.ts';

export type Expr = kiwi.Expression;

export type BoxExpr = { left: Expr; top: Expr; width: Expr; height: Expr };

/** Internal strengths around the four user strengths (required 1001001000, strong 1e6, medium 1e3, weak 1). */
export const STRENGTH: Readonly<Record<Strength, number>> = Object.freeze({
  required: kiwi.Strength.required,
  strong: kiwi.Strength.strong,
  medium: kiwi.Strength.medium,
  weak: kiwi.Strength.weak,
});
/** Natural sizes yield only to required relations. */
export const SIZE = kiwi.Strength.create(10, 0, 0);
/** Text heights come from their lines, so slack goes to boxes and containers before text. */
export const TEXT_HEIGHT = kiwi.Strength.create(100, 0, 0);
/** A safe zone that cannot hold exactly still pulls the node in, by moving things, never by resizing them. */
export const SAFE_SOFT = kiwi.Strength.create(5, 0, 0);
/** Collision separations beat strong relations but never sizes, the safe zone or required relations. */
export const AVOID = kiwi.Strength.create(2, 0, 0);
/** Where a node with nothing else placing it sits: centered in its parent's box or the frame. */
export const DEFAULT = kiwi.Strength.create(0, 0, 0.1);

export const expr = (...args: (number | kiwi.Variable | Expr | [number, kiwi.Variable])[]): Expr =>
  new kiwi.Expression(...args);

export const constBox = (b: { x: number; y: number; width: number; height: number }): BoxExpr => ({
  left: expr(b.x),
  top: expr(b.y),
  width: expr(b.width),
  height: expr(b.height),
});

export const right = (b: BoxExpr): Expr => b.left.plus(b.width);
export const bottom = (b: BoxExpr): Expr => b.top.plus(b.height);
export const centerX = (b: BoxExpr): Expr => b.left.plus(b.width.multiply(0.5));
export const centerY = (b: BoxExpr): Expr => b.top.plus(b.height.multiply(0.5));

const eq = (a: Expr, b: Expr, s: number) => new kiwi.Constraint(a, kiwi.Operator.Eq, b, s);
const ge = (a: Expr, b: Expr, s: number) => new kiwi.Constraint(a, kiwi.Operator.Ge, b, s);
const le = (a: Expr, b: Expr, s: number) => new kiwi.Constraint(a, kiwi.Operator.Le, b, s);

export { eq, ge, le };

/** The constraints of one relation from box `a` to box `b`. */
export function relationConstraints(r: Relation, a: BoxExpr, b: BoxExpr, strength: number): kiwi.Constraint[] {
  const m = r.margin;
  switch (r.kind) {
    case 'below':
      return [eq(a.top, bottom(b).plus(m), strength)];
    case 'above':
      return [eq(bottom(a), b.top.minus(m), strength)];
    case 'leftOf':
      return [eq(right(a), b.left.minus(m), strength)];
    case 'rightOf':
      return [eq(a.left, right(b).plus(m), strength)];
    case 'alignX':
      if (r.edge === 'left') return [eq(a.left, b.left.plus(m), strength)];
      if (r.edge === 'right') return [eq(right(a), right(b).minus(m), strength)];
      if (r.edge === 'stretch')
        return [eq(a.left, b.left.plus(m), strength), eq(right(a), right(b).minus(m), strength)];
      return [eq(centerX(a), centerX(b).plus(m), strength)];
    case 'alignY':
      if (r.edge === 'top') return [eq(a.top, b.top.plus(m), strength)];
      if (r.edge === 'bottom') return [eq(bottom(a), bottom(b).minus(m), strength)];
      if (r.edge === 'stretch')
        return [eq(a.top, b.top.plus(m), strength), eq(bottom(a), bottom(b).minus(m), strength)];
      return [eq(centerY(a), centerY(b).plus(m), strength)];
    case 'centerIn':
      return [eq(centerX(a), centerX(b), strength), eq(centerY(a), centerY(b), strength)];
    case 'inside':
      return insideConstraints(a, b, m, strength);
  }
}

export function insideConstraints(a: BoxExpr, b: BoxExpr, m: number, strength: number): kiwi.Constraint[] {
  return [
    ge(a.left, b.left.plus(m), strength),
    le(right(a), right(b).minus(m), strength),
    ge(a.top, b.top.plus(m), strength),
    le(bottom(a), bottom(b).minus(m), strength),
  ];
}

/**
 * A kiwi solver that remembers what it accepted. kiwi.js can leave its
 * tableau changed when it rejects a required constraint, so a rejection
 * rebuilds the solver from the accepted constraints.
 */
export class Solver {
  #solver = new kiwi.Solver();
  readonly #accepted: kiwi.Constraint[] = [];

  /** Add constraints as one group; false (and nothing added) when a required one cannot hold. */
  add(group: readonly kiwi.Constraint[]): boolean {
    try {
      for (const c of group) this.#solver.addConstraint(c);
    } catch (error) {
      if (!(error instanceof Error) || !/unsatisfiable/.test(error.message)) throw error;
      this.#solver = new kiwi.Solver();
      for (const c of this.#accepted) this.#solver.addConstraint(c);
      return false;
    }
    this.#accepted.push(...group);
    return true;
  }

  update(): void {
    this.#solver.updateVariables();
  }
}

export const variable = (name: string): kiwi.Variable => new kiwi.Variable(name);
