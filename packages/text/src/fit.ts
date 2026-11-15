/**
 * Auto-fit: the largest scale of a paragraph's sizes that fits a box, by
 * binary search on the font size (design section 6). A size fits when the
 * paragraph, wrapped at the box width, is no taller than the box, no word is
 * wider than the box, and maxLines does not cut it. Probes are measured and
 * deleted, results are memoized per spec and box, and the final size is
 * rounded down to 1/64 px so the same box always gives the same paragraph.
 */
import { canonicalJson } from '@omni/core';
import type { TextEngine } from './engine.ts';
import type { ParagraphSpec } from './paragraph.ts';

export type FitMode = 'none' | 'shrink' | 'fill';

export type FitRequest = {
  mode: Exclude<FitMode, 'none'>;
  width: number;
  height: number;
  /** The size the scale multiplies (the node's resolved size). */
  baseSize: number;
  minSize: number;
  /** Largest size for "fill". "shrink" never goes above baseSize. */
  maxSize: number;
};

export type FitResult = { scale: number; size: number; overflow: boolean };

const ITERATIONS = 16;
const EPS = 1e-6;

/** Find the scale for `spec(scale)` to fit the box. */
export function fitScale(engine: TextEngine, spec: (scale: number) => ParagraphSpec, req: FitRequest): FitResult {
  const base = Math.max(req.baseSize, EPS);
  const top = req.mode === 'shrink' ? base : Math.max(req.maxSize, req.minSize);
  const lo0 = Math.min(req.minSize, top) / base;
  const hi0 = top / base;
  const key = canonicalJson({ spec: spec(1), req });
  const fits = (scale: number): boolean => {
    const m = engine.measure(spec(scale));
    return m.height <= req.height + EPS && m.minIntrinsicWidth <= req.width + EPS && !m.exceeded;
  };
  const encoded = engine.fitMemo(key, () => {
    if (fits(hi0)) return hi0;
    if (!fits(lo0)) return -lo0;
    let lo = lo0;
    let hi = hi0;
    for (let i = 0; i < ITERATIONS; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    return Math.floor(lo * base * 64) / 64 / base;
  });
  const overflow = encoded < 0;
  const scale = Math.abs(encoded);
  return { scale, size: scale * base, overflow };
}
