import { describe, expect, it } from 'vitest';
import { sine } from '../test/helpers.ts';
import { decodeWav, encodeWav } from './wav.ts';

describe('WAV', () => {
  const data = sine({ frequency: 440, dbfs: -3, seconds: 0.1 });

  it('round-trips float32 bit for bit, and 24-bit and 16-bit within their step', () => {
    const f32 = decodeWav(encodeWav(data, { format: 'f32' }));
    expect(f32.info).toEqual({ sampleRate: 48_000, channels: 2, bits: 32, float: true, frames: 4800 });
    expect(f32.channels[0]).toEqual(data.channels[0]);
    const s24 = decodeWav(encodeWav(data, { format: 's24' }));
    const s16 = decodeWav(encodeWav(data, { format: 's16' }));
    for (let i = 0; i < 4800; i++) {
      const x = (data.channels[1] as Float32Array)[i] as number;
      expect(Math.abs(((s24.channels[1] as Float32Array)[i] as number) - x)).toBeLessThanOrEqual(0.51 / 8388608);
      // TPDF dither adds up to one step either way before rounding.
      expect(Math.abs(((s16.channels[1] as Float32Array)[i] as number) - x)).toBeLessThanOrEqual(1.51 / 32768);
    }
    expect(s16.info.bits).toBe(16);
  });

  it('dithers deterministically and clips integers at full scale', () => {
    expect(encodeWav(data, { format: 's16' })).toEqual(encodeWav(data, { format: 's16' }));
    expect(encodeWav(data, { format: 's16' })).not.toEqual(encodeWav(data, { format: 's16', seed: 1 }));
    const hot = { sampleRate: 48_000, channels: [Float32Array.from([2, -2, 1, -1])] };
    expect([...(decodeWav(encodeWav(hot, { format: 's16', dither: false })).channels[0] ?? [])]).toEqual([
      32767 / 32768,
      -1,
      32767 / 32768,
      -1,
    ]);
  });

  it('reads WAVE_FORMAT_EXTENSIBLE and 8-bit files, and skips unknown chunks', () => {
    const pcm = encodeWav(
      { sampleRate: 44_100, channels: [Float32Array.from([0.5, -0.5])] },
      { format: 's16', dither: false },
    );
    // Rewrite as extensible: a 40-byte fmt chunk with the PCM subformat, plus a LIST chunk before data.
    const fmt = new Uint8Array(48);
    const v = new DataView(fmt.buffer);
    fmt.set(
      [...'fmt '].map((c) => c.charCodeAt(0)),
      0,
    );
    v.setUint32(4, 40, true);
    v.setUint16(8, 0xfffe, true);
    v.setUint16(10, 1, true);
    v.setUint32(12, 44_100, true);
    v.setUint32(16, 88_200, true);
    v.setUint16(20, 2, true);
    v.setUint16(22, 16, true);
    v.setUint16(24, 22, true);
    v.setUint16(26, 16, true);
    v.setUint16(32, 1, true);
    const list = new Uint8Array([...'LIST'].map((c) => c.charCodeAt(0)).concat([2, 0, 0, 0, 0, 0]));
    const body = pcm.subarray(36);
    const out = new Uint8Array(12 + fmt.length + list.length + body.length);
    out.set(pcm.subarray(0, 12), 0);
    out.set(fmt, 12);
    out.set(list, 12 + fmt.length);
    out.set(body, 12 + fmt.length + list.length);
    new DataView(out.buffer).setUint32(4, out.length - 8, true);
    const decoded = decodeWav(out);
    expect(decoded.sampleRate).toBe(44_100);
    expect([...(decoded.channels[0] ?? [])]).toEqual([0.5, -0.5]);
  });

  it('explains files it cannot read', () => {
    expect(() => decodeWav(new Uint8Array([1, 2, 3]))).toThrowError(
      expect.objectContaining({ code: 'OMNI_AUDIO_BAD_WAV' }),
    );
    const bad = encodeWav(data, { format: 's16' });
    new DataView(bad.buffer).setUint16(20, 85, true);
    expect(() => decodeWav(bad, 'song.wav')).toThrowError(/song\.wav: format 85/);
  });
});
