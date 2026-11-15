/**
 * The live canvas: @omni/player drawing the live scene's evaluate(t) on a
 * canvas, with t from the audio clock, so every frame shows what the voice
 * is saying at that moment. The scene's IR changes as cues fire; the view
 * prepares the new IR on the next frame. It also loads image assets for
 * cues (the engine's `loadAsset`), fetched and decoded before their word.
 */
import { type Color, type FrameState, type Prepared, parseColor, prepare } from '@omni/core';
import { type Clock, Player, type PlayerTarget } from '@omni/player';
import {
  type BrowserAssetOptions,
  type BrowserCanvasKitOptions,
  BrowserRasterBackend,
  type DrawCanvas,
  fetchAsset,
  fetchImageAssets,
  loadCanvasKit,
  type RasterSurface,
  WebGLBackend,
  type WebGLSurface,
} from '@omni/render/browser';
import type { AssetLoader } from './engine/sink.ts';
import type { LiveScene } from './scene/live-scene.ts';

export type LiveViewOptions = {
  /** The audio clock (createAudioOutput(ctx).clock). */
  clock: Clock;
  /** "webgl" (default) or "raster" (frames equal to Node's). */
  backend?: 'webgl' | 'raster';
  /** Color behind the scene. Default black. */
  background?: string | null;
  /** Where image sources resolve. */
  assets?: BrowserAssetOptions;
  canvasKit?: BrowserCanvasKitOptions;
};

export type LiveView = {
  readonly player: Player;
  readonly canvas: DrawCanvas;
  /** Pass to omniEngine({ loadAsset }): fetches an image and decodes it into the view. */
  readonly loadAsset: AssetLoader;
  /** Draw from session time 0 at clock reading `sessionStart` (the engine's start). */
  start(sessionStart: number): void;
  /** The evaluated frame at session time t. */
  frameState(t: number): FrameState;
  /** Draws so far. */
  readonly draws: number;
  dispose(): void;
};

/** A live view on a canvas whose pixel size keeps the scene's aspect ratio. */
export async function createLiveView(
  canvas: DrawCanvas,
  scene: LiveScene,
  options: LiveViewOptions,
): Promise<LiveView> {
  const ck = await loadCanvasKit(options.canvasKit);
  const raster = options.backend === 'raster';
  const backend = raster ? new BrowserRasterBackend(ck) : new WebGLBackend(ck);
  const surface: WebGLSurface | RasterSurface = raster
    ? (backend as BrowserRasterBackend).createSurface(canvas.width, canvas.height)
    : (backend as WebGLBackend).attach(canvas);
  await fetchImageAssets(scene.ir, backend.images, options.assets ?? {});
  const ir0 = scene.ir;
  const base: [number, number, number, number, number, number] = [
    canvas.width / ir0.width,
    0,
    0,
    canvas.height / ir0.height,
    0,
    0,
  ];
  const background: Color | null = options.background === null ? null : parseColor(options.background ?? '#000000');
  const scratch = raster ? new Uint8Array(canvas.width * canvas.height * 4) : undefined;
  let prepared: Prepared | null = null;
  let version = -1;
  let draws = 0;
  const current = (): Prepared => {
    if (prepared === null || version !== scene.version) {
      prepared = prepare(scene.ir, { registry: scene.registry });
      version = scene.version;
    }
    return prepared;
  };
  const frameState = (t: number) => current().evaluate(Math.max(0, t), { drivers: scene.drivers });
  const drawTime = (t: number) => {
    const state = frameState(t);
    (backend as { draw(f: FrameState, s: unknown, o: object): void }).draw(state, surface, { base, background });
    if (raster) (backend as BrowserRasterBackend).present(surface as RasterSurface, canvas, scratch);
    draws++;
  };
  const target: PlayerTarget = {
    duration: scene.maxDuration,
    fps: ir0.fps,
    frameCount: ir0.durationFrames,
    drawFrame: (frame) => drawTime((frame * ir0.fps.den) / ir0.fps.num),
    drawTime,
  };
  const player = new Player(target, { clock: options.clock, snap: 'none' });
  const off = scene.onChange(() => {
    if (!player.disposed) player.invalidate();
  });
  const loadAsset: AssetLoader = async (asset, id) => {
    if (asset.kind !== 'image') return;
    const bytes = await fetchAsset(asset, id, options.assets ?? {});
    const loaded = backend.images.add(id, asset.src, bytes, {
      ...(asset.width === undefined ? {} : { width: asset.width }),
      ...(asset.height === undefined ? {} : { height: asset.height }),
    });
    return { width: loaded.width, height: loaded.height };
  };
  return {
    player,
    canvas,
    loadAsset,
    start(sessionStart) {
      player.play({ from: 0, at: sessionStart });
    },
    frameState,
    get draws() {
      return draws;
    },
    dispose() {
      off();
      player.dispose();
      backend.disposeSurface(surface as never);
      backend.dispose();
    },
  };
}
