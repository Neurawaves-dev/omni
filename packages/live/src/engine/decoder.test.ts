import { encodeWav } from '@omni/audio';
import { describe, expect, it } from 'vitest';
import { audioContextDecoder } from './decoder.ts';

const meta = (format: 'wav' | 'mp3', sampleRate: number) =>
  ({
    type: 'meta',
    id: 'x',
    timing: 'exact',
    format,
    mime: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
    sampleRate,
  }) as const;

/** MPEG-1 layer III, 64 kb/s, 44.1 kHz, mono frames of 208 bytes: an all-zero reserved frame, then speech. */
const frame = (fill: number) => {
  const f = new Uint8Array(208).fill(fill);
  f.set([0xff, 0xfb, 0x50, 0xc4], 0);
  return f;
};
const MP3 = new Uint8Array([...frame(0), ...frame(7)]);

describe('audioContextDecoder', () => {
  it('decodes WAV itself and MP3 through the context, without the MP3 priming', async () => {
    let calls = 0;
    const context = {
      decodeAudioData: async () => {
        calls++;
        return {
          numberOfChannels: 1,
          sampleRate: 44_100,
          getChannelData: () => Float32Array.from({ length: 5000 }, (_, i) => i),
        };
      },
    };
    const decode = audioContextDecoder(context);
    const wav = encodeWav({ sampleRate: 16_000, channels: [new Float32Array([0, 0.5, -0.5])] }, { format: 'f32' });
    const wavAudio = await decode(wav, meta('wav', 16_000));
    expect([...(wavAudio.channels[0] ?? [])]).toEqual([0, 0.5, -0.5]);
    expect(calls).toBe(0);
    const mp3 = await decode(MP3, meta('mp3', 44_100));
    expect(calls).toBe(1);
    expect(mp3.channels[0]?.[0]).toBe(2257);
    expect(mp3.channels[0]?.length).toBe(5000 - 2257);
    const untrimmed = await audioContextDecoder(context, { trimPriming: false })(MP3, meta('mp3', 44_100));
    expect(untrimmed.channels[0]?.[0]).toBe(0);
  });
});
