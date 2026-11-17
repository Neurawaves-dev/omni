import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mp3Priming, trimMp3Priming } from './mp3.ts';

/** MPEG-1 layer III, 64 kb/s, 44.1 kHz, mono: 208-byte frames (header FF FB 50 C4). */
const HEADER = [0xff, 0xfb, 0x50, 0xc4];
const FRAME = 208;

/** A frame whose body is `fill(i)` after the header, or a tag at the side-info offset when `tag` is given. */
function frame(fill: (i: number) => number, tag?: string): Uint8Array {
  const out = new Uint8Array(FRAME);
  out.set(HEADER, 0);
  for (let i = 4; i < FRAME; i++) out[i] = fill(i);
  if (tag !== undefined) out.set(new TextEncoder().encode(tag), 4 + 17);
  return out;
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const speech = frame((i) => (i * 37) % 251 || 1);
const empty = frame(() => 0);
const audio = (frames: number, rate = 44_100) => ({
  sampleRate: rate,
  channels: [Float32Array.from({ length: frames }, (_, i) => i), Float32Array.from({ length: frames }, (_, i) => -i)],
});

describe('mp3Priming', () => {
  it('finds a tag, a reserved empty frame, or a headerless stream from the first frame', () => {
    expect(
      mp3Priming(
        concat(
          frame(() => 0, 'Xing'),
          speech,
        ),
      ),
    ).toEqual({ kind: 'tag', samples: 0, sampleRate: 44_100 });
    expect(
      mp3Priming(
        concat(
          frame(() => 0, 'Info'),
          speech,
        ),
      ),
    ).toMatchObject({ kind: 'tag', samples: 0 });
    expect(mp3Priming(concat(empty, speech))).toEqual({
      kind: 'empty-frame',
      samples: 1152 + 576 + 529,
      sampleRate: 44_100,
    });
    expect(mp3Priming(concat(speech, speech))).toEqual({ kind: 'headerless', samples: 576 + 529, sampleRate: 44_100 });
  });

  it('skips an ID3v2 tag, and gives null for bytes that are not MPEG layer III', () => {
    const id3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 10, ...new Array(10).fill(0)]);
    expect(mp3Priming(concat(id3, empty, speech))).toMatchObject({ kind: 'empty-frame', samples: 2257 });
    expect(mp3Priming(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
    expect(mp3Priming(new Uint8Array(0))).toBeNull();
    expect(mp3Priming(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]))).toBeNull();
    // An AAC ADTS header (FF F1) has the sync bits but is not layer III.
    expect(mp3Priming(new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0, 0, 0, 0]))).toBeNull();
    // MPEG-2 layer III at 22.05 kHz has 576 samples a frame.
    expect(mp3Priming(new Uint8Array([0xff, 0xf3, 0x50, 0xc4, 1, 2, 3, 4]))).toMatchObject({
      kind: 'headerless',
      sampleRate: 22_050,
    });
  });
});

describe('trimMp3Priming', () => {
  it('drops the priming from every channel, scaled to the decoder rate', () => {
    const bytes = concat(empty, speech);
    const same = trimMp3Priming(audio(5000), bytes);
    expect(same.channels[0]?.length).toBe(5000 - 2257);
    expect(same.channels[0]?.[0]).toBe(2257);
    expect(same.channels[1]?.[0]).toBe(-2257);
    const at48 = trimMp3Priming(audio(5000, 48_000), bytes);
    expect(at48.sampleRate).toBe(48_000);
    expect(at48.channels[0]?.[0]).toBe(Math.round((2257 * 48_000) / 44_100));
    const headerless = trimMp3Priming(audio(5000), concat(speech, speech));
    expect(headerless.channels[0]?.[0]).toBe(1105);
  });

  it('leaves tagged MP3, other bytes and short audio alone, and never changes its input', () => {
    const a = audio(5000);
    expect(
      trimMp3Priming(
        a,
        concat(
          frame(() => 0, 'Info'),
          speech,
        ),
      ),
    ).toBe(a);
    expect(trimMp3Priming(a, new Uint8Array([1, 2, 3, 4]))).toBe(a);
    const short = trimMp3Priming(audio(100), concat(empty, speech));
    expect(short.channels.map((c) => c.length)).toEqual([0, 0]);
    trimMp3Priming(a, concat(empty, speech));
    expect(a.channels[0]?.[0]).toBe(0);
    expect(a.channels[0]?.length).toBe(5000);
  });

  it('property: the trimmed audio is the original from the skipped sample on, for any length and rate', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 6000 }),
        fc.constantFrom(8000, 16_000, 22_050, 24_000, 44_100, 48_000),
        fc.constantFrom(concat(empty, speech), concat(speech, speech)),
        (frames, rate, bytes) => {
          const a = audio(frames, rate);
          const priming = mp3Priming(bytes) as NonNullable<ReturnType<typeof mp3Priming>>;
          const skip = Math.min(frames, Math.round((priming.samples * rate) / priming.sampleRate));
          const out = trimMp3Priming(a, bytes);
          expect(out.channels[0]).toEqual((a.channels[0] as Float32Array).slice(skip));
          expect(out.channels[1]).toEqual((a.channels[1] as Float32Array).slice(skip));
        },
      ),
    );
  });
});
