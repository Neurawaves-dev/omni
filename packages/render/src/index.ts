/**
 * @omni/render: CanvasKit backends, draw(frame), frame hashes, layer caching,
 * ffmpeg encoders, parallel chunk rendering and format presets.
 */
export {
  type AssetLoader,
  type AssetOptions,
  assetPath,
  loadImageAssets,
  readAsset,
  registerAssetLoader,
} from './assets.ts';
export type { Backend, CanvasKitBackend, DrawOptions, RenderSurface } from './backend.ts';
export { type Deletable, LayerCache, type LayerCacheStats } from './cache/layer-cache.ts';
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
} from './cache/layer-plan.ts';
export { type CanvasKit, type CanvasKitInfo, canvasKitInfo, loadCanvasKit, loadedCanvasKit } from './canvaskit.ts';
export { frameDigest, sha256Hex, toHex } from './digest.ts';
export { ckBlend, ckMatrix, SUPPORTED_BLENDS } from './draw/convert.ts';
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
} from './draw/custom.ts';
export { LEAF_DRAWERS, leafBox } from './draw/drawers.ts';
export type { DrawEnv, Paints } from './draw/env.ts';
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
} from './draw/executor.ts';
export {
  type Box,
  boxArea,
  canvasBox,
  intersectBox,
  isEmptyBox,
  pixelBox,
  rectBox,
  unionBox,
} from './draw/geometry.ts';
export { applyPaint, makeShader } from './draw/paint.ts';
export { ImageStore, type LoadedImage, PathCache } from './draw/resources.ts';
export { trimSpan } from './draw/stroke.ts';
export {
  CODEC_IDS,
  CODECS,
  type CodecId,
  type CodecSpec,
  type Container,
  checkOutput,
  codecForOutput,
  codecSpec,
  HARDWARE_ENCODERS,
  type Quality,
  videoArgs,
} from './encode/codecs.ts';
export { concatList, type JoinOptions, joinChunks } from './encode/concat.ts';
export {
  type AudioInput,
  type EncodeOptions,
  type EncodeResult,
  openEncoder,
  PipeEncoder,
  pngPattern,
} from './encode/encoder.ts';
export { type FfmpegInfo, findFfmpeg, parseEncoders, parseMaxRss, run as runProcess } from './encode/ffmpeg.ts';
export { paletteGif } from './encode/gif.ts';
export { type ChooseOptions, chooseEncoder, type EncoderChoice, type Trial, trialEncode } from './encode/hardware.ts';
export { RENDER_ERRORS, type RenderErrorCode, renderError } from './errors.ts';
export { FrameRendererCore, type FrameRendererCoreOptions } from './frame-core.ts';
export {
  createFrameRenderer,
  DEFAULT_LAYER_CACHE_BYTES,
  FrameRenderer,
  type FrameRendererOptions,
  type FrameRendererStats,
  type LayerCacheOptions,
  type OutputGeometry,
  outputGeometry,
} from './frame-renderer.ts';
export { frameHash } from './hash.ts';
export { createNodeBackend, type NodeBackendOptions, NodeRasterBackend, type NodeSurface } from './node-backend.ts';
export { checkRange, type FrameRange, parseFrameRange, splitRange } from './parallel/chunks.ts';
export { type LoopResult, renderLoop } from './parallel/loop.ts';
export { registerWorkerModule, workerModules } from './parallel/modules.ts';
export { checkWorker, packageOf, type WorkerExpectations, workerExpectations } from './parallel/worker-check.ts';
export { unpremultiply } from './pixels.ts';
export { type Aspect, fitsPreset, getPreset, listPresets, PRESETS, type Preset } from './presets.ts';
export {
  checkSurfaceSize,
  MAX_SURFACE_SIZE,
  RasterBackend,
  type RasterBackendOptions,
  type RasterSurface,
} from './raster-backend.ts';
export { type RenderOptions, type RenderResult, render } from './render.ts';
export { type CompositionSource, loadComposition, moduleSource, sourceFor } from './source.ts';
export { processMaxRss, RssSampler, summarize, type Timing } from './stats.ts';
