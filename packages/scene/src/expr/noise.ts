/**
 * Seeded gradient noise for noise() and wiggle(). The seed is a 32-bit
 * value drawn from core's rng(seed, nodeId, prop), and lattice gradients
 * come from an integer hash of it, so noise is smooth, deterministic and
 * independent per node and prop. Pure integer and float arithmetic: no
 * clock, no Math.random.
 */

/** A 32-bit integer hash (the lowbias32 finalizer) of a seed and two lattice coordinates. */
function hash(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

const fade = (u: number): number => u * u * u * (u * (u * 6 - 15) + 10);
const clamp1 = (v: number): number => (v < -1 ? -1 : Math.min(v, 1));

/** One-dimensional gradient noise in [-1, 1]; 0 at every integer. */
export function noise1(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const g0 = (hash(seed, i, 0) / 0xffffffff) * 2 - 1;
  const g1 = (hash(seed, i + 1, 0) / 0xffffffff) * 2 - 1;
  const a = g0 * f;
  const b = g1 * (f - 1);
  return clamp1((a + (b - a) * fade(f)) * 2);
}

/** Two-dimensional gradient noise in [-1, 1]. */
export function noise2(seed: number, x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const dot = (ci: number, cj: number, dx: number, dy: number): number => {
    const angle = (hash(seed, ci, cj) / 0xffffffff) * Math.PI * 2;
    return Math.cos(angle) * dx + Math.sin(angle) * dy;
  };
  const n00 = dot(i, j, fx, fy);
  const n10 = dot(i + 1, j, fx - 1, fy);
  const n01 = dot(i, j + 1, fx, fy - 1);
  const n11 = dot(i + 1, j + 1, fx - 1, fy - 1);
  const u = fade(fx);
  const v = fade(fy);
  const top = n00 + (n10 - n00) * u;
  const bottom = n01 + (n11 - n01) * u;
  return clamp1((top + (bottom - top) * v) * Math.SQRT2);
}

/** Fractal noise over time: octaves of noise1 at doubling frequency and halving amplitude, scaled to stay within amp. */
export function wiggle(seed: number, t: number, frequency: number, amplitude: number, octaves: number): number {
  let sum = 0;
  let norm = 0;
  let a = 1;
  let f = frequency;
  for (let k = 0; k < octaves; k++) {
    sum += a * noise1((seed + Math.imul(k, 0x9e3779b9)) >>> 0, t * f);
    norm += a;
    a *= 0.5;
    f *= 2;
  }
  return (sum / norm) * amplitude;
}
