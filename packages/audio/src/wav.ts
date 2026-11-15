/**
 * WAV encoding and decoding on bytes, with no file system: 16-bit and 24-bit
 * PCM and 32-bit float out; 8, 16, 24 and 32-bit PCM and 32 and 64-bit float
 * in, including WAVE_FORMAT_EXTENSIBLE. File I/O lives in @omni/audio/node.
 */
import { rng } from '@omni/core';
import type { AudioData } from './buffer.ts';
import { audioError } from './errors.ts';

export const WAV_FORMATS = ['s16', 's24', 'f32'] as const;
export type WavFormat = (typeof WAV_FORMATS)[number];

export type WavEncodeOptions = {
  /** Default "s24". */
  format?: WavFormat;
  /**
   * Add TPDF dither before rounding to integers. Default: on for s16, off for
   * s24. The dither is seeded, so encoding is deterministic.
   */
  dither?: boolean;
  /** Seed for the dither noise. Default 0. */
  seed?: number;
};

const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/** Encode planar audio as a WAV file. Samples outside [-1, 1) are clipped for integer formats. */
export function encodeWav(data: AudioData, options: WavEncodeOptions = {}): Uint8Array {
  const format = options.format ?? 's24';
  const channels = data.channels.length;
  if (channels === 0) throw audioError('OMNI_AUDIO_BAD_WAV', 'Cannot encode audio with no channels.');
  const frames = data.channels[0]?.length ?? 0;
  const bytes = format === 's16' ? 2 : format === 's24' ? 3 : 4;
  const blockAlign = bytes * channels;
  const dataBytes = frames * blockAlign;
  const isFloat = format === 'f32';
  const factBytes = isFloat ? 12 : 0;
  const total = 44 + factBytes + dataBytes + (dataBytes % 2);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, total - 8, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? FLOAT : PCM, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, data.sampleRate, true);
  view.setUint32(28, data.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bytes * 8, true);
  let offset = 36;
  if (isFloat) {
    writeAscii(view, offset, 'fact');
    view.setUint32(offset + 4, 4, true);
    view.setUint32(offset + 8, frames, true);
    offset += 12;
  }
  writeAscii(view, offset, 'data');
  view.setUint32(offset + 4, dataBytes, true);
  offset += 8;
  const planes = data.channels;
  if (isFloat) {
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) {
        view.setFloat32(offset, (planes[c] as Float32Array)[i] as number, true);
        offset += 4;
      }
    }
    return out;
  }
  const scale = format === 's16' ? 32768 : 8388608;
  const max = scale - 1;
  const dither = options.dither ?? format === 's16';
  const noise = dither ? rng(options.seed ?? 0, 'omni.audio.wav', 'dither') : undefined;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      let v = ((planes[c] as Float32Array)[i] as number) * scale;
      // Triangular dither of +-1 LSB: the sum of two uniform values.
      if (noise !== undefined) v += noise.uint32() / 4294967296 - noise.uint32() / 4294967296;
      let q = Math.round(v);
      if (q > max) q = max;
      else if (q < -scale) q = -scale;
      if (bytes === 2) {
        view.setInt16(offset, q, true);
      } else {
        view.setUint8(offset, q & 0xff);
        view.setUint8(offset + 1, (q >> 8) & 0xff);
        view.setUint8(offset + 2, (q >> 16) & 0xff);
      }
      offset += bytes;
    }
  }
  return out;
}

export type WavInfo = {
  sampleRate: number;
  channels: number;
  /** Bits per sample in the file. */
  bits: number;
  float: boolean;
  frames: number;
};

function readAscii(view: DataView, offset: number, length: number): string {
  let text = '';
  for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
  return text;
}

/** Decode a WAV file to planar float audio at its own sample rate. */
export function decodeWav(bytes: Uint8Array, name = 'WAV data'): AudioData & { info: WavInfo } {
  const bad = (why: string) => audioError('OMNI_AUDIO_BAD_WAV', `${name}: ${why}.`);
  if (bytes.length < 12) throw bad('too short to be a WAV file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') throw bad('not a RIFF WAVE file');
  let offset = 12;
  let fmt: { tag: number; channels: number; rate: number; align: number; bits: number } | undefined;
  let data: { start: number; length: number } | undefined;
  while (offset + 8 <= bytes.length) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + size > bytes.length) throw bad('the fmt chunk is truncated');
      let tag = view.getUint16(body, true);
      if (tag === EXTENSIBLE) {
        if (size < 40) throw bad('the extensible fmt chunk is truncated');
        tag = view.getUint16(body + 24, true);
      }
      fmt = {
        tag,
        channels: view.getUint16(body + 2, true),
        rate: view.getUint32(body + 4, true),
        align: view.getUint16(body + 12, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      // Some writers leave the size at 0 or too large when streaming; read what is there.
      const length = size === 0 || body + size > bytes.length ? bytes.length - body : size;
      data = { start: body, length };
      if (fmt !== undefined) break;
    }
    offset = body + size + (size % 2);
  }
  if (fmt === undefined) throw bad('it has no fmt chunk');
  if (data === undefined) throw bad('it has no data chunk');
  const { tag, channels, rate, bits } = fmt;
  if (channels < 1) throw bad('it declares no channels');
  if (!(rate > 0)) throw bad('it declares no sample rate');
  const width = bits / 8;
  const isFloat = tag === FLOAT;
  if (
    !(tag === PCM && (bits === 8 || bits === 16 || bits === 24 || bits === 32)) &&
    !(isFloat && (bits === 32 || bits === 64))
  ) {
    throw bad(`format ${tag} with ${bits} bits per sample is not supported`);
  }
  const align = fmt.align || width * channels;
  const frames = Math.floor(data.length / align);
  const planes = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    const frame = data.start + i * align;
    for (let c = 0; c < channels; c++) {
      const at = frame + c * width;
      let v: number;
      if (isFloat) v = bits === 32 ? view.getFloat32(at, true) : view.getFloat64(at, true);
      else if (bits === 8) v = (view.getUint8(at) - 128) / 128;
      else if (bits === 16) v = view.getInt16(at, true) / 32768;
      else if (bits === 24) {
        const raw = view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16);
        v = ((raw << 8) >> 8) / 8388608;
      } else v = view.getInt32(at, true) / 2147483648;
      (planes[c] as Float32Array)[i] = v;
    }
  }
  return { sampleRate: rate, channels: planes, info: { sampleRate: rate, channels, bits, float: isFloat, frames } };
}
