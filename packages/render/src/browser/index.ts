/**
 * @omni/render in browsers (`@omni/render/browser`, and what bundlers pick
 * for `@omni/render` under the "browser" condition): the WebGL2 and CPU
 * raster backends, a renderer that draws to offscreen surfaces or visible
 * canvases, fetched image assets, SubtleCrypto frame hashes and MP4 export
 * through WebCodecs. The drawing code is the one Node runs. Nothing here
 * imports a Node module (tsconfig.browser.json and Biome check it).
 */

// Shared with Node: drawing, caching, geometry, presets and errors.
export type { Backend, CanvasKitBackend, DrawOptions, RenderSurface } from '../backend.ts';
export { type Deletable, LayerCache, type LayerCacheStats } from '../cache/layer-cache.ts';
export {
  directCost,
  isIsolated,
  LAYER_COSTS,
  type LayerPlan,
  layerKey,
  OpsView,
  planLayers,
  type SelectOptions,
  selectLayers,
} from '../cache/layer-plan.ts';
export { frameDigest, sha256Hex, toHex } from '../digest.ts';
export { ckBlend, ckMatrix, SUPPORTED_BLENDS } from '../draw/convert.ts';
export {
  type CustomDrawer,
  CustomDrawerRegistry,
  type CustomDrawStyle,
  defaultCustomDrawers,
  type PrepareHook,
  registerCustomDrawer,
  registerScopeDrawer,
  type ScopeDrawer,
  type ScopeInputs,
} from '../draw/custom.ts';
export { LEAF_DRAWERS, leafBox } from '../draw/drawers.ts';
export type { DrawEnv, Paints } from '../draw/env.ts';
export {
  DRAWN_OP_TYPES,
  type DrawStats,
  type ExecuteOptions,
  emptyDrawStats,
  execute,
  type LayerUse,
  matchEnds,
  OP_HANDLERS,
  renderLayerImage,
  scopeInputs,
} from '../draw/executor.ts';
export {
  type Box,
  boxArea,
  canvasBox,
  intersectBox,
  isEmptyBox,
  pixelBox,
  rectBox,
  unionBox,
} from '../draw/geometry.ts';
export { applyPaint, makeShader } from '../draw/paint.ts';
export { ImageStore, type LoadedImage, PathCache } from '../draw/resources.ts';
export { trimSpan } from '../draw/stroke.ts';
export { RENDER_ERRORS, type RenderErrorCode, renderError } from '../errors.ts';
export {
  DEFAULT_LAYER_CACHE_BYTES,
  FrameRendererCore,
  type FrameRendererCoreOptions,
  type FrameRendererStats,
  type LayerCacheOptions,
  type OutputGeometry,
  outputGeometry,
} from '../frame-core.ts';
export { checkRange, type FrameRange, parseFrameRange, splitRange } from '../parallel/chunks.ts';
// Packages call registerWorkerModule from their browser-safe entries too; browsers have no render workers.
export { registerWorkerModule, workerModules } from '../parallel/modules.ts';
export { unpremultiply } from '../pixels.ts';
export { type Aspect, fitsPreset, getPreset, listPresets, PRESETS, type Preset } from '../presets.ts';
export {
  checkSurfaceSize,
  MAX_SURFACE_SIZE,
  RasterBackend,
  type RasterBackendOptions,
  type RasterSurface,
} from '../raster-backend.ts';
export { assetUrl, type BrowserAssetOptions, type FetchLike, fetchAsset, fetchImageAssets } from './assets.ts';
export {
  type BrowserCanvasKitInfo,
  type BrowserCanvasKitOptions,
  CANVASKIT_VERSION,
  type CanvasKit,
  canvasKitInfo,
  loadCanvasKit,
  loadedCanvasKit,
} from './canvaskit.ts';
export {
  type ExportAudio,
  type ExportAudioCodec,
  type ExportOptions,
  type ExportResult,
  type ExportVideoCodec,
  exportVideo,
} from './export.ts';
export { BrowserRasterBackend } from './raster-backend.ts';
export {
  type BrowserBackend,
  type BrowserBackendKind,
  BrowserRenderer,
  type BrowserRendererOptions,
  type BrowserSurface,
  createBrowserRenderer,
} from './renderer.ts';
export {
  type DrawCanvas,
  glRenderer,
  hasWebGL2,
  WebGLBackend,
  type WebGLBackendOptions,
  type WebGLSurface,
} from './webgl-backend.ts';
export { rgbaToI420 } from './yuv.ts';
