/**
 * Drawers for `custom` ops. A package that registers a node type whose emit
 * returns `{ op: 'custom', kind, data }` registers a drawer for that kind here
 * (text, math, Lottie, ...). Drawers must be pure functions of the op and the
 * resources they were given: no clock, no randomness, no I/O.
 */
import type { BlendMode, CustomOp, Rect } from '@omni/core';
import type { DrawEnv } from './env.ts';

/** What a custom drawer applies itself: `alpha` and `blend` are 1 and "normal" when the executor already wraps the draw in a layer. */
export type CustomDrawStyle = { alpha: number; blend: BlendMode };

export type CustomDrawer = {
  kind: string;
  /** Draw the op in its local space: the canvas matrix is already the op's world matrix (times the device base). */
  draw(env: DrawEnv, op: CustomOp, style: CustomDrawStyle): void;
  /**
   * "layer" (default): when the op has opacity below 1 or a blend mode, the
   * executor draws it into a layer and composites that. "self": the drawer
   * applies style.alpha and style.blend itself, which is cheaper for drawers
   * that paint with one paint.
   */
  composite?: 'layer' | 'self';
  /** Local-space bounds, used to size layers and estimate cost. Null or absent means the whole canvas. */
  bounds?(op: CustomOp): Rect | null;
};

export class CustomDrawerRegistry {
  readonly #drawers = new Map<string, CustomDrawer>();

  register(drawer: CustomDrawer): void {
    const existing = this.#drawers.get(drawer.kind);
    if (existing !== undefined && existing !== drawer) {
      throw new Error(`A custom drawer for kind "${drawer.kind}" is already registered.`);
    }
    this.#drawers.set(drawer.kind, drawer);
  }

  get(kind: string): CustomDrawer | undefined {
    return this.#drawers.get(kind);
  }

  kinds(): string[] {
    return [...this.#drawers.keys()].sort();
  }
}

/** The registry renderers use unless given another one. */
export const defaultCustomDrawers = new CustomDrawerRegistry();

/** Register a drawer for a custom op kind in the default registry. */
export function registerCustomDrawer(drawer: CustomDrawer): void {
  defaultCustomDrawers.register(drawer);
}
