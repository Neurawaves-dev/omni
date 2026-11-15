import { tween } from '@omni/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { scene, textOp } from '../test/helpers.ts';
import { measureText, type TextEngine, text, textReady } from './index.ts';

let engine: TextEngine;

beforeAll(async () => {
  engine = await textReady();
});

const LONG = 'Auto-fit keeps long headlines inside their box, whatever the copy says';

/** Does the text fit the box at this size? */
function fitsAt(size: number, width: number, height: number): boolean {
  const m = measureText({ text: LONG, size, weight: 700, width });
  const sp = m.data === null ? null : engine.layout(m.data.spec);
  return sp !== null && sp.height <= height + 1e-6 && sp.minIntrinsicWidth <= width + 1e-6;
}

describe('auto-fit', () => {
  it('shrinks to the largest size that fits, to 1/64 px', () => {
    const m = measureText({ text: LONG, size: 200, weight: 700, width: 600, height: 240, fit: 'shrink' });
    expect(m.overflow).toBe(false);
    expect(m.size).toBeLessThan(200);
    expect(fitsAt(m.size, 600, 240)).toBe(true);
    expect(fitsAt(m.size + 0.5, 600, 240)).toBe(false);
    expect(Math.abs(m.size * 64 - Math.round(m.size * 64))).toBeLessThan(1e-6);
    expect(m.box).toMatchObject({ width: 600, height: 240 });
  });

  it('never grows when shrinking, and grows up to maxSize when filling', () => {
    const small = measureText({ text: 'Hi', size: 40, width: 600, height: 300, fit: 'shrink' });
    expect(small.size).toBe(40);
    const filled = measureText({ text: 'Hi', size: 40, width: 600, height: 300, fit: 'fill', maxSize: 180 });
    expect(filled.size).toBe(180);
    const tall = measureText({ text: 'Hi', size: 40, width: 600, height: 300, fit: 'fill' });
    expect(tall.size).toBeGreaterThan(180);
    expect(tall.size).toBeLessThanOrEqual(300);
  });

  it('flags overflow when even minSize does not fit', () => {
    const m = measureText({ text: LONG, size: 80, width: 120, height: 20, fit: 'shrink', minSize: 12 });
    expect(m.overflow).toBe(true);
    expect(m.size).toBe(12);
  });

  it('places the text in the box with valign', () => {
    const top = measureText({ text: 'Hi', size: 40, width: 300, height: 200, valign: 'top', anchorX: 0, anchorY: 0 });
    const bottom = measureText({
      text: 'Hi',
      size: 40,
      width: 300,
      height: 200,
      valign: 'bottom',
      anchorX: 0,
      anchorY: 0,
    });
    expect(top.data?.origin[1]).toBe(0);
    expect(bottom.data?.origin[1]).toBeGreaterThan(100);
  });

  it('refits when the box animates, deterministically', () => {
    const ir = scene(
      [text({ id: 'fit', text: LONG, size: 120, width: tween(300, 900, { duration: 1 }), height: 200, fit: 'shrink' })],
      { width: 1000, height: 300 },
    );
    const sizes = [0, 0.25, 0.5, 0.75, 0.99].map((t) => textOp(ir, 'fit', t)?.data.size ?? 0);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThanOrEqual(sizes[i - 1] as number);
    expect(sizes[4]).toBeGreaterThan(sizes[0] as number);
    expect([0, 0.25, 0.5, 0.75, 0.99].map((t) => textOp(ir, 'fit', t)?.data.size ?? 0)).toEqual(sizes);
  });

  it('needs both width and height', () => {
    expect(() => measureText({ text: 'x', width: 100, fit: 'fill' })).toThrow(/needs both width and height/);
  });
});
