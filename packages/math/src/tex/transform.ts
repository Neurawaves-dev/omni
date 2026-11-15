/** SVG transform lists (the subset MathJax writes and a little more) as affine matrices. */
import type { Affine } from '@omni/vector';

const ITEM = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;

/** a · b: apply b first, then a. */
export function compose(a: Affine, b: Affine): Affine {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export const IDENTITY_AFFINE: Affine = [1, 0, 0, 1, 0, 0];

/** Parse a transform attribute. Unknown or malformed items are ignored. */
export function parseTransform(text: string | null | undefined): Affine {
  let m: Affine = IDENTITY_AFFINE;
  if (text === null || text === undefined || text === '') return m;
  for (const [, name, body] of text.matchAll(ITEM)) {
    const v = (body as string)
      .split(/[\s,]+/)
      .filter((s) => s !== '')
      .map(Number);
    if (v.some((n) => !Number.isFinite(n))) continue;
    const [p = 0, q, r, s, t, u] = v;
    let item: Affine;
    switch (name) {
      case 'matrix':
        if (v.length !== 6) continue;
        item = [p, q as number, r as number, s as number, t as number, u as number];
        break;
      case 'translate':
        item = [1, 0, 0, 1, p, q ?? 0];
        break;
      case 'scale':
        item = [p, 0, 0, q ?? p, 0, 0];
        break;
      case 'rotate': {
        const a = (p * Math.PI) / 180;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const cx = q ?? 0;
        const cy = r ?? 0;
        item = [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
        break;
      }
      case 'skewX':
        item = [1, 0, Math.tan((p * Math.PI) / 180), 1, 0, 0];
        break;
      default:
        item = [1, Math.tan((p * Math.PI) / 180), 0, 1, 0, 0];
    }
    m = compose(m, item);
  }
  return m;
}
