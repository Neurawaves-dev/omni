import { describe, expect, it } from 'vitest';
import { energyVad } from './energy.ts';
import { LinearResampler } from './mic.ts';
import { type OrtLike, type OrtTensorLike, sileroVad } from './silero.ts';

const RATE = 16_000;

/** Frames of noise at `noiseDb`, then a tone at `toneDb` for `toneSeconds`, then noise again. */
function signal(noiseDb: number, toneDb: number, before: number, toneSeconds: number, after: number): Float32Array[] {
  const frames: Float32Array[] = [];
  const total = Math.round(((before + toneSeconds + after) * RATE) / 512);
  let seed = 7;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return (seed / 2 ** 31) * 2 - 1;
  };
  for (let f = 0; f < total; f++) {
    const frame = new Float32Array(512);
    for (let i = 0; i < 512; i++) {
      const t = (f * 512 + i) / RATE;
      const inTone = t >= before && t < before + toneSeconds;
      const amp = 10 ** ((inTone ? toneDb : noiseDb) / 20) * Math.SQRT2;
      frame[i] = inTone ? amp * Math.sin(2 * Math.PI * 220 * t) : (amp * noise()) / Math.SQRT2;
    }
    frames.push(frame);
  }
  return frames;
}

describe('energy VAD', () => {
  it('finds one utterance over room noise, after the minimum length, ending after the hangover', () => {
    const vad = energyVad();
    const decisions: [number, string][] = [];
    signal(-60, -20, 1, 1.5, 1.5).forEach((frame, i) => {
      const d = vad.process(frame) as string | null;
      if (d !== null) decisions.push([(i * 512) / RATE, d]);
    });
    expect(decisions.map((d) => d[1])).toEqual(['start', 'end']);
    const [start, end] = decisions.map((d) => d[0]) as [number, number];
    expect(start).toBeGreaterThanOrEqual(1);
    expect(start).toBeLessThan(1 + 0.12 + 0.07);
    expect(end).toBeGreaterThanOrEqual(2.5 + 0.45);
    expect(end).toBeLessThan(2.5 + 0.6);
    expect(vad.floor).toBeLessThan(-55);
  });

  it('ignores a click shorter than the minimum speech length, and steady loud noise once learned', () => {
    const vad = energyVad();
    const click = signal(-60, -10, 0.5, 0.05, 0.5).map((f) => vad.process(f));
    expect(click.filter((d) => d !== null)).toEqual([]);
    vad.reset();
    const hum = energyVad({ threshold: -80 });
    const decisions = signal(-30, -30, 0, 0, 3)
      .map((f) => hum.process(f))
      .filter((d) => d !== null);
    // A steady -30 dB floor is learned, not called speech (at most one false start while learning).
    expect(decisions.length).toBeLessThanOrEqual(2);
  });
});

describe('Silero adapter', () => {
  it('feeds the v5 interface (64 samples of context, state, sr) and applies hysteresis', async () => {
    const calls: { input: number[]; dims: readonly number[]; state: number; sr: unknown }[] = [];
    let probabilities = [0.1, 0.9, 0.9, 0.9, 0.9, 0.4, 0.2, 0.2];
    class Tensor implements OrtTensorLike {
      readonly type: string;
      readonly data: Float32Array | BigInt64Array;
      readonly dims: readonly number[];
      constructor(type: string, data: Float32Array | BigInt64Array, dims: readonly number[]) {
        this.type = type;
        this.data = data;
        this.dims = dims;
      }
    }
    const ort: OrtLike = {
      Tensor,
      InferenceSession: {
        async create(model) {
          expect(model).toBe('/models/vad.onnx');
          return {
            async run(feeds) {
              const input = feeds.input as Tensor;
              calls.push({
                input: [...(input.data as Float32Array).slice(0, 66)],
                dims: input.dims,
                state: (feeds.state as Tensor).data[0] as number,
                sr: (feeds.sr as Tensor).data[0],
              });
              const p = probabilities.shift() ?? 0;
              return {
                output: new Tensor('float32', Float32Array.from([p]), [1, 1]),
                stateN: new Tensor('float32', new Float32Array(256).fill(calls.length), [2, 1, 128]),
              };
            },
          };
        },
      },
    };
    const vad = await sileroVad({ ort, model: '/models/vad.onnx', minSpeech: 0.064, hangover: 0.064 });
    const frame = (v: number) => new Float32Array(512).fill(v);
    const out = [];
    for (let i = 0; i < 8; i++) out.push(await vad.process(frame(i + 1)));
    expect(out).toEqual([null, null, 'start', null, null, null, null, 'end']);
    expect(calls[0]?.dims).toEqual([1, 576]);
    expect(calls[0]?.sr).toBe(16000n);
    // The first call's context is silence; the second starts with the last 64 samples of the first frame.
    expect(calls[0]?.input.slice(63, 66)).toEqual([0, 1, 1]);
    expect(calls[1]?.input.slice(63, 66)).toEqual([1, 2, 2]);
    // The state carries over between calls.
    expect(calls.map((c) => c.state).slice(0, 3)).toEqual([0, 1, 2]);
    vad.reset();
    probabilities = [0.1];
    await vad.process(frame(1));
    expect(calls.at(-1)?.state).toBe(0);
  });

  it('reports a model that does not load as OMNI_LIVE_VAD', async () => {
    const ort = {
      Tensor: class {},
      InferenceSession: {
        create: async () => {
          throw new Error('404');
        },
      },
    } as unknown as OrtLike;
    await expect(sileroVad({ ort, model: '/missing.onnx' })).rejects.toMatchObject({ code: 'OMNI_LIVE_VAD' });
  });
});

describe('linear resampler', () => {
  it('turns 48 kHz blocks into 16 kHz without gaps between blocks', () => {
    const r = new LinearResampler(48_000, 16_000);
    const ramp = Float32Array.from({ length: 48_000 }, (_, i) => i);
    const out: number[] = [];
    for (let at = 0; at < ramp.length; at += 128) out.push(...r.push(ramp.subarray(at, at + 128)));
    expect(out.length).toBe(16_000);
    out.forEach((v, i) => {
      expect(v).toBeCloseTo(i * 3, 6);
    });
  });
});
