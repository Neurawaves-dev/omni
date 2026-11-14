/**
 * A 2D affine matrix [a, b, c, d, e, f], as in canvas and DOMMatrix:
 * x' = a x + c y + e, y' = b x + d y + f.
 */
export type Mat2D = [number, number, number, number, number, number];

export const IDENTITY: Readonly<Mat2D> = Object.freeze([1, 0, 0, 1, 0, 0]) as Readonly<Mat2D>;

/** m · n: apply n first, then m. */
export function multiply(m: Readonly<Mat2D>, n: Readonly<Mat2D>): Mat2D {
  const [a, b, c, d, e, f] = m;
  const [a2, b2, c2, d2, e2, f2] = n;
  return [a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2, a * e2 + c * f2 + e, b * e2 + d * f2 + f];
}

export type TransformInput = {
  x: number;
  y: number;
  rotation: number;
  scale: number;
  scaleX: number;
  scaleY: number;
  skewX: number;
  skewY: number;
  originX: number;
  originY: number;
};

const DEG = Math.PI / 180;

/**
 * The local matrix of a node: T(x + originX, y + originY) · R(rotation) · Skew · S(scale) · T(-originX, -originY).
 * Rotation and skews are degrees; positive rotation turns clockwise on screen (y points down).
 * The origin is the pivot for rotation, skew and scale, and moving it does not move the node.
 */
export function localMatrix(t: TransformInput): Mat2D {
  const sx = t.scale * t.scaleX;
  const sy = t.scale * t.scaleY;
  const cos = t.rotation === 0 ? 1 : Math.cos(t.rotation * DEG);
  const sin = t.rotation === 0 ? 0 : Math.sin(t.rotation * DEG);
  const kx = t.skewX === 0 ? 0 : Math.tan(t.skewX * DEG);
  const ky = t.skewY === 0 ? 0 : Math.tan(t.skewY * DEG);
  // R · K, with K = [1, ky, kx, 1]
  const a = cos - sin * ky;
  const b = sin + cos * ky;
  const c = cos * kx - sin;
  const d = sin * kx + cos;
  // (R · K) · S
  const ma = a * sx;
  const mb = b * sx;
  const mc = c * sy;
  const md = d * sy;
  const ox = t.originX;
  const oy = t.originY;
  return [ma, mb, mc, md, t.x + ox - (ma * ox + mc * oy), t.y + oy - (mb * ox + md * oy)];
}

/** Apply a matrix to a point. */
export function transformPoint(m: Readonly<Mat2D>, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}
