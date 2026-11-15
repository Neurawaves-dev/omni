import { type OmniError, rng } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { db, sameBits } from '../../test/helpers.ts';
import { SAMPLE_RATE } from '../constants.ts';
import { Fft, hann } from '../dsp/fft.ts';
import { channelTruePeak } from '../dsp/oversample.ts';
import { Curve, Envelope } from './envelope.ts';
import { Noise } from './noise.ts';
import { Oscillator, type Wave } from './oscillator.ts';
import { checkPalette, DEFAULT_PALETTE, paletteSound, SOUND_ROLES } from './palette.ts';
import { PRESET_NAMES, PRESETS } from './presets.ts';
import { checkRecipe, validRecipe } from './recipe.ts';
import { expandPlay } from './triggers.ts';
import { renderRecipe, SynthVoice } from './voice.ts';

/** Power spectrum (dB) of a Hann-windowed frame. */
function spectrum(x: Float32Array, n = 8192): Float64Array {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const w = hann(n);
  for (let i = 0; i < n; i++) re[i] = (x[i] as number) * (w[i] as number);
  Fft.of(n).forward(re, im);
  const out = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) out[k] = 10 * Math.log10((re[k] as number) ** 2 + (im[k] as number) ** 2 + 1e-30);
  return out;
}

function render(wave: Wave, f: number, n = 8192, naive = false): Float32Array {
  const x = new Float32Array(n);
  const osc = new Oscillator(wave);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    if (naive) {
      x[i] = wave === 'saw' ? 2 * phase - 1 : phase < 0.5 ? 1 : -1;
      phase = (phase + f / SAMPLE_RATE) % 1;
    } else x[i] = osc.next(f, SAMPLE_RATE);
  }
  return x;
}

/** Share of power, in dB, in components that are not harmonics of f (aliases). */
function aliasPower(x: Float32Array, f: number): number {
  const s = spectrum(x);
  const n = 8192;
  let alias = 0;
  let total = 0;
  for (let k = 4; k < n / 2 - 4; k++) {
    const p = 10 ** ((s[k] as number) / 10);
    total += p;
    const h = (k * SAMPLE_RATE) / n / f;
    if (Math.abs(h - Math.round(h)) * f >= 60) alias += p;
  }
  return 10 * Math.log10(alias / total);
}

describe('oscillators', () => {
  it('polyBLEP saw and square alias far less than naive ones', () => {
    for (const wave of ['saw', 'square'] as const) {
      for (const f of [440, 1244.5, 3135.96]) {
        const blep = aliasPower(render(wave, f), f);
        const naive = aliasPower(render(wave, f, 8192, true), f);
        expect(blep, `${wave} at ${f} Hz`).toBeLessThan(naive - 6);
      }
    }
  });

  it('produces bounded waves with the right shapes', () => {
    for (const wave of ['sine', 'triangle', 'saw', 'square', 'pulse'] as const) {
      const x = render(wave, 220, 4800);
      const peak = Math.max(...x.map(Math.abs));
      expect(peak).toBeGreaterThan(0.9);
      expect(peak).toBeLessThan(1.25);
      const mean = x.reduce((a, b) => a + b, 0) / x.length;
      expect(Math.abs(mean)).toBeLessThan(0.05);
    }
  });
});

describe('noise', () => {
  it('is seeded: the same stream repeats, another differs', () => {
    const a = new Float32Array(1000);
    const b = new Float32Array(1000);
    const c = new Float32Array(1000);
    new Noise('pink', rng(1, 'n', 'a')).fill(a);
    new Noise('pink', rng(1, 'n', 'a')).fill(b);
    new Noise('pink', rng(1, 'n', 'b')).fill(c);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it('has the slope of its color: white flat, pink -3 dB and brown -6 dB per octave', () => {
    const slope = (color: 'white' | 'pink' | 'brown'): number => {
      const noise = new Noise(color, rng(3, 'slope', color));
      let low = 0;
      let high = 0;
      for (let frame = 0; frame < 40; frame++) {
        const x = new Float32Array(8192);
        noise.fill(x);
        const s = spectrum(x);
        // Average power in the octaves around 500 Hz and 4 kHz (three octaves apart).
        for (let k = 64; k < 128; k++) low += 10 ** ((s[k] as number) / 10) / 64;
        for (let k = 512; k < 1024; k++) high += 10 ** ((s[k] as number) / 10) / 512;
      }
      return (10 * Math.log10(high / low)) / 3;
    };
    expect(Math.abs(slope('white'))).toBeLessThan(0.5);
    expect(slope('pink')).toBeCloseTo(-3, 0);
    expect(slope('brown')).toBeLessThan(-5);
    expect(slope('brown')).toBeGreaterThan(-7);
  });
});

describe('envelopes and curves', () => {
  it('runs attack, decay, sustain and release', () => {
    const e = new Envelope({ attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.3, curve: 'linear' }, 1);
    expect(e.at(0)).toBe(0);
    expect(e.at(0.05)).toBeCloseTo(0.5, 6);
    expect(e.at(0.1)).toBeCloseTo(1, 6);
    expect(e.at(0.2)).toBeCloseTo(0.75, 6);
    expect(e.at(0.6)).toBe(0.5);
    expect(e.at(1.15)).toBeCloseTo(0.25, 6);
    expect(e.at(1.3)).toBe(0);
    expect(e.length).toBeCloseTo(1.3, 9);
  });

  it('releases from wherever the gate closes, and exponential segments end exactly at their target', () => {
    const e = new Envelope({ attack: 0.5, decay: 0.1, sustain: 0, release: 0.1 }, 0.25);
    expect(e.at(0.25)).toBeCloseTo(0.5, 6);
    expect(e.at(0.3)).toBeLessThan(0.5);
    expect(e.at(0.35)).toBe(0);
  });

  it('interpolates breakpoints linearly or exponentially', () => {
    const lin = new Curve({
      points: [
        [0, 100],
        [1, 300],
      ],
    });
    const exp = new Curve({
      points: [
        [0, 100],
        [1, 400],
      ],
      shape: 'exponential',
    });
    expect(lin.at(-1)).toBe(100);
    expect(lin.at(0.5)).toBe(200);
    expect(exp.at(0.5)).toBeCloseTo(200, 9);
    expect(exp.at(2)).toBe(400);
    expect(new Curve(440, 2).at(3)).toBe(880);
  });
});

describe('recipes and presets', () => {
  it('ships every named preset, each peaking near -6 dBFS and lasting what it says', () => {
    expect([...PRESET_NAMES].sort()).toEqual(Object.keys(PRESETS).sort());
    for (const name of PRESET_NAMES) {
      const recipe = validRecipe(PRESETS[name], name);
      const triggers = expandPlay({ start: 0, recipe, ratio: 1, amplitude: 1, gate: recipe.duration }, (key) =>
        rng(0, `preset/${name}`, key),
      );
      const voices = triggers.map((t) => new SynthVoice(t));
      const end = Math.max(...voices.map((v) => v.end));
      const l = new Float32Array(end);
      const r = new Float32Array(end);
      for (const v of voices) v.render(l, r, 0, end);
      const peak = db(Math.max(channelTruePeak(l), channelTruePeak(r)));
      expect(peak, name).toBeGreaterThan(-8);
      expect(peak, name).toBeLessThan(-4);
      expect(end / SAMPLE_RATE, name).toBeLessThan(3);
    }
  });

  it('renders the same samples in any block split', () => {
    const recipe = PRESETS.riser;
    const stream = (layer: number) => rng(4, 'split', `l${layer}`);
    const whole = renderRecipe(recipe, { stream });
    const voice = new SynthVoice({ start: 0, recipe, ratio: 1, amplitude: 1, gate: recipe.duration, stream });
    const l = new Float32Array(voice.end);
    const r = new Float32Array(voice.end);
    const cl = new Float32Array(77);
    const cr = new Float32Array(77);
    for (let at = 0; at < voice.end; at += 77) {
      const n = Math.min(77, voice.end - at);
      cl.fill(0);
      cr.fill(0);
      voice.render(cl, cr, at, n);
      l.set(cl.subarray(0, n), at);
      r.set(cr.subarray(0, n), at);
    }
    expect(
      sameBits(
        { sampleRate: SAMPLE_RATE, channels: [l, r] },
        { sampleRate: SAMPLE_RATE, channels: [whole.l, whole.r] },
      ),
    ).toBe(true);
  });

  it('spreads repeats with seeded jitter', () => {
    const triggers = expandPlay(
      { start: 1000, recipe: PRESETS.typing, ratio: 1, amplitude: 1, gate: PRESETS.typing.duration },
      (key) => rng(9, 'typing', key),
    );
    expect(triggers).toHaveLength(7);
    const starts = triggers.map((t) => t.start);
    expect(starts[0]).toBeGreaterThanOrEqual(1000);
    for (let i = 1; i < starts.length; i++)
      expect((starts[i] as number) - (starts[i - 1] as number)).toBeGreaterThan(0.04 * SAMPLE_RATE);
    expect(new Set(triggers.map((t) => t.ratio)).size).toBe(7);
  });

  it('reports every problem of a bad recipe with its path', () => {
    const issues: OmniError[] = [];
    checkRecipe(
      { duration: 0, layers: [{ source: { type: 'osc', wave: 'sqaure', freq: -5 } }, { source: { type: 'noise' } }] },
      'r',
      issues,
    );
    expect(issues.map((i) => i.path)).toEqual([
      'r.duration',
      'r.layers[0].source.wave',
      'r.layers[0].source.freq',
      'r.layers[1].source.color',
    ]);
    expect(issues[1]?.message).toContain('Did you mean "square"?');
    expect(() => validRecipe({ duration: 1, layers: [] })).toThrowError(
      expect.objectContaining({ code: 'OMNI_AUDIO_BAD_RECIPE' }),
    );
  });
});

describe('sound palettes', () => {
  it('maps every role to a preset in the default palette', () => {
    for (const role of SOUND_ROLES) {
      const sound = paletteSound(role);
      expect(sound.preset).not.toBeNull();
      expect(sound.gain).toBe(0);
    }
  });

  it('lets a theme palette override roles with gain and pitch, falling back to the default', () => {
    const palette = {
      id: 'clay',
      gain: -3,
      sounds: { appear: { sound: 'tick' as const, pitch: -5 }, hit: { sound: PRESETS.pop, gain: 2 } },
    };
    expect(paletteSound('appear', palette)).toMatchObject({ preset: 'tick', gain: -3, pitch: -5 });
    expect(paletteSound('hit', palette)).toMatchObject({ preset: null, gain: -1, recipe: PRESETS.pop });
    expect(paletteSound('success', palette)).toMatchObject({ preset: 'success', gain: -3 });
    expect(DEFAULT_PALETTE.sounds.transition?.sound).toBe('whoosh');
  });

  it('rejects unknown roles and presets', () => {
    const issues: OmniError[] = [];
    checkPalette({ id: 'x', sounds: { apear: { sound: 'pop' }, hit: { sound: 'kaboom' } } }, issues);
    expect(issues.map((i) => i.code)).toEqual(['OMNI_AUDIO_BAD_PALETTE', 'OMNI_AUDIO_BAD_PALETTE']);
    expect(issues[0]?.message).toContain('Did you mean "appear"?');
    expect(() => paletteSound('boom' as never)).toThrowError(
      expect.objectContaining({ code: 'OMNI_AUDIO_BAD_PALETTE' }),
    );
  });
});
