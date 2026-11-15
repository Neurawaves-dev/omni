import { rng } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { db, sine } from '../../test/helpers.ts';
import { BLOCK, SAMPLE_RATE } from '../constants.ts';
import { type BIQUAD_TYPES, Biquad, biquadCoefficients, biquadMagnitude, defaultQ } from './biquad.ts';
import { Convolver } from './convolver.ts';
import { StereoDelay } from './delay.ts';
import { Compressor, compressorCurve, Ducker } from './dynamics.ts';
import { Fft } from './fft.ts';
import { generateImpulse } from './impulse.ts';
import { resampleChannel } from './resample.ts';
import { Svf } from './svf.ts';

function rms(x: Float32Array, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += (x[i] as number) ** 2;
  return Math.sqrt(s / (to - from));
}

describe('FFT', () => {
  it('matches a direct DFT and inverts exactly enough', () => {
    const n = 64;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    const r = rng(1, 'fft', 'x');
    for (let i = 0; i < n; i++) {
      re[i] = r.next() - 0.5;
      im[i] = r.next() - 0.5;
    }
    const xr = re.slice();
    const xi = im.slice();
    Fft.of(n).forward(re, im);
    for (const k of [0, 1, 7, 31, 63]) {
      let sr = 0;
      let si = 0;
      for (let t = 0; t < n; t++) {
        const a = (-2 * Math.PI * k * t) / n;
        sr += (xr[t] as number) * Math.cos(a) - (xi[t] as number) * Math.sin(a);
        si += (xr[t] as number) * Math.sin(a) + (xi[t] as number) * Math.cos(a);
      }
      expect(re[k]).toBeCloseTo(sr, 10);
      expect(im[k]).toBeCloseTo(si, 10);
    }
    Fft.of(n).inverse(re, im);
    for (let t = 0; t < n; t++) expect(re[t]).toBeCloseTo(xr[t] as number, 12);
  });
});

describe('biquad (RBJ cookbook)', () => {
  it('has the expected gain at its key frequencies', () => {
    const at = (type: (typeof BIQUAD_TYPES)[number], f: number, probe: number, gain = 0) =>
      db(biquadMagnitude(biquadCoefficients(type, f, defaultQ(type), gain), probe));
    expect(at('lowpass', 1000, 1000)).toBeCloseTo(-3.01, 1);
    expect(at('lowpass', 1000, 50)).toBeCloseTo(0, 1);
    expect(at('lowpass', 1000, 10_000)).toBeLessThan(-35);
    expect(at('highpass', 1000, 1000)).toBeCloseTo(-3.01, 1);
    expect(at('highpass', 1000, 100)).toBeLessThan(-35);
    expect(at('bandpass', 2000, 2000)).toBeCloseTo(0, 1);
    expect(at('notch', 2000, 2000)).toBeLessThan(-60);
    expect(at('peaking', 3000, 3000, 6)).toBeCloseTo(6, 1);
    expect(at('lowshelf', 200, 20, 6)).toBeCloseTo(6, 0);
    expect(at('highshelf', 5000, 18_000, -6)).toBeCloseTo(-6, 0);
  });

  it('filters a block the way its response says', () => {
    const b = new Biquad();
    b.set(biquadCoefficients('lowpass', 500, Math.SQRT1_2));
    const x = sine({ frequency: 4000, dbfs: 0, seconds: 0.2 });
    const l = (x.channels[0] as Float32Array).slice();
    const r = l.slice();
    b.process(l, r, l.length);
    const expected = biquadMagnitude(biquadCoefficients('lowpass', 500, Math.SQRT1_2), 4000);
    expect(rms(l, 2000) / rms(x.channels[0] as Float32Array, 2000)).toBeCloseTo(expected, 3);
    expect(r).toEqual(l);
  });
});

describe('state variable filter', () => {
  it('passes low frequencies in low-pass mode and stays stable while the cutoff sweeps', () => {
    const f = new Svf('lowpass');
    const n = SAMPLE_RATE;
    let max = 0;
    for (let i = 0; i < n; i++) {
      f.set(100 * 200 ** (i / n), 8, SAMPLE_RATE);
      const y = f.process(Math.sin((2 * Math.PI * 300 * i) / SAMPLE_RATE));
      max = Math.max(max, Math.abs(y));
    }
    expect(Number.isFinite(max)).toBe(true);
    expect(max).toBeLessThan(10);
  });
});

describe('convolver', () => {
  it('equals direct convolution, across both partition levels and many chunks', () => {
    const irL = new Float32Array(20_000);
    const irR = new Float32Array(20_000);
    const r = rng(2, 'conv', 'ir');
    for (let i = 0; i < irL.length; i++) {
      irL[i] = (r.next() - 0.5) * Math.exp(-i / 6000);
      irR[i] = (r.next() - 0.5) * Math.exp(-i / 4000);
    }
    const n = 30_080;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    const s = rng(2, 'conv', 'x');
    for (let i = 0; i < n; i++) {
      x[i] = s.next() - 0.5;
      y[i] = i % 300 === 0 ? 1 : 0;
    }
    const conv = new Convolver(irL, irR);
    const outL = new Float32Array(n);
    const outR = new Float32Array(n);
    const bl = new Float32Array(BLOCK);
    const br = new Float32Array(BLOCK);
    for (let at = 0; at + BLOCK <= n; at += BLOCK) {
      conv.process(x.subarray(at, at + BLOCK), y.subarray(at, at + BLOCK), bl, br);
      outL.set(bl, at);
      outR.set(br, at);
    }
    for (const i of [0, 1, 127, 128, 2047, 2048, 2049, 4100, 8191, 8192, 8193, 16_500, 24_576, 29_999]) {
      let dl = 0;
      let dr = 0;
      for (let k = 0; k <= i && k < irL.length; k++) {
        dl += (irL[k] as number) * (x[i - k] as number);
        dr += (irR[k] as number) * (y[i - k] as number);
      }
      expect(Math.abs((outL[i] as number) - dl)).toBeLessThan(1e-5);
      expect(Math.abs((outR[i] as number) - dr)).toBeLessThan(1e-5);
    }
  });

  it('generates seeded impulse responses with unit energy that decay at the set time', () => {
    const a = generateImpulse({ decay: 1, preDelay: 0.02, damping: 0.5 }, rng(1, 'ir', 'l'), rng(1, 'ir', 'r'));
    const b = generateImpulse({ decay: 1, preDelay: 0.02, damping: 0.5 }, rng(1, 'ir', 'l'), rng(1, 'ir', 'r'));
    const c = generateImpulse({ decay: 1, preDelay: 0.02, damping: 0.5 }, rng(2, 'ir', 'l'), rng(2, 'ir', 'r'));
    expect(a.l).toEqual(b.l);
    expect(a.l).not.toEqual(c.l);
    expect(a.l).not.toEqual(a.r);
    const energy = a.l.reduce((s, v) => s + v * v, 0);
    expect(energy).toBeCloseTo(1, 4);
    // Silence before the pre-delay, then roughly 60 dB of fall across the decay time.
    expect(a.l.subarray(0, 900).every((v) => v === 0)).toBe(true);
    const early = rms(a.l, 2000, 6800);
    const late = rms(a.l, 0.75 * SAMPLE_RATE, 0.85 * SAMPLE_RATE);
    expect(db(late / early)).toBeLessThan(-30);
  });
});

describe('delay', () => {
  it('echoes an impulse at the delay time, falling by the feedback each repeat', () => {
    const d = new StereoDelay({ feedback: 0.5, mix: 1, damping: 24_000, pingPong: false });
    const n = 3000;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    l[0] = 1;
    d.process(l, r, new Float64Array(n).fill(1000), n);
    expect(l[1000]).toBeCloseTo(1, 1);
    expect(l[2000]).toBeCloseTo(0.5, 1);
    expect(Math.abs(l[500] as number)).toBeLessThan(1e-6);
    expect(r.every((v) => v === 0)).toBe(true);
  });

  it('ping-pongs between the channels', () => {
    const d = new StereoDelay({ feedback: 0.5, mix: 1, damping: 24_000, pingPong: true });
    const n = 3200;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    l[0] = 1;
    d.process(l, r, new Float64Array(n).fill(1000), n);
    expect(l[1000]).toBeCloseTo(0.5, 1);
    expect(r[2000]).toBeCloseTo(0.25, 1);
    expect(Math.abs(r[1000] as number)).toBeLessThan(1e-3);
  });
});

describe('dynamics', () => {
  it('has the static compressor curve: below threshold 0 dB, above it the ratio, a smooth knee between', () => {
    const s = { threshold: -20, ratio: 4, knee: 6 };
    expect(compressorCurve(-40, s)).toBe(0);
    expect(compressorCurve(0, s)).toBeCloseTo(-15, 6);
    expect(compressorCurve(-20, s)).toBeCloseTo(-0.5625, 6);
    expect(compressorCurve(-23, s)).toBeCloseTo(0, 6);
  });

  it('settles to the static curve on a steady tone', () => {
    const c = new Compressor({ threshold: -20, ratio: 4, attack: 0.001, release: 0.05, knee: 0, makeup: 0 });
    const x = sine({ frequency: 1000, dbfs: -8, seconds: 0.5 });
    const l = (x.channels[0] as Float32Array).slice();
    const r = l.slice();
    c.process(l, r, l, r, l.length);
    // Peak detection: a -8 dBFS sine is 12 dB over; 4:1 leaves 3 dB, so the gain is about -9 dB.
    const gain = db(rms(l, 20_000) / rms(x.channels[0] as Float32Array, 20_000));
    expect(gain).toBeLessThan(-7);
    expect(gain).toBeGreaterThan(-10);
  });

  it('ducks by the amount while the sidechain is loud, and recovers to unity', () => {
    const d = new Ducker({ amount: 12, threshold: -40, attack: 0.01, release: 0.05, hold: 0 });
    let g = 1;
    for (let i = 0; i < SAMPLE_RATE / 2; i++) g = d.gain(0.5 * Math.sin(i / 10), 0);
    expect(db(g)).toBeCloseTo(-12, 1);
    for (let i = 0; i < SAMPLE_RATE; i++) g = d.gain(0, 0);
    expect(g).toBeGreaterThan(0.999);
    expect(g).toBeLessThanOrEqual(1);
  });
});

describe('resampler', () => {
  it('keeps a sine at its frequency and level from 44.1 kHz and 24 kHz', () => {
    for (const rate of [44_100, 24_000, 96_000]) {
      const n = rate;
      const x = new Float32Array(n);
      for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate);
      const y = resampleChannel(x, rate, SAMPLE_RATE);
      expect(y.length).toBe(SAMPLE_RATE);
      for (const i of [10_000, 24_000, 30_001]) {
        expect(y[i]).toBeCloseTo(0.5 * Math.sin((2 * Math.PI * 1000 * i) / SAMPLE_RATE), 2);
      }
    }
  });

  it('removes content above the new Nyquist frequency when downsampling', () => {
    const n = 96_000;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * 30_000 * i) / 96_000);
    const y = resampleChannel(x, 96_000, SAMPLE_RATE);
    expect(db(rms(y, 2000, 46_000))).toBeLessThan(-40);
  });
});
