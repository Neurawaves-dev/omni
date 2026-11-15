/**
 * Golden test for the text reference scene examples/spine/type.ts: the
 * sampled frames hash to the committed values, a second render (fresh
 * renderer, frames in reverse order) gives byte-identical frames (P1), the
 * scene uses each text feature it is meant to show, and no glyph is missing.
 */
import { evaluate } from '@omni/core';
import { findMissingGlyphs, findMissingGlyphsIn, type TextOpData, textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import type from '../spine/type.ts';
import { environment, hashFrames, readGolden, TYPE_FRAMES } from './golden.ts';

beforeAll(async () => {
  await textReady();
});

const opAt = (t: number, id: string): TextOpData | undefined => {
  const op = evaluate(type, t).ops.find((o) => o.id === id && o.op === 'custom');
  return op?.op === 'custom' ? (op.data as unknown as TextOpData) : undefined;
};
const modeAt = (t: number, id: string): string | undefined => opAt(t, id)?.mode;

describe('reference scene spine/type', () => {
  it('is 8 s at 1080p30', () => {
    expect(type).toMatchObject({ width: 1920, height: 1080, fps: { num: 30, den: 1 }, durationFrames: 240 });
  });

  it('shows each text feature: word units, the Arabic mask, mixed direction, auto-fit and a curve', () => {
    expect(modeAt(1.0, 'headline')).toBe('units');
    expect(modeAt(2.5, 'arabic')).toBe('mask');
    expect(modeAt(3.6, 'mixed')).toBe('units');
    expect(modeAt(6.0, 'on-curve')).toBe('path');
    const fitSize = (t: number) => opAt(t, 'fit')?.size ?? 0;
    expect(fitSize(7.5)).toBeGreaterThan(fitSize(5.0) * 1.2);
    expect(modeAt(7.9, 'arabic')).toBe('static');
    expect(findMissingGlyphsIn(type)).toEqual([]);
    for (const id of ['arabic', 'mixed']) expect(findMissingGlyphs(type.nodes[id] as never)).toEqual([]);
  });

  it('matches the golden frame hashes, and renders them identically twice', async () => {
    const golden = readGolden('spine-type');
    const first = await hashFrames(type, TYPE_FRAMES, '.');
    const second = await hashFrames(type, [...TYPE_FRAMES].reverse(), '.');
    expect(second).toEqual(first);
    const recorded = JSON.stringify(golden.recordedWith);
    const now = JSON.stringify(environment());
    for (const frame of TYPE_FRAMES) {
      expect(first[String(frame)], `frame ${frame} (recorded with ${recorded}, now ${now})`).toBe(
        golden.frames[String(frame)],
      );
    }
  });
});
