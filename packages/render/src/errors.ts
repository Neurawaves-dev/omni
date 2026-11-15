/**
 * Render errors. Codes are OMNI_RENDER_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const RENDER_ERRORS = {
  OMNI_RENDER_CANVASKIT: {
    summary: 'CanvasKit could not be loaded or initialized.',
    hint: 'Run `pnpm install` so canvaskit-wasm is present, and use Node 22.18 or newer.',
  },
  OMNI_RENDER_NO_DRAWER: {
    summary: 'A draw op has no drawer: an unknown op type, or a custom op kind nobody registered.',
    hint: 'Import the package that registers the drawer for this kind (registerCustomDrawer) before rendering.',
  },
  OMNI_RENDER_BAD_FRAME: {
    summary: 'A FrameState is malformed: unbalanced begin and end ops, or a bad size.',
    hint: 'Pass the FrameState that evaluate() returned, unchanged.',
  },
  OMNI_RENDER_BAD_PATH: {
    summary: 'SVG path data could not be parsed.',
    hint: 'Use valid SVG path data, for example "M0 0 L100 0 L100 100 Z".',
  },
  OMNI_RENDER_ASSET_LOAD: {
    summary: 'An image asset could not be read or decoded.',
    hint: 'Check that the file exists and is a PNG, JPEG, WebP or GIF. Relative paths resolve against the assets base directory.',
  },
  OMNI_RENDER_ASSET_MISSING: {
    summary: 'An image op uses an asset that was not loaded before drawing.',
    hint: 'Load every image asset first (createFrameRenderer does this for composition.assets).',
  },
  OMNI_RENDER_ASSET_SIZE: {
    summary: 'A decoded image does not have the width and height its asset declares.',
    hint: 'Set the asset width and height to the real pixel size of the file.',
  },
  OMNI_RENDER_ASSET_HASH: {
    summary: "An asset's bytes do not match its sha256.",
    hint: 'Update the asset sha256, or restore the original file.',
  },
  OMNI_RENDER_SURFACE: {
    summary: 'A drawing surface could not be created.',
    hint: 'Use a width and height between 1 and 16384, and render smaller frames if memory is short.',
  },
  OMNI_RENDER_FFMPEG_MISSING: {
    summary: 'ffmpeg was not found.',
    hint: 'Install ffmpeg and put it on PATH, or set OMNI_FFMPEG to its path.',
  },
  OMNI_RENDER_ENCODER_UNAVAILABLE: {
    summary:
      'No working encoder for the requested codec: ffmpeg does not list it, or its trial failed with no fallback.',
    hint: 'Pick another codec, or install an ffmpeg build that includes the encoder (see `ffmpeg -encoders`).',
  },
  OMNI_RENDER_ENCODE_FAILED: {
    summary: 'ffmpeg exited with an error while encoding or joining.',
    hint: 'Read the ffmpeg message in details.stderr; check the output path, free disk space and the codec options.',
  },
  OMNI_RENDER_BAD_CODEC: {
    summary: 'The codec is unknown, or does not fit the output file.',
    hint: 'Use h264, h264-nvenc, hevc, hevc-nvenc, av1, av1-nvenc, vp9, prores, gif or png, with a matching file extension.',
  },
  OMNI_RENDER_AUDIO: {
    summary: 'The audio input is missing, unreadable, or not supported by the output format.',
    hint: 'Pass a WAV file that exists, and use a video format with audio (GIF and PNG sequences have none).',
  },
  OMNI_RENDER_BAD_RANGE: {
    summary: 'The frame range is outside the composition or malformed.',
    hint: 'Use --frames a-b with 0 <= a <= b < the frame count, for example --frames 0-89.',
  },
  OMNI_RENDER_BAD_PRESET: {
    summary: 'The format preset is unknown, or its aspect ratio does not fit a fixed-size composition.',
    hint: 'Use a preset from listPresets(), or export a function that builds the composition for the preset size.',
  },
  OMNI_RENDER_NEEDS_MODULE: {
    summary: 'A composition with TS expressions cannot be sent to worker threads, because functions do not serialize.',
    hint: 'Render from a module (omni render <module.ts>, or source: { kind: "module", url }), or use one worker.',
  },
  OMNI_RENDER_BAD_SOURCE: {
    summary: 'The module does not export a composition, or a function that returns one.',
    hint: 'Default-export a Composition built with composition(), or a function returning one.',
  },
  OMNI_RENDER_WORKER: {
    summary: 'A render worker failed.',
    hint: 'Read details.cause for the worker error; rerun with --workers 1 to see it directly.',
  },
  OMNI_RENDER_WORKER_MODULE: {
    summary:
      'A render worker lacks a node type or the layout pass the main thread has, or could not import a worker module: the package that registers it did not add itself with registerWorkerModule.',
    hint: 'Call registerWorkerModule(import.meta.url) from @omni/render in the module that registers the node type, render from a module that imports it (moduleSource), or use workers: 1.',
  },
  OMNI_RENDER_BAD_OPTIONS: {
    summary: 'A render option has an invalid value.',
    hint: 'Check the option named in the message against the render documentation.',
  },
  OMNI_RENDER_WEBGL: {
    summary: 'The browser could not create a WebGL2 context or GPU surface, or lost the context.',
    hint: 'Use a browser with WebGL2 enabled, or the CPU raster backend (backend: "raster"); after a context loss, create a new renderer.',
  },
  OMNI_RENDER_EXPORT: {
    summary:
      'Browser export failed: no WebCodecs, no codec the browser can encode at this size, or the encoder failed.',
    hint: 'Use a browser with WebCodecs in a secure context, an even output size, and a codec from isConfigSupported (avc, vp9 or av1).',
  },
} as const satisfies Record<string, ErrorInfo>;

export type RenderErrorCode = keyof typeof RENDER_ERRORS;

/** A render error with its catalog hint (or a more specific one). */
export function renderError(code: RenderErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? RENDER_ERRORS[code].hint });
}
