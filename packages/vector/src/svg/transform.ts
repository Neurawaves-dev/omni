/** The SVG `transform` list as one affine matrix. */
import type { Affine } from '../path/data.ts';

const mul = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** Parse `translate(10 20) rotate(45) scale(2)`; the leftmost applies last. Unknown functions are ignored. */
export function parseTransform(text: string): Affine {
  let m: Affine = [1, 0, 0, 1, 0, 0];
  const re = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  for (let t = re.exec(text); t !== null; t = re.exec(text)) {
    const a = (t[2] as string)
      .split(/[\s,]+/)
      .filter((s) => s !== '')
      .map(Number);
    if (a.some((v) => !Number.isFinite(v))) continue;
    const at = (i: number, fallback = 0): number => a[i] ?? fallback;
    const rad = (deg: number): number => (deg * Math.PI) / 180;
    let n: Affine | null = null;
    switch (t[1]) {
      case 'matrix':
        if (a.length === 6) n = [at(0), at(1), at(2), at(3), at(4), at(5)];
        break;
      case 'translate':
        n = [1, 0, 0, 1, at(0), at(1)];
        break;
      case 'scale':
        n = [at(0, 1), 0, 0, at(1, at(0, 1)), 0, 0];
        break;
      case 'rotate': {
        const c = Math.cos(rad(at(0)));
        const s = Math.sin(rad(at(0)));
        const rotation: Affine = [c, s, -s, c, 0, 0];
        n = a.length >= 3 ? mul(mul([1, 0, 0, 1, at(1), at(2)], rotation), [1, 0, 0, 1, -at(1), -at(2)]) : rotation;
        break;
      }
      case 'skewX':
        n = [1, 0, Math.tan(rad(at(0))), 1, 0, 0];
        break;
      case 'skewY':
        n = [1, Math.tan(rad(at(0))), 0, 1, 0, 0];
        break;
    }
    if (n !== null) m = mul(m, n);
  }
  return m;
}
