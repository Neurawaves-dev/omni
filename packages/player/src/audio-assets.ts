/**
 * Loading audio assets in a browser: fetched like image assets (relative to
 * a base URL, data: URIs in place, sha256 checked), then decoded. WAV
 * decodes with @omni/audio's own decoder, so the samples equal what Node
 * mixes; other formats go to the AudioContext's decodeAudioData.
 */
import { type AudioData, decodeWav, trimMp3Priming } from '@omni/audio';
import type { AssetRef, Composition } from '@omni/core';
import { type BrowserAssetOptions, fetchAsset } from '@omni/render/browser';
import { playerError } from './errors.ts';

/** The decoder a context offers (AudioContext.decodeAudioData). */
export type AudioDecodingContext = {
  decodeAudioData(data: ArrayBuffer): Promise<{
    readonly numberOfChannels: number;
    readonly sampleRate: number;
    getChannelData(channel: number): Float32Array;
  }>;
};

export type AudioAssetOptions = BrowserAssetOptions & {
  /** Decodes formats other than WAV. */
  context?: AudioDecodingContext;
  /**
   * Drop an MP3's priming (the encoder and decoder delay) from what `context` decodes, so that sample 0 is the
   * start of the encoded audio. Default true; MP3 with a Xing, Info or VBRI tag, and every other format, are
   * left as decoded. Set false for a browser whose decoder already trims untagged MP3.
   */
  trimPriming?: boolean;
  /** A custom decoder, tried first. */
  decode?: (bytes: Uint8Array, asset: AssetRef, id: string) => AudioData | Promise<AudioData>;
};

const isWav = (bytes: Uint8Array) =>
  bytes.length >= 12 &&
  String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0) === 'RIFF' &&
  String.fromCharCode(bytes[8] ?? 0, bytes[9] ?? 0, bytes[10] ?? 0, bytes[11] ?? 0) === 'WAVE';

/** Decode an audio file's bytes to planar float samples. */
export async function decodeAudioBytes(
  bytes: Uint8Array,
  id: string,
  options: Pick<AudioAssetOptions, 'context' | 'trimPriming'> & { name?: string } = {},
): Promise<AudioData> {
  if (isWav(bytes)) {
    try {
      const wav = decodeWav(bytes, options.name ?? id);
      return { sampleRate: wav.sampleRate, channels: wav.channels };
    } catch (cause) {
      if (options.context === undefined) {
        throw playerError('OMNI_PLAYER_AUDIO_DECODE', `Audio asset "${id}" is a WAV file this decoder cannot read.`, {
          path: `assets.${id}`,
          cause,
        });
      }
    }
  }
  if (options.context === undefined) {
    throw playerError(
      'OMNI_PLAYER_AUDIO_DECODE',
      `Audio asset "${id}" is not WAV, and no AudioContext was given to decode it.`,
      { path: `assets.${id}` },
    );
  }
  try {
    const copy = bytes.slice().buffer;
    const decoded = await options.context.decodeAudioData(copy);
    const channels: Float32Array[] = [];
    for (let c = 0; c < decoded.numberOfChannels; c++) channels.push(decoded.getChannelData(c).slice());
    const audio = { sampleRate: decoded.sampleRate, channels };
    // Chromium's decoder (ffmpeg) leaves the MP3 priming in unless the file carries a Xing or Info tag, which
    // puts every word timing of a voice early on its audio; drop it so sample 0 is the voice's time 0.
    return options.trimPriming === false ? audio : trimMp3Priming(audio, bytes);
  } catch (cause) {
    throw playerError('OMNI_PLAYER_AUDIO_DECODE', `The browser could not decode audio asset "${id}".`, {
      path: `assets.${id}`,
      cause,
    });
  }
}

/** Fetch one audio asset and decode it. */
export async function fetchAudioAsset(
  asset: AssetRef,
  id: string,
  options: AudioAssetOptions = {},
): Promise<AudioData> {
  const bytes = await fetchAsset(asset, id, options);
  if (options.decode !== undefined) return options.decode(bytes, asset, id);
  return decodeAudioBytes(bytes, id, {
    ...(options.context === undefined ? {} : { context: options.context }),
    ...(options.trimPriming === undefined ? {} : { trimPriming: options.trimPriming }),
    name: asset.src,
  });
}

/**
 * Fetch and decode every audio asset of a composition, for mixComposition
 * (@omni/audio) in a page: `mixComposition(ir, { assets: await fetchAudioAssets(ir, { baseUrl }) })`.
 */
export async function fetchAudioAssets(
  ir: Composition,
  options: AudioAssetOptions = {},
): Promise<Record<string, AudioData>> {
  const out: Record<string, AudioData> = {};
  const ids = Object.keys(ir.assets).sort();
  for (const id of ids) {
    const asset = ir.assets[id] as AssetRef;
    if (asset.kind !== 'audio') continue;
    out[id] = await fetchAudioAsset(asset, id, options);
  }
  return out;
}
