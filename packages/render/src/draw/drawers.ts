/**
 * Drawers for leaf ops: rect, ellipse, path, image and custom. Each leaf is
 * drawn in its local space under its world matrix. Opacity and blend apply to
 * fill and stroke together: when a leaf has both, they are drawn into one
 * layer that is composited with the opacity and blend mode.
 */
import type {
  BlendMode,
  CustomOp,
  EllipseOp,
  ImageOp,
  LeafOp,
  Paint,
  PathOp,
  Radii,
  Rect,
  RectOp,
  Stroke,
} from '@omni/core';
import type { Paint as CkPaint, Path, PathBuilder } from 'canvaskit-wasm';
import { renderError } from '../errors.ts';
import { ckBlend, ckMatrix, mul } from './convert.ts';
import type { DrawEnv } from './env.ts';
import { type Box, rectBox, strokeOutset } from './geometry.ts';
import { applyPaint } from './paint.ts';
import { applyStroke, trimPath } from './stroke.ts';

const ltrb = (r: Readonly<Rect>): Float32Array => Float32Array.of(r.x, r.y, r.x + r.width, r.y + r.height);

const rrect = (r: Readonly<Rect>, radii: Readonly<Radii>): Float32Array =>
  Float32Array.of(
    r.x,
    r.y,
    r.x + r.width,
    r.y + r.height,
    radii[0],
    radii[0],
    radii[1],
    radii[1],
    radii[2],
    radii[2],
    radii[3],
    radii[3],
  );

const grow = (r: Readonly<Rect>, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  width: r.width + 2 * by,
  height: r.height + 2 * by,
});

/**
 * Run `draw` for a leaf with the canvas in the leaf's local space. When the
 * leaf needs one composite for two paints, `draw` paints at full opacity into
 * a layer; otherwise it gets the leaf's opacity and blend to apply per paint.
 */
function leaf(
  env: DrawEnv,
  op: LeafOp,
  bounds: Rect | null,
  twoPaints: boolean,
  draw: (alpha: number, blend: BlendMode) => void,
): void {
  const { canvas } = env;
  canvas.save();
  canvas.concat(ckMatrix(mul(env.base, op.matrix)));
  try {
    if (twoPaints && (op.opacity < 1 || op.blend !== 'normal')) {
      const layer = env.paints.layer;
      layer.setColor(env.ck.Color4f(0, 0, 0, op.opacity));
      layer.setBlendMode(ckBlend(env.ck, op.blend));
      canvas.saveLayer(layer, bounds === null ? null : ltrb(bounds));
      draw(1, 'normal');
      canvas.restore();
    } else {
      draw(op.opacity, op.blend);
    }
  } finally {
    canvas.restore();
  }
}

function withFill(env: DrawEnv, paint: Paint, alpha: number, blend: BlendMode, draw: (p: CkPaint) => void): void {
  const p = env.paints.fill;
  p.setStyle(env.ck.PaintStyle.Fill);
  p.setPathEffect(null);
  p.setBlendMode(ckBlend(env.ck, blend));
  const shader = applyPaint(env.ck, p, paint, alpha);
  try {
    draw(p);
  } finally {
    if (shader !== null) {
      p.setShader(null);
      shader.delete();
    }
  }
}

function withStroke(env: DrawEnv, stroke: Stroke, alpha: number, blend: BlendMode, draw: (p: CkPaint) => void): void {
  const p = env.paints.stroke;
  const effect = applyStroke(env.ck, p, stroke);
  p.setBlendMode(ckBlend(env.ck, blend));
  const shader = applyPaint(env.ck, p, stroke.paint, alpha);
  try {
    draw(p);
  } finally {
    if (shader !== null) {
      p.setShader(null);
      shader.delete();
    }
    if (effect !== null) {
      p.setPathEffect(null);
      effect.delete();
    }
  }
}

/** Stroke a path built on demand (for dashes and trims, which need a defined start and direction). */
function strokeBuilt(
  env: DrawEnv,
  stroke: Stroke,
  alpha: number,
  blend: BlendMode,
  build: (b: PathBuilder) => void,
): void {
  const builder = new env.ck.PathBuilder();
  build(builder);
  const path = builder.detachAndDelete();
  try {
    strokePath(env, path, stroke, alpha, blend);
  } finally {
    path.delete();
  }
}

function strokePath(env: DrawEnv, path: Path, stroke: Stroke, alpha: number, blend: BlendMode): void {
  const visible = trimPath(path, stroke.trim);
  if (visible === null) return;
  try {
    withStroke(env, stroke, alpha, blend, (p) => env.canvas.drawPath(visible, p));
  } finally {
    if (visible !== path) visible.delete();
  }
}

/**
 * Rect strokes that need a path start at the top-left corner and run
 * clockwise; rounded rects start where the top-left corner's arc meets the
 * left edge (Skia's convention).
 */
function drawRect(env: DrawEnv, op: RectOp): void {
  const { rect, radii, fill, stroke } = op;
  const rounded = radii[0] > 0 || radii[1] > 0 || radii[2] > 0 || radii[3] > 0;
  const shape = rounded ? rrect(rect, radii) : ltrb(rect);
  const bounds = grow(rect, strokeOutset(stroke) + 1);
  leaf(env, op, bounds, fill !== null && stroke !== null, (alpha, blend) => {
    const { canvas } = env;
    if (fill !== null) {
      withFill(env, fill, alpha, blend, (p) => (rounded ? canvas.drawRRect(shape, p) : canvas.drawRect(shape, p)));
    }
    if (stroke === null) return;
    if (stroke.dash === null && stroke.trim === null) {
      withStroke(env, stroke, alpha, blend, (p) => (rounded ? canvas.drawRRect(shape, p) : canvas.drawRect(shape, p)));
    } else {
      strokeBuilt(env, stroke, alpha, blend, (b) => (rounded ? b.addRRect(shape, false) : b.addRect(shape, false)));
    }
  });
}

/** Ellipse strokes that need a path start at the top (12 o'clock) and run clockwise. */
function drawEllipse(env: DrawEnv, op: EllipseOp): void {
  const { rect, fill, stroke } = op;
  const shape = ltrb(rect);
  const bounds = grow(rect, strokeOutset(stroke) + 1);
  leaf(env, op, bounds, fill !== null && stroke !== null, (alpha, blend) => {
    const { canvas } = env;
    if (fill !== null) withFill(env, fill, alpha, blend, (p) => canvas.drawOval(shape, p));
    if (stroke === null) return;
    if (stroke.dash === null && stroke.trim === null) {
      withStroke(env, stroke, alpha, blend, (p) => canvas.drawOval(shape, p));
    } else {
      strokeBuilt(env, stroke, alpha, blend, (b) => b.addOval(shape, false, 0));
    }
  });
}

function drawPath(env: DrawEnv, op: PathOp): void {
  const path = env.paths.get(op.d, op.id);
  path.setFillType(op.fillRule === 'evenodd' ? env.ck.FillType.EvenOdd : env.ck.FillType.Winding);
  const b = path.getBounds();
  const bounds = grow(
    {
      x: b[0] as number,
      y: b[1] as number,
      width: (b[2] as number) - (b[0] as number),
      height: (b[3] as number) - (b[1] as number),
    },
    strokeOutset(op.stroke) + 1,
  );
  const { fill, stroke } = op;
  leaf(env, op, bounds, fill !== null && stroke !== null, (alpha, blend) => {
    if (fill !== null) withFill(env, fill, alpha, blend, (p) => env.canvas.drawPath(path, p));
    if (stroke !== null) strokePath(env, path, stroke, alpha, blend);
  });
}

/** Mitchell-Netravali cubic (B = C = 1/3). */
const CUBIC_B = 1 / 3;
const CUBIC_C = 1 / 3;

/**
 * Images draw with explicit sampling. "linear" is bilinear filtering on the
 * nearest mipmap level: as fast as plain bilinear, and it does not alias when
 * an image is shrunk. Skia turns whole-pixel, unscaled draws into copies.
 */
function drawImage(env: DrawEnv, op: ImageOp): void {
  const loaded = env.images.get(op.asset, op.id);
  const src = ltrb(op.srcRect ?? { x: 0, y: 0, width: loaded.width, height: loaded.height });
  const dst = ltrb(op.dst);
  leaf(env, op, null, false, (alpha, blend) => {
    const { ck, canvas } = env;
    const p = env.paints.image;
    p.setColor(ck.Color4f(0, 0, 0, alpha));
    p.setBlendMode(ckBlend(ck, blend));
    switch (op.sampling) {
      case 'nearest':
        canvas.drawImageRectOptions(loaded.image, src, dst, ck.FilterMode.Nearest, ck.MipmapMode.None, p);
        break;
      case 'cubic':
        canvas.drawImageRectCubic(loaded.image, src, dst, CUBIC_B, CUBIC_C, p);
        break;
      default:
        canvas.drawImageRectOptions(loaded.image, src, dst, ck.FilterMode.Linear, ck.MipmapMode.Nearest, p);
    }
  });
}

function drawCustom(env: DrawEnv, op: CustomOp): void {
  const drawer = env.custom.get(op.kind);
  if (drawer === undefined) {
    const known = env.custom.kinds();
    throw renderError(
      'OMNI_RENDER_NO_DRAWER',
      `No drawer is registered for custom op kind "${op.kind}" (node "${op.id}").`,
      {
        path: `nodes.${op.id}`,
        details: { kind: op.kind, registered: known },
      },
    );
  }
  const self = drawer.composite === 'self';
  const bounds = drawer.bounds?.(op) ?? null;
  leaf(env, op, bounds === null ? null : grow(bounds, 1), !self, (alpha, blend) => {
    drawer.draw(env, op, { alpha, blend });
  });
}

/** The drawer for every leaf op type FrameState defines. */
export const LEAF_DRAWERS: { [K in LeafOp['op']]: (env: DrawEnv, op: Extract<LeafOp, { op: K }>) => void } = {
  rect: drawRect,
  ellipse: drawEllipse,
  path: drawPath,
  image: drawImage,
  custom: drawCustom,
};

/** The device box a leaf can touch, or null when it is unknown (custom ops without bounds). */
export function leafBox(env: DrawEnv, op: LeafOp): Box | null {
  const m = mul(env.base, op.matrix);
  switch (op.op) {
    case 'rect':
    case 'ellipse':
      return rectBox(m, op.rect, strokeOutset(op.stroke));
    case 'path': {
      const b = env.paths.get(op.d, op.id).getBounds();
      const r = {
        x: b[0] as number,
        y: b[1] as number,
        width: (b[2] as number) - (b[0] as number),
        height: (b[3] as number) - (b[1] as number),
      };
      return rectBox(m, r, strokeOutset(op.stroke));
    }
    case 'image':
      return rectBox(m, op.dst, 0);
    case 'custom': {
      const bounds = env.custom.get(op.kind)?.bounds?.(op) ?? null;
      return bounds === null ? null : rectBox(m, bounds, 0);
    }
  }
}
