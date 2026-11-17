/** trimPath asks Skia only for trims it accepts: Skia's float32 view of the span decides, not the double's. */
import type { Path } from 'canvaskit-wasm';
import { describe, expect, it, vi } from 'vitest';
import { trimPath } from './stroke.ts';

function stubPath() {
  const out = { isEmpty: () => false, delete: () => undefined };
  const makeTrimmed = vi.fn(() => out);
  return { path: { makeTrimmed } as unknown as Path, makeTrimmed, out };
}

describe('trimPath', () => {
  it('keeps the whole path for an end a hair short of 1 (a finished write animation)', () => {
    const { path, makeTrimmed } = stubPath();
    expect(trimPath(path, { start: 0, end: 0.9999999999999999, offset: 0 })).toBe(path);
    expect(trimPath(path, { start: 0, end: 1 - 1e-9, offset: 0 })).toBe(path);
    expect(makeTrimmed).not.toHaveBeenCalled();
  });

  it('shows nothing for a span thinner than float32 can tell apart', () => {
    const { path, makeTrimmed } = stubPath();
    expect(trimPath(path, { start: 0.5, end: 0.5 + 1e-12, offset: 0 })).toBeNull();
    expect(makeTrimmed).not.toHaveBeenCalled();
  });

  it('keeps the whole path when a wrapping span leaves no gap in float32', () => {
    const { path, makeTrimmed } = stubPath();
    expect(trimPath(path, { start: 0.2, end: 1.2 - 1e-12, offset: 0 })).toBe(path);
    expect(makeTrimmed).not.toHaveBeenCalled();
  });

  it('still trims an ordinary span', () => {
    const { path, makeTrimmed, out } = stubPath();
    expect(trimPath(path, { start: 0.25, end: 0.75, offset: 0 })).toBe(out);
    expect(makeTrimmed).toHaveBeenCalledWith(0.25, 0.75, false);
  });

  it('draws the complement of the gap for a span that wraps', () => {
    const { path, makeTrimmed } = stubPath();
    trimPath(path, { start: 0.5, end: 0.75, offset: 0.4 });
    expect(makeTrimmed).toHaveBeenCalledWith(expect.closeTo(0.15, 6), expect.closeTo(0.9, 6), true);
  });
});
