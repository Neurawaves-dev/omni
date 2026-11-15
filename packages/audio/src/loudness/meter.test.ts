import { describe, expect, it } from 'vitest';
import { db, pinkNoise, sine, sineSegments } from '../../test/helpers.ts';
import { biquadMagnitude } from '../dsp/biquad.ts';
import { channelTruePeak, OVERSAMPLE_PHASES, StereoPeakDetector } from '../dsp/oversample.ts';
import { integratedLoudness, K_WEIGHTING, measureLoudness } from './meter.ts';
import { LOUDNESS_TARGETS, loudnessTarget } from './targets.ts';

describe('K-weighting', () => {
  it('has the BS.1770-4 response: about +0.7 dB at 1 kHz, +4 dB shelf above 2 kHz, high-pass at 38 Hz', () => {
    const k = (f: number) => db(biquadMagnitude(K_WEIGHTING.shelf, f) * biquadMagnitude(K_WEIGHTING.highpass, f));
    expect(k(997)).toBeCloseTo(0.691, 1);
    expect(k(10_000)).toBeGreaterThan(3.9);
    expect(k(10_000)).toBeLessThan(4.1);
    expect(k(20)).toBeLessThan(-10);
    expect(k(100)).toBeGreaterThan(-1.5);
  });
});

describe('integrated loudness (EBU Tech 3341 test signals)', () => {
  it('reads a stereo 1 kHz sine at -23 dBFS as -23.0 LUFS (case 1) and -33 dBFS as -33.0 (case 2)', () => {
    expect(integratedLoudness(sine({ dbfs: -23, seconds: 20 }))).toBeCloseTo(-23, 1);
    expect(integratedLoudness(sine({ dbfs: -33, seconds: 20 }))).toBeCloseTo(-33, 1);
  });

  it('applies the relative gate (case 3: -36, -23, -36 dBFS for 10, 60 and 10 s)', () => {
    const value = integratedLoudness(
      sineSegments([
        [10, -36],
        [60, -23],
        [10, -36],
      ]),
    );
    expect(Math.abs(value + 23)).toBeLessThanOrEqual(0.1);
  });

  it('applies both gates (case 4: -72, -36, -23, -36, -72 dBFS)', () => {
    const value = integratedLoudness(
      sineSegments([
        [10, -72],
        [10, -36],
        [60, -23],
        [10, -36],
        [10, -72],
      ]),
    );
    expect(Math.abs(value + 23)).toBeLessThanOrEqual(0.1);
  });

  it('averages power across levels (case 5: -26, -20, -26 dBFS for 20, 20.1 and 20 s)', () => {
    const value = integratedLoudness(
      sineSegments([
        [20, -26],
        [20.1, -20],
        [20, -26],
      ]),
    );
    expect(Math.abs(value + 23)).toBeLessThanOrEqual(0.1);
  });

  it('returns -Infinity for silence and for signals under the absolute gate', () => {
    expect(integratedLoudness(sine({ dbfs: -120, seconds: 2 }))).toBe(-Infinity);
    expect(integratedLoudness({ sampleRate: 48_000, channels: [new Float32Array(48_000)] })).toBe(-Infinity);
  });

  it('reports momentary and short-term values, loudness range and peaks', () => {
    const report = measureLoudness(sine({ dbfs: -20, seconds: 5 }));
    expect(report.momentaryMax).toBeCloseTo(-20, 1);
    expect(report.shortTermMax).toBeCloseTo(-20, 1);
    expect(report.range).toBeLessThan(0.1);
    expect(report.samplePeak).toBeCloseTo(-20, 2);
    expect(report.truePeak).toBeCloseTo(-20, 1);
    expect(report.momentary.length).toBe(47);
    expect(report.shortTerm.length).toBe(21);
    const steps = measureLoudness(
      sineSegments([
        [10, -30],
        [10, -20],
      ]),
    );
    expect(steps.range).toBeGreaterThan(8);
    expect(steps.range).toBeLessThan(11);
  });

  it('refuses audio that is not at 48 kHz', () => {
    expect(() => integratedLoudness({ sampleRate: 44_100, channels: [new Float32Array(44_100)] })).toThrowError(
      expect.objectContaining({ code: 'OMNI_AUDIO_SAMPLE_RATE' }),
    );
  });
});

describe('true peak (4x oversampling)', () => {
  it('passes samples through at phase 0 and interpolates band-limited signals closely', () => {
    const x = sine({ frequency: 3000, dbfs: 0, seconds: 0.1 }).channels[0] as Float32Array;
    // Interpolated values between samples match the analytic sine away from the edges.
    for (let ph = 1; ph < 4; ph++) {
      const taps = OVERSAMPLE_PHASES[ph - 1] as Float64Array;
      for (const c of [400, 1000, 2500]) {
        let s = 0;
        for (let i = 0; i < 32; i++) s += (taps[i] as number) * (x[c - 15 + i] as number);
        const exact = Math.sin((2 * Math.PI * 3000 * (c + ph / 4)) / 48_000);
        expect(Math.abs(s - exact)).toBeLessThan(2e-3);
      }
    }
  });

  it('finds peaks between samples: a 12 kHz sine at 45 degrees peaks 3 dB above its samples', () => {
    const data = sine({ frequency: 12_000, dbfs: -6, seconds: 1, phase: Math.PI / 4, fade: 0.01 });
    const report = measureLoudness(data);
    expect(report.samplePeak).toBeCloseTo(-9.03, 1);
    expect(Math.abs(report.truePeak + 6)).toBeLessThan(0.3);
  });

  it('the streaming detector reports the same peaks as the offline meter', () => {
    const noise = pinkNoise({ seconds: 0.5, gainDb: 0 });
    const l = noise.channels[0] as Float32Array;
    const r = noise.channels[1] as Float32Array;
    const detector = new StereoPeakDetector();
    let streamed = 0;
    for (let i = 0; i < l.length + 32; i++) streamed = Math.max(streamed, detector.push(l[i] ?? 0, r[i] ?? 0));
    const offline = Math.max(channelTruePeak(l), channelTruePeak(r));
    expect(Math.abs(streamed - offline)).toBeLessThan(1e-12);
  });
});

describe('loudness targets', () => {
  it('cites a source for every row, or marks it unverified', () => {
    for (const t of LOUDNESS_TARGETS) {
      expect(t.source.length).toBeGreaterThan(10);
      if (t.verified) expect(t.source).toMatch(/^https:\/\//);
      else expect(t.source).toMatch(/^Unverified/);
      expect(t.integrated).toBeLessThan(0);
    }
    expect(loudnessTarget('spotify').integrated).toBe(-14);
    expect(loudnessTarget('ebu-r128')).toMatchObject({ integrated: -23, truePeak: -1, verified: true });
    expect(() => loudnessTarget('spotfy')).toThrowError(
      expect.objectContaining({ code: 'OMNI_AUDIO_UNKNOWN_PLATFORM' }),
    );
  });
});
