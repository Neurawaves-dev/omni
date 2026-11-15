/**
 * @omni/audio/node: the Node-only side of the audio package. Reads and writes
 * WAV files, loads a composition's audio assets (checking sha256), and mixes
 * a composition to a WAV file with timing. The DSP itself stays in the pure
 * entry, @omni/audio.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Composition } from '@omni/core';
import {
  type AudioData,
  audioError,
  type CompositionMixOptions,
  decodeWav,
  encodeWav,
  isEmptyAudio,
  type MixReport,
  mixComposition,
  resample,
  SAMPLE_RATE,
  type WavFormat,
  type WavInfo,
} from '../src/index.ts';

/** Read a WAV file as planar float audio at its own sample rate. */
export async function readWav(path: string): Promise<AudioData & { info: WavInfo }> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (cause) {
    throw audioError('OMNI_AUDIO_ASSET_LOAD', `Could not read ${path}: ${(cause as Error).message}`, { cause });
  }
  return decodeWav(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), path);
}

/** Write planar audio as a WAV file (16-bit, 24-bit or float32; default 24-bit). */
export async function writeWav(
  path: string,
  data: AudioData,
  options: { format?: WavFormat; dither?: boolean; seed?: number } = {},
): Promise<void> {
  await mkdir(dirname(resolve(path)), { recursive: true });
  await writeFile(path, encodeWav(data, options));
}

export type AssetLoadOptions = {
  /** Relative asset paths resolve against this directory. Default: the current directory. */
  baseDir?: string;
};

/** The ids of assets that clip and voice nodes play. */
export function audioAssetIds(ir: Composition): string[] {
  if (isEmptyAudio(ir.audio)) return [];
  const nodes = (ir.audio as { nodes?: Record<string, { kind?: unknown; asset?: unknown }> }).nodes ?? {};
  const ids = new Set<string>();
  for (const node of Object.values(nodes)) {
    if ((node.kind === 'clip' || node.kind === 'voice') && typeof node.asset === 'string') ids.add(node.asset);
  }
  return [...ids].sort();
}

function assetFile(src: string, baseDir: string): string {
  if (src.startsWith('file:')) return fileURLToPath(src);
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^[a-z]:[\\/]/i.test(src)) {
    throw audioError('OMNI_AUDIO_ASSET_LOAD', `Audio asset source "${src}" is a URL; only local files are read.`);
  }
  return isAbsolute(src) ? src : resolve(baseDir, src);
}

/**
 * Load every audio asset the composition's clip and voice nodes use: read,
 * check sha256 when the asset declares one, decode and resample to 48 kHz.
 */
export async function loadAudioAssets(
  ir: Composition,
  options: AssetLoadOptions = {},
): Promise<Record<string, AudioData>> {
  const baseDir = options.baseDir ?? process.cwd();
  const out: Record<string, AudioData> = {};
  for (const id of audioAssetIds(ir)) {
    const asset = ir.assets[id];
    if (asset === undefined) {
      throw audioError(
        'OMNI_AUDIO_UNKNOWN_ASSET',
        `The audio graph plays asset "${id}", which composition.assets does not define.`,
        {
          path: `assets.${id}`,
        },
      );
    }
    const file = assetFile(asset.src, baseDir);
    let bytes: Buffer;
    try {
      bytes = await readFile(file);
    } catch (cause) {
      throw audioError(
        'OMNI_AUDIO_ASSET_LOAD',
        `Could not read audio asset "${id}" at ${file}: ${(cause as Error).message}`,
        {
          path: `assets.${id}`,
          cause,
        },
      );
    }
    if (asset.sha256 !== undefined) {
      const actual = createHash('sha256').update(bytes).digest('hex');
      if (actual !== asset.sha256) {
        throw audioError('OMNI_AUDIO_ASSET_HASH', `Audio asset "${id}" has sha256 ${actual}, not ${asset.sha256}.`, {
          path: `assets.${id}.sha256`,
          details: { expected: asset.sha256, actual, file },
        });
      }
    }
    const decoded = decodeWav(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), file);
    out[id] = resample({ sampleRate: decoded.sampleRate, channels: decoded.channels }, SAMPLE_RATE);
  }
  return out;
}

export type MixToWavOptions = CompositionMixOptions &
  AssetLoadOptions & {
    format?: WavFormat;
  };

export type WavMixResult = MixReport & {
  output: string;
  format: WavFormat;
  /** Wall time of mixing (graph, master and measurement), not loading or writing. */
  mixMs: number;
  /** Seconds of audio mixed per second of wall time. */
  realtime: number;
};

/** Load a composition's assets, mix its audio graph and write the mix to a WAV file. */
export async function mixToWav(ir: Composition, output: string, options: MixToWavOptions = {}): Promise<WavMixResult> {
  const { baseDir, format = 's24', ...mixOptions } = options;
  const assets = await loadAudioAssets(ir, baseDir === undefined ? {} : { baseDir });
  const started = performance.now();
  const report = mixComposition(ir, { ...mixOptions, assets });
  const mixMs = performance.now() - started;
  await writeWav(output, report.audio, { format });
  return {
    ...report,
    output: resolve(output),
    format,
    mixMs,
    realtime: report.frames / SAMPLE_RATE / (mixMs / 1000),
  };
}
