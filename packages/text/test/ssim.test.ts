import { describe, expect, it } from 'vitest';
import { bestAlignedSsim, crop, type Gray, inkBounds, ssim, toGray } from './ssim.ts';

function pattern(width: number, height: number, shift = 0): Gray {
  const data = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x - shift;
      data[y * width + x] = (Math.floor(u / 6) + Math.floor(y / 6)) % 2 === 0 ? 30 : 230;
    }
  }
  return { data, width, height };
}

describe('SSIM', () => {
  it('is 1 for identical images and lower for different ones', () => {
    const a = pattern(64, 48);
    expect(ssim(a, a)).toBeCloseTo(1, 12);
    const noisy = { ...a, data: a.data.map((v, i) => Math.min(255, Math.max(0, v + ((i * 7919) % 121) - 60))) };
    const s = ssim(a, noisy);
    expect(s).toBeLessThan(0.98);
    expect(s).toBeGreaterThan(0.5);
    expect(ssim(a, pattern(64, 48, 3))).toBeLessThan(0.5);
  });

  it('finds the shift that aligns two images', () => {
    const a = pattern(80, 60);
    const b = pattern(80, 60, 2);
    const best = bestAlignedSsim(a, b, 4);
    expect(best.dx).toBe(2);
    expect(best.dy).toBe(0);
    expect(best.ssim).toBeCloseTo(1, 9);
  });

  it('reads RGBA over white, crops with white outside, and finds ink bounds', () => {
    const rgba = new Uint8Array(4 * 4 * 3).fill(255);
    rgba.set([0, 0, 0, 255], (1 * 4 + 2) * 4);
    rgba.set([0, 0, 0, 0], (2 * 4 + 1) * 4);
    const g = toGray(rgba, 4, 3);
    expect(g.data[1 * 4 + 2]).toBeCloseTo(0);
    expect(g.data[2 * 4 + 1]).toBeCloseTo(255);
    expect(inkBounds(g)).toEqual({ l: 2, t: 1, r: 3, b: 2 });
    expect(crop(g, 2, 1, 3, 2).data[0]).toBeCloseTo(0);
    expect(crop(g, 2, 1, 3, 2).data[2]).toBe(255);
  });
});
