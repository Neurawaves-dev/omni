/**
 * A composition bound to a CanvasKit backend: evaluate a frame (or any time),
 * choose cached layers, draw, and read the pixels back. Every frame is a pure
 * function of the IR, the options and the frame index (or time): render
 * order, seeking and the layer cache's contents never change the bytes.
 * Browser-safe; the Node FrameRenderer (frame-renderer.ts) and the browser
 * renderer (browser/renderer.ts) build on it.
 */
import {
  type Color,
  type ColorInput,
  type Composition,
  type Fps,
  type FrameInputs,
  type FrameState,
  type Mat2D,
  type Prepared,
  type PrepareOptions,
  parseColor,
  prepare,
} from '@omni/core';
import type { Image } from 'canvaskit-wasm';
import type { CanvasKitBackend, RenderSurface } from './backend.ts';
import { LayerCache, type LayerCacheStats } from './cache/layer-cache.ts';
import { type LayerPlan, OpsView, planLayers, selectLayers } from './cache/layer-plan.ts';
import { type DrawStats, emptyDrawStats, type LayerUse } from './draw/executor.ts';
import { renderError } from './errors.ts';

/** Default layer cache budget per renderer (each worker has its own). */
export const DEFAULT_LAYER_CACHE_BYTES = 128 * 1024 * 1024;

export type LayerCacheOptions = {
  /** Budget for cached layer images, in bytes. Budgets never change pixels, only speed. */
  maxBytes?: number;
  /** Cache every settled subtree regardless of the cost estimate (for tests). */
  ignoreCost?: boolean;
};

/** Options every renderer takes, whatever its backend. */
export type FrameRendererCoreOptions = {
  /** Output size. Default: the composition size. Must keep the composition's aspect ratio. */
  width?: number;
  height?: number;
  /** Output frame rate. Default: the composition's. Time is in seconds, so any rate works. */
  fps?: number | Fps;
  /** Color behind the frame, or null for a transparent background. Default opaque black. */
  background?: ColorInput | null;
  /**
   * Draw settled subtrees from cached layer images (default on). Turning it
   * off draws everything directly, which can differ by antialiasing rounding.
   */
  layerCache?: false | LayerCacheOptions;
  /** Driver samples for live-bound props. */
  inputs?: FrameInputs;
  prepare?: PrepareOptions;
};

export type FrameRendererStats = {
  frames: number;
  draw: DrawStats;
  cache: LayerCacheStats | null;
};

type View = { state: FrameState; view: OpsView };

const toFps = (fps: number | Fps): Fps => (typeof fps === 'number' ? { num: fps, den: 1 } : fps);

export type OutputGeometry = {
  width: number;
  height: number;
  fps: Fps;
  /** Output frames: the composition duration at the output frame rate. */
  frameCount: number;
  /** Output and composition frame rates are equal, so output frame k is composition frame k. */
  sameRate: boolean;
  /** Device transform from composition pixels to output pixels. */
  base: Mat2D;
};

/** Output size, frame rate and frame count for a composition and the size and rate options. */
export function outputGeometry(
  ir: Composition,
  options: { width?: number; height?: number; fps?: number | Fps } = {},
): OutputGeometry {
  const width =
    options.width ?? (options.height === undefined ? ir.width : Math.round((options.height * ir.width) / ir.height));
  const height = options.height ?? Math.round((width * ir.height) / ir.width);
  const aspect = ir.width / ir.height;
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) {
    throw renderError('OMNI_RENDER_BAD_OPTIONS', `Output size must be whole positive pixels, got ${width}x${height}.`);
  }
  if (Math.abs(width / height - aspect) / aspect > 0.01) {
    throw renderError(
      'OMNI_RENDER_BAD_OPTIONS',
      `Output ${width}x${height} does not keep the composition's ${ir.width}x${ir.height} aspect ratio.`,
      { hint: 'Pick a size with the same aspect ratio, or build the composition at the size you need.' },
    );
  }
  const fps = toFps(options.fps ?? ir.fps);
  if (!(fps.num > 0 && fps.den > 0)) {
    throw renderError('OMNI_RENDER_BAD_OPTIONS', `Output fps must be positive, got ${fps.num}/${fps.den}.`);
  }
  const sameRate = fps.num * ir.fps.den === ir.fps.num * fps.den;
  const duration = (ir.durationFrames * ir.fps.den) / ir.fps.num;
  const frameCount = sameRate ? ir.durationFrames : Math.round((duration * fps.num) / fps.den);
  return { width, height, fps, frameCount, sameRate, base: [width / ir.width, 0, 0, height / ir.height, 0, 0] };
}

export class FrameRendererCore<S extends RenderSurface, B extends CanvasKitBackend<S>> {
  readonly ir: Composition;
  readonly width: number;
  readonly height: number;
  readonly fps: Fps;
  /** Number of output frames: the composition duration at the output frame rate. */
  readonly frameCount: number;
  /** Composition duration in seconds. */
  readonly duration: number;
  /** True when frames have a transparent background (output keeps alpha). */
  readonly alpha: boolean;
  readonly backend: B;
  /** The surface frames are drawn on. */
  readonly surface: S;
  readonly #prepared: Prepared;
  readonly #base: Mat2D;
  readonly #background: Color | null;
  readonly #plan: LayerPlan | null;
  readonly #cache: LayerCache<Image> | null;
  readonly #ignoreCost: boolean;
  readonly #inputs: FrameInputs;
  readonly #sameRate: boolean;
  readonly #ownsBackend: boolean;
  readonly #out: Uint8Array;
  readonly #views = new Map<number, View>();
  readonly #timeViews = new Map<number, View>();
  readonly #draw = emptyDrawStats();
  #carry: { frame: number; keys: Map<string, string> } | undefined;
  #frames = 0;
  #disposed = false;

  constructor(ir: Composition, backend: B, ownsBackend: boolean, options: FrameRendererCoreOptions, surface?: S) {
    this.ir = ir;
    this.backend = backend;
    this.#ownsBackend = ownsBackend;
    const geometry = outputGeometry(ir, options);
    this.width = geometry.width;
    this.height = geometry.height;
    this.fps = geometry.fps;
    this.#sameRate = geometry.sameRate;
    this.frameCount = geometry.frameCount;
    this.duration = (ir.durationFrames * ir.fps.den) / ir.fps.num;
    this.#base = geometry.base;
    const background = options.background === undefined ? '#000000' : options.background;
    this.#background = background === null ? null : parseColor(background);
    this.alpha = this.#background === null || this.#background[3] < 1;
    this.#prepared = prepare(ir, options.prepare ?? {});
    this.#inputs = options.inputs ?? {};
    const cacheOptions = options.layerCache === undefined ? {} : options.layerCache;
    this.#plan = cacheOptions === false ? null : planLayers(ir);
    this.#cache =
      cacheOptions === false ? null : new LayerCache<Image>(cacheOptions.maxBytes ?? DEFAULT_LAYER_CACHE_BYTES);
    this.#ignoreCost = cacheOptions !== false && cacheOptions.ignoreCost === true;
    if (surface !== undefined && (surface.width !== this.width || surface.height !== this.height)) {
      throw renderError(
        'OMNI_RENDER_BAD_OPTIONS',
        `The surface is ${surface.width}x${surface.height} but the output is ${this.width}x${this.height}.`,
      );
    }
    this.surface = surface ?? backend.createSurface(this.width, this.height);
    this.#out = new Uint8Array(this.width * this.height * 4);
    // Drawers load what this composition needs now, outside frame code.
    const env = backend.env(this.surface, this.#base);
    env.custom.prepare(env, ir);
  }

  /** The output frame's composition time in seconds. */
  timeOf(frame: number): number {
    return (frame * this.fps.den) / this.fps.num;
  }

  /** The output frame that shows time t: the last frame starting at or before t, within the range. */
  frameAt(t: number): number {
    const f = Math.floor((t * this.fps.num) / this.fps.den + 1e-9);
    return Math.min(this.frameCount - 1, Math.max(0, f));
  }

  /** The evaluated FrameState of an output frame. */
  frameState(frame: number): FrameState {
    return this.#view(frame).state;
  }

  /** The evaluated FrameState at composition time t (seconds), on or off the frame grid. */
  stateAt(t: number): FrameState {
    return this.#viewAt(t).state;
  }

  #view(frame: number): View {
    let view = this.#views.get(frame);
    if (view === undefined) {
      const state = this.#sameRate
        ? this.#prepared.evaluateFrame(frame, this.#inputs)
        : this.#prepared.evaluate(this.timeOf(frame), this.#inputs);
      view = { state, view: new OpsView(state.ops) };
      this.#views.set(frame, view);
      // Keep only the neighborhood of sequential rendering.
      for (const key of this.#views.keys()) if (key < frame - 1 || key > frame + 1) this.#views.delete(key);
    }
    return view;
  }

  #viewAt(t: number): View {
    let view = this.#timeViews.get(t);
    if (view === undefined) {
      const state = this.#prepared.evaluate(t, this.#inputs);
      view = { state, view: new OpsView(state.ops) };
      this.#timeViews.set(t, view);
      while (this.#timeViews.size > 4) this.#timeViews.delete(this.#timeViews.keys().next().value as number);
    }
    return view;
  }

  /** The cached layers frame `frame` draws from (empty when the layer cache is off). */
  layersFor(frame: number): LayerUse[] {
    if (this.#plan === null) return [];
    const cur = this.#view(frame);
    const next = this.#view(frame + 1);
    const carried = this.#carry?.frame === frame - 1 ? this.#carry.keys : undefined;
    const env = this.backend.env(this.surface, this.#base);
    const uses = selectLayers(env, this.#plan, cur.view, next.view, { ignoreCost: this.#ignoreCost }, carried);
    this.#carry = { frame, keys: new Map(uses.map((u) => [u.node, u.key])) };
    return uses;
  }

  /** Draw an output frame on the surface without reading it back (for display). */
  drawFrame(frame: number): void {
    this.#alive();
    if (!Number.isInteger(frame))
      throw renderError('OMNI_RENDER_BAD_RANGE', `Frame index must be an integer, got ${frame}.`);
    const layers = this.layersFor(frame);
    this.#paint(this.#view(frame).state, layers);
  }

  /**
   * Draw the composition at time t (seconds), on or off the frame grid. A
   * subtree draws from a cached layer when its ops one output frame later
   * are the same; cache keys hash the ops, so the pixels never depend on it.
   */
  drawTime(t: number): void {
    this.#alive();
    if (!Number.isFinite(t)) throw renderError('OMNI_RENDER_BAD_RANGE', `Time must be a finite number, got ${t}.`);
    const cur = this.#viewAt(t);
    let layers: LayerUse[] = [];
    if (this.#plan !== null) {
      const next = this.#viewAt(t + this.fps.den / this.fps.num);
      const env = this.backend.env(this.surface, this.#base);
      layers = selectLayers(env, this.#plan, cur.view, next.view, { ignoreCost: this.#ignoreCost });
    }
    this.#carry = undefined;
    this.#paint(cur.state, layers);
  }

  #paint(state: FrameState, layers: LayerUse[]): void {
    this.backend.draw(state, this.surface, {
      base: this.#base,
      background: this.#background,
      layers,
      cache: this.#cache,
      stats: this.#draw,
    });
    this.#frames++;
  }

  /** The last drawn pixels, unpremultiplied RGBA. The array is reused: it is valid until the next call. */
  readPixels(): Uint8Array {
    this.#alive();
    return this.backend.readPixels(this.surface, this.#out);
  }

  /**
   * Render an output frame and return its unpremultiplied RGBA bytes. The
   * array is reused: it is valid until the next call.
   */
  render(frame: number): Uint8Array {
    this.drawFrame(frame);
    return this.backend.readPixels(this.surface, this.#out);
  }

  get stats(): FrameRendererStats {
    return { frames: this.#frames, draw: { ...this.#draw }, cache: this.#cache?.stats ?? null };
  }

  /** Keys the layer cache would let a persistent cache store (none for subtrees with TS expressions). */
  persistableLayerKeys(): string[] {
    return this.#cache?.persistableKeys() ?? [];
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#cache?.clear();
    this.backend.disposeSurface(this.surface);
    this.#views.clear();
    this.#timeViews.clear();
    if (this.#ownsBackend) this.backend.dispose();
  }

  #alive(): void {
    if (this.#disposed) throw renderError('OMNI_RENDER_SURFACE', 'This renderer was disposed.');
  }
}
