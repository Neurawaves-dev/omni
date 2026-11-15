/**
 * @omni/parity: the browser parity harness (dev only). SSIM for comparing
 * frames, a DevTools-protocol client that runs one headless Chromium at a
 * time, a static server bound to 127.0.0.1, a Chromium finder with GPU
 * modes, and page bundling with Vite.
 */
export { type BundleOptions, type BundleResult, bundle } from './bundle.ts';
export {
  BASE_FLAGS,
  type Browser,
  type EvaluateOptions,
  GPU_FLAGS,
  type LaunchOptions,
  launch,
  NO_FARBLING,
  NO_GPU_FLAGS,
  type Page,
  SWIFTSHADER_FLAGS,
} from './cdp.ts';
export { findChromium, type GpuMode, gpuModes, isWrapperScript } from './chromium.ts';
export { type Mount, resolveMount, type StaticServer, serveStatic } from './server.ts';
export {
  type Alignment,
  bestAlignedSsim,
  compareRgba,
  crop,
  type FrameComparison,
  type Gray,
  inkBounds,
  ssim,
  toGray,
} from './ssim.ts';
