/**
 * Structural interpolation of JSON values, for the `values` and `elements`
 * props: numbers blend, arrays of equal length and objects with the same keys
 * blend item by item, and anything else (text, booleans, a changed shape)
 * switches to the later value at the end of the segment. So
 * `tween({ a: 1, p: [0, 0] }, { a: 2, p: [4, 3] })` moves every number.
 */
import type { Json, PropKind } from '@omni/core';

export function lerpJson(a: Json, b: Json, u: number): Json {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * u;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return u >= 1 ? b : a;
    return a.map((v, i) => lerpJson(v, b[i] as Json, u));
  }
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b as object);
    if (ka.length !== kb.length || ka.some((k) => !(k in (b as object)))) return u >= 1 ? b : a;
    const out: Record<string, Json> = {};
    for (const k of ka) out[k] = lerpJson(a[k] as Json, (b as Record<string, Json>)[k] as Json, u);
    return out;
  }
  return u >= 1 ? b : a;
}

/** A JSON prop whose keyframes and tweens blend structurally. */
export const BLENDED_JSON: PropKind = {
  kind: 'json',
  interpolate: (a, b, u) => (!(u > 0) ? a : u >= 1 ? b : lerpJson(a, b, u)),
};
