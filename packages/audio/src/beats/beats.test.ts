import { composition, resolveAnchors } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { synthTrack } from '../../test/signals.ts';
import type { AudioData } from '../buffer.ts';
import { SAMPLE_RATE } from '../constants.ts';
import { detectBeats } from './analyze.ts';
import { beatAnchors, beatResolver, parseBeatRef } from './anchors.ts';

/** A drum-like click track: a short decaying noise burst and thump on every beat, accents on the bar. */
function clicks(bpm: number, seconds: number, start = 0.25, swing = 0): AudioData {
  const n = Math.round(seconds * SAMPLE_RATE);
  const x = new Float32Array(n);
  const period = 60 / bpm;
  let seed = 7;
  for (let b = 0; start + b * period < seconds - 0.1; b++) {
    const at = Math.round((start + b * period + (b % 2 === 1 ? swing : 0)) * SAMPLE_RATE);
    const accent = b % 4 === 0 ? 1 : 0.6;
    for (let i = 0; i < 2400 && at + i < n; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed / 4294967296) * 2 - 1;
      const env = Math.exp(-i / 200);
      x[at + i] = accent * env * (0.6 * noise + 0.4 * Math.sin((2 * Math.PI * 90 * i) / SAMPLE_RATE));
    }
  }
  return { sampleRate: SAMPLE_RATE, channels: [x, x.slice()] };
}

describe('beat detection', () => {
  for (const bpm of [92, 120, 128, 140]) {
    it(`finds the tempo and the beats of a ${bpm} BPM click track`, () => {
      const start = 0.25;
      const analysis = detectBeats(clicks(bpm, 12, start));
      expect(Math.abs(analysis.tempo - bpm) / bpm).toBeLessThan(0.02);
      const period = 60 / bpm;
      // Every detected beat lies within 10 ms of a true beat, and nearly all true beats are found.
      for (const t of analysis.beats) {
        const k = Math.round((t - start) / period);
        expect(Math.abs(t - (start + k * period))).toBeLessThan(0.01);
      }
      const expected = Math.floor((12 - 0.1 - start) / period) + 1;
      expect(analysis.beats.length).toBeGreaterThanOrEqual(expected - 2);
      expect(analysis.onsets.length).toBeGreaterThanOrEqual(expected - 2);
    });
  }

  it('finds the 120 BPM pulse of the mixed synth track, on the kicks', () => {
    const analysis = detectBeats(synthTrack(8));
    expect(Math.abs(analysis.tempo - 120)).toBeLessThan(2.4);
    expect(analysis.beats.length).toBeGreaterThanOrEqual(15);
    for (const t of analysis.beats) {
      const off = t - Math.round(t * 2) / 2;
      expect(Math.abs(off)).toBeLessThan(0.02);
      expect(t).toBeLessThanOrEqual(8);
    }
  });

  it('is deterministic and refuses signals that are too short', () => {
    const a = detectBeats(clicks(120, 6));
    const b = detectBeats(clicks(120, 6));
    expect(a.beats).toEqual(b.beats);
    expect(() => detectBeats({ sampleRate: SAMPLE_RATE, channels: [new Float32Array(1000)] })).toThrowError(
      expect.objectContaining({ code: 'OMNI_AUDIO_BAD_ANALYSIS' }),
    );
  });
});

describe('beats as anchors', () => {
  const analysis = {
    tempo: 120,
    period: 0.5,
    beats: [0.5, 1, 1.5, 2, 2.5],
    onsets: [0.5, 0.75, 1],
    envelope: new Float32Array(),
  };

  it('declares beat anchors with times, every n-th beat and with an offset', () => {
    expect(beatAnchors(analysis)['beat-2']).toEqual({ id: 'beat-2', kind: 'beat', ref: '2', time: 1.5 });
    expect(Object.keys(beatAnchors(analysis, { every: 2, prefix: 'bar' }))).toEqual(['bar-0', 'bar-2', 'bar-4']);
    expect(beatAnchors(analysis, { offset: 1 })['beat-0']?.time).toBe(1.5);
  });

  it('resolves declared beat anchors through core', async () => {
    const ir = composition({
      id: 'b',
      width: 10,
      height: 10,
      fps: 30,
      duration: 3,
      anchors: { drop: { kind: 'beat', ref: '3' }, flick: { kind: 'beat', ref: 'onset:1' } },
      children: [],
    });
    const resolved = await resolveAnchors(ir, { beat: beatResolver(analysis) });
    expect(resolved.anchors.drop?.time).toBe(2);
    expect(resolved.anchors.flick?.time).toBe(0.75);
    const bad = composition({
      id: 'b',
      width: 10,
      height: 10,
      fps: 30,
      duration: 3,
      anchors: { x: { kind: 'beat', ref: '9' } },
      children: [],
    });
    await expect(resolveAnchors(bad, { beat: beatResolver(analysis) })).rejects.toMatchObject({
      code: 'OMNI_AUDIO_BAD_ANALYSIS',
    });
    expect(parseBeatRef('downbeat')).toBeUndefined();
    expect(parseBeatRef('beat:4')).toEqual({ list: 'beats', index: 4 });
  });
});
