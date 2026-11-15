/**
 * Drawers for `custom` ops. A package that registers a node type whose emit
 * returns `{ op: 'custom', kind, data }` registers a drawer for that kind here
 * (text, math, Lottie, ...). Drawers must be pure functions of the op and the
 * resources they were given: no clock, no randomness, no I/O.
 */
import type { BlendMode, Composition, CustomOp, Rect, ScopeFx } from '@omni/core';
import type { Image } from 'canvaskit-wasm';
import type { DrawEnv } from './env.ts';
import type { Box } from './geometry.ts';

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
  prepare?: PrepareHook;
};

/**
 * Load what drawing `ir` needs, once per renderer and before any frame (outside frame code, so it may do work
 * frame code must not: CanvasKit's Skottie reads the clock while it parses an animation, for example). Errors
 * are the drawer's to report; a resource it cannot load here should fail later, when a frame needs it.
 */
export type PrepareHook = (env: DrawEnv, ir: Composition) => void;

/** What a scope drawer composites: its inputs drawn into images, all covering `box` in device pixels. */
export type ScopeInputs = {
  /**
   * One image per input, each `box` wide and high and transparent where nothing is drawn: the whole content of
   * the scope, or, for a split scope, one image per direct child in order (hidden children give empty images).
   * The renderer deletes the images after the drawer returns.
   */
  images: readonly Image[];
  box: Box;
};

/**
 * Draws a scope effect (`begin` ops with an `fx`): masks, transitions, shader effects, adjustment
 * layers. The executor opens the scope as for any `begin` (save, clip, a layer for opacity and
 * blend), draws the inputs into images, and calls `draw` to composite the result.
 */
export type ScopeDrawer = {
  kind: string;
  /**
   * The device box the result can touch, given the box the content covers (null when unknown), so
   * blurs can grow it and effects that fill the frame can return the frame. Default: the content box.
   * Null means the whole canvas.
   */
  extent?(env: DrawEnv, fx: ScopeFx, content: Box | null): Box | null;
  /** Composite the inputs onto env.canvas. The canvas matrix is the identity: draw in device pixels. */
  draw(env: DrawEnv, fx: ScopeFx, inputs: ScopeInputs): void;
  prepare?: PrepareHook;
};

export class CustomDrawerRegistry {
  readonly #drawers = new Map<string, CustomDrawer>();
  readonly #scopes = new Map<string, ScopeDrawer>();

  registerScope(drawer: ScopeDrawer): void {
    const existing = this.#scopes.get(drawer.kind);
    if (existing !== undefined && existing !== drawer) {
      throw new Error(`A scope drawer for kind "${drawer.kind}" is already registered.`);
    }
    this.#scopes.set(drawer.kind, drawer);
  }

  scope(kind: string): ScopeDrawer | undefined {
    return this.#scopes.get(kind);
  }

  scopeKinds(): string[] {
    return [...this.#scopes.keys()].sort();
  }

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

  /** Run every drawer's `prepare` for `ir`, custom drawers then scope drawers, each by kind. */
  prepare(env: DrawEnv, ir: Composition): void {
    for (const kind of this.kinds()) this.#drawers.get(kind)?.prepare?.(env, ir);
    for (const kind of this.scopeKinds()) this.#scopes.get(kind)?.prepare?.(env, ir);
  }
}

/** The registry renderers use unless given another one. */
export const defaultCustomDrawers = new CustomDrawerRegistry();

/** Register a drawer for a custom op kind in the default registry. */
export function registerCustomDrawer(drawer: CustomDrawer): void {
  defaultCustomDrawers.register(drawer);
}

/** Register a scope drawer for an fx kind in the default registry. */
export function registerScopeDrawer(drawer: ScopeDrawer): void {
  defaultCustomDrawers.registerScope(drawer);
}
