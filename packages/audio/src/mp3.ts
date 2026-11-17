/**
 * MP3 priming: the samples a decoder returns before the encoded audio
 * starts, found from the first frame, and the pure function that drops them
 * (T7c). Shared by Node (@omni/speech/node's ffmpeg decoder) and the browser
 * paths (@omni/player's audio assets, the live audio loader), so sample 0 of
 * decoded speech is the provider's time 0 everywhere. Pure bytes and
 * samples in, nothing from Node or the DOM.
 *
 * MP3 starts late by its priming: the encoder's delay (576 samples for LAME
 * and its descendants) plus the decoder's (529 samples in ffmpeg, which
 * Chromium's media stack uses too). A decoder trims it only when the first
 * frame carries a Xing, Info or VBRI tag. A streamed MP3 has none:
 * Neurawaves speech (measured in T7b) starts with an all-zero frame where
 * its encoder reserved the tag and never filled it in, so it decodes
 * 1152 + 576 + 529 = 2257 samples (51 ms at 44.1 kHz) late, and every word
 * timing would land early on its audio.
 */
import type { AudioData } from './buffer.ts';

/** LAME's encoder delay, kept by the encoders that descend from it. */
export const MP3_ENCODER_DELAY = 576;
/** ffmpeg's MP3 decoder delay (528 + 1, as ffmpeg itself skips with a LAME tag). */
export const MP3_DECODER_DELAY = 529;

export type Mp3Priming = {
  /** `tag`: the decoder trims by itself. `empty-frame`: a reserved tag frame left blank. `headerless`: neither. */
  kind: 'tag' | 'empty-frame' | 'headerless';
  /** Samples at `sampleRate` to drop from the start of a decoder's output. */
  samples: number;
  /** The MP3's own sample rate. */
  sampleRate: number;
};

const MPEG1_RATES = [44_100, 48_000, 32_000];
const BITRATES = {
  v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

/** Where the first MPEG audio frame starts: after an ID3v2 tag, if there is one. */
function firstFrame(bytes: Uint8Array): number {
  if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size =
      (((bytes[6] as number) & 0x7f) << 21) |
      (((bytes[7] as number) & 0x7f) << 14) |
      (((bytes[8] as number) & 0x7f) << 7) |
      ((bytes[9] as number) & 0x7f);
    return 10 + size + (((bytes[5] as number) & 0x10) !== 0 ? 10 : 0);
  }
  return 0;
}

/**
 * How many samples a decoder's output of these MP3 bytes starts late, from
 * the first frame. Null when the bytes do not start with an MPEG layer III
 * frame.
 */
export function mp3Priming(bytes: Uint8Array): Mp3Priming | null {
  const at = firstFrame(bytes);
  if (at + 4 > bytes.length || bytes[at] !== 0xff || ((bytes[at + 1] as number) & 0xe0) !== 0xe0) return null;
  const b1 = bytes[at + 1] as number;
  const b2 = bytes[at + 2] as number;
  const b3 = bytes[at + 3] as number;
  const version = (b1 >> 3) & 3; // 3 MPEG-1, 2 MPEG-2, 0 MPEG-2.5
  const layer = (b1 >> 1) & 3; // 1 is layer III
  const rateIndex = (b2 >> 2) & 3;
  const bitrateIndex = b2 >> 4;
  if (version === 1 || layer !== 1 || rateIndex === 3 || bitrateIndex === 0 || bitrateIndex === 15) return null;
  const mpeg1 = version === 3;
  const sampleRate = (MPEG1_RATES[rateIndex] as number) / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const kbps = (mpeg1 ? BITRATES.v1 : BITRATES.v2)[bitrateIndex] as number;
  const perFrame = mpeg1 ? 1152 : 576;
  const length = Math.floor(((perFrame / 8) * kbps * 1000) / sampleRate) + ((b2 >> 1) & 1);
  const mono = b3 >> 6 === 3;
  const sideInfo = mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17;
  const crc = (b1 & 1) === 0 ? 2 : 0;
  const tagAt = at + 4 + crc + sideInfo;
  const tag = String.fromCharCode(...bytes.subarray(tagAt, tagAt + 4));
  const vbri = String.fromCharCode(...bytes.subarray(at + 36, at + 40));
  if (tag === 'Xing' || tag === 'Info' || vbri === 'VBRI') return { kind: 'tag', samples: 0, sampleRate };
  const end = Math.min(bytes.length, at + length);
  let empty = end - at > 4;
  for (let i = at + 4; empty && i < end; i++) if (bytes[i] !== 0) empty = false;
  const delay = MP3_ENCODER_DELAY + MP3_DECODER_DELAY;
  return empty
    ? { kind: 'empty-frame', samples: perFrame + delay, sampleRate }
    : { kind: 'headerless', samples: delay, sampleRate };
}

/**
 * `audio` decoded from the MP3 `bytes` with its priming dropped, at the
 * decoder's own sample rate: sample 0 is the start of the encoded audio.
 * Bytes that are not an MP3, and an MP3 with a Xing, Info or VBRI tag (a
 * decoder trims those itself), give `audio` back unchanged.
 */
export function trimMp3Priming(audio: AudioData, bytes: Uint8Array): AudioData {
  const priming = mp3Priming(bytes);
  if (priming === null || priming.samples === 0) return audio;
  const skip = Math.round((priming.samples * audio.sampleRate) / priming.sampleRate);
  return { sampleRate: audio.sampleRate, channels: audio.channels.map((c) => c.slice(Math.min(skip, c.length))) };
}
