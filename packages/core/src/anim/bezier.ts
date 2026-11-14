/**
 * Cubic-bezier timing curves from (0, 0) to (1, 1), as in CSS. Solves x(u) = t
 * with Newton's method (at most 8 iterations), falling back to bisection
 * (20 iterations). The iteration counts are fixed, so results are deterministic.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (u: number): number => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u: number): number => ((ay * u + by) * u + cy) * u;
  const slopeX = (u: number): number => (3 * ax * u + 2 * bx) * u + cx;

  const solve = (t: number): number => {
    let u = t;
    for (let i = 0; i < 8; i++) {
      const error = sampleX(u) - t;
      if (Math.abs(error) < 1e-12) return u;
      const slope = slopeX(u);
      if (Math.abs(slope) < 1e-9) break;
      u -= error / slope;
    }
    if (u >= 0 && u <= 1 && Math.abs(sampleX(u) - t) < 1e-9) return u;
    let lo = 0;
    let hi = 1;
    u = t;
    for (let i = 0; i < 20; i++) {
      const x = sampleX(u);
      if (Math.abs(x - t) < 1e-12) return u;
      if (x < t) lo = u;
      else hi = u;
      u = (lo + hi) / 2;
    }
    return u;
  };

  return (t: number): number => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return sampleY(solve(t));
  };
}
