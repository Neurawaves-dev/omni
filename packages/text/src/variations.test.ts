/**
 * Variable font axes as animatable props. CanvasKit 0.42's Paragraph applies
 * TextStyle.fontVariations (SkParagraph FontArguments), so axes work in every
 * paragraph, multi-line ones included; no single-line Font fallback is needed.
 */
import { tween } from '@omni/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { inkSum, renderRgba, scene, textOp } from '../test/helpers.ts';
import { measureText, type TextEngine, text, textReady } from './index.ts';

let engine: TextEngine;

beforeAll(async () => {
  engine = await textReady();
});

const widthOf = (input: Parameters<typeof measureText>[0]): number => {
  const data = measureText(input).data;
  if (data === null) throw new Error('nothing laid out');
  return engine.layout(data.spec).longestLine;
};

describe('variable axes', () => {
  it('reach the shaper: wght changes advances and ink, on one line and on many', async () => {
    const light = widthOf({ text: 'Variable weight', size: 48, weight: 200 });
    const heavy = widthOf({ text: 'Variable weight', size: 48, weight: 900 });
    expect(heavy).toBeGreaterThan(light * 1.08);
    const wrapped = (weight: number) =>
      measureText({ text: 'Variable weight across several wrapped lines', size: 40, weight, width: 260 });
    expect(wrapped(900).lines).toBeGreaterThan(1);
    const inkLight = inkSum(
      await renderRgba(scene([text({ text: 'Weight', size: 64, weight: 200, fill: '#fff', x: 200, y: 100 })])),
    );
    const inkHeavy = inkSum(
      await renderRgba(scene([text({ text: 'Weight', size: 64, weight: 900, fill: '#fff', x: 200, y: 100 })])),
    );
    expect(inkHeavy).toBeGreaterThan(inkLight * 2);
  });

  it('animate: a weight tween thickens the text frame by frame', () => {
    const ir = scene([
      text({ id: 'w', text: 'Bolder', size: 48, weight: tween(100, 900, { duration: 1, easing: 'linear' }) }),
    ]);
    const widths = [0, 0.25, 0.5, 0.75, 0.99].map((t) => {
      const data = textOp(ir, 'w', t)?.data;
      if (data === undefined) throw new Error('no op');
      expect(data.spec.spans[0]?.style.variations.wght).toBeCloseTo(100 + 800 * t, 6);
      return engine.layout(data.spec).longestLine;
    });
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeGreaterThan(widths[i - 1] as number);
  });

  it('follow the size with an automatic optical size, unless it is set', () => {
    const perEm = (size: number, opticalSize?: number) =>
      widthOf({ text: 'Optical sizing', size, ...(opticalSize === undefined ? {} : { opticalSize }) }) / size;
    // Inter's display cut (opsz 32) is tighter than its text cut (opsz 14).
    expect(perEm(64)).toBeLessThan(perEm(14) - 0.01);
    expect(perEm(64, 14)).toBeCloseTo(perEm(14, 14), 2);
  });

  it('narrow with stretch (wdth) and accept other axes by tag', () => {
    expect(widthOf({ text: 'Condensed', font: 'Noto Sans', size: 48, stretch: 62.5 })).toBeLessThan(
      widthOf({ text: 'Condensed', font: 'Noto Sans', size: 48 }) * 0.85,
    );
    expect(measureText({ text: 'x', axes: { GRAD: 50 } }).data?.spec.spans[0]?.style.variations.GRAD).toBe(50);
  });
});
