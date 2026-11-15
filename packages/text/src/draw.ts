/**
 * The drawer for `custom` ops of kind "text". It takes the shaped paragraph
 * from the engine's cache (or shapes it again from the op's spec) and draws
 * glyph runs with drawGlyphs, using fonts set exactly as SkParagraph sets
 * them, so the pixels equal Paragraph.drawParagraph. Joined-script reveals
 * draw every run once and cut only at cluster boundaries (P12).
 * Browser-safe: no Node modules.
 */
import type { CustomOp, Paint, Rect } from '@omni/core';
import { applyPaint, type CustomDrawer, ckMatrix, type DrawEnv } from '@omni/render';
import type { Font } from 'canvaskit-wasm';
import { engineFor } from './engine.ts';
import type { TextOpData, TextStroke } from './op-data.ts';
import type { ShapedParagraph } from './paragraph.ts';
import { type UnitGeometry, unitGeometry } from './units.ts';

const ltrb = (r: Rect): Float32Array => Float32Array.of(r.x, r.y, r.x + r.width, r.y + r.height);

type Glyphs = Uint16Array;

/** Draw glyphs with the span's fill, then its stroke. */
function paintGlyphs(
  env: DrawEnv,
  draw: (paint: import('canvaskit-wasm').Paint) => void,
  fill: Paint | null,
  stroke: TextStroke | null,
  alpha: number,
): void {
  const { ck } = env;
  if (fill !== null) {
    const p = env.paints.fill;
    p.setStyle(ck.PaintStyle.Fill);
    p.setPathEffect(null);
    p.setBlendMode(ck.BlendMode.SrcOver);
    p.setAntiAlias(true);
    const shader = applyPaint(ck, p, fill, alpha);
    try {
      draw(p);
    } finally {
      if (shader !== null) {
        p.setShader(null);
        shader.delete();
      }
    }
  }
  if (stroke !== null) {
    const p = env.paints.stroke;
    p.setStyle(ck.PaintStyle.Stroke);
    p.setStrokeWidth(stroke.width);
    p.setStrokeJoin(
      stroke.join === 'miter'
        ? ck.StrokeJoin.Miter
        : stroke.join === 'bevel'
          ? ck.StrokeJoin.Bevel
          : ck.StrokeJoin.Round,
    );
    p.setStrokeCap(ck.StrokeCap.Round);
    p.setStrokeMiter(4);
    p.setPathEffect(null);
    p.setBlendMode(ck.BlendMode.SrcOver);
    p.setAntiAlias(true);
    const shader = applyPaint(ck, p, stroke.paint, alpha);
    try {
      draw(p);
    } finally {
      if (shader !== null) {
        p.setShader(null);
        shader.delete();
      }
    }
  }
}

function drawGlyphs(
  env: DrawEnv,
  data: TextOpData,
  span: number,
  font: Font,
  glyphs: Glyphs,
  positions: Float32Array,
  alpha: number,
): void {
  const [ox, oy] = data.origin;
  paintGlyphs(
    env,
    (p) => env.canvas.drawGlyphs(glyphs, positions, ox, oy, font, p),
    data.fills[span] ?? null,
    data.stroke,
    alpha,
  );
}

/** Every run once, at rest. */
function drawRuns(env: DrawEnv, sp: ShapedParagraph, data: TextOpData): void {
  for (const run of sp.runs) drawGlyphs(env, data, run.span, run.font, run.glyphs, run.positions, 1);
}

function glyphCount(unit: UnitGeometry): number {
  return unit.parts.reduce((n, part) => n + part.glyphs.length, 0);
}

function drawUnits(env: DrawEnv, sp: ShapedParagraph, data: TextOpData): void {
  const units = unitGeometry(sp, data.by ?? 'word', env.ck);
  const [ox, oy] = data.origin;
  for (const draw of data.units ?? []) {
    const unit = units[draw.i];
    if (unit === undefined) continue;
    env.canvas.save();
    env.canvas.concat(ckMatrix(draw.m));
    // A unit fading as a whole is one layer, so its own overlapping glyphs do not double up.
    const group = draw.o < 1 && glyphCount(unit) > 1 && unit.ink !== null;
    if (group) {
      const layer = env.paints.layer;
      layer.setColor(env.ck.Color4f(0, 0, 0, draw.o));
      layer.setBlendMode(env.ck.BlendMode.SrcOver);
      const ink = unit.ink as Rect;
      const pad = (data.stroke?.width ?? 0) * 2 + 2;
      env.canvas.saveLayer(
        layer,
        ltrb({ x: ink.x + ox - pad, y: ink.y + oy - pad, width: ink.width + 2 * pad, height: ink.height + 2 * pad }),
      );
    }
    for (const part of unit.parts) {
      const run = sp.runs[part.run];
      if (run !== undefined) drawGlyphs(env, data, run.span, run.font, part.glyphs, part.positions, group ? 1 : draw.o);
    }
    if (group) env.canvas.restore();
    env.canvas.restore();
  }
}

/** Every run once, clipped to the union of the revealed units' rects. */
function drawClipped(env: DrawEnv, sp: ShapedParagraph, data: TextOpData): void {
  const builder = new env.ck.PathBuilder();
  for (const entry of data.mask ?? []) for (const r of entry.rects) builder.addRect(ltrb(r), false);
  const path = builder.detachAndDelete();
  env.canvas.save();
  try {
    env.canvas.clipPath(path, env.ck.ClipOp.Intersect, true);
    drawRuns(env, sp, data);
  } finally {
    env.canvas.restore();
    path.delete();
  }
}

/**
 * Every run once into a layer, then a mask layer (DstIn) holding each
 * revealed unit's rects at its opacity. Rects are added with Plus, so the
 * coverage of two rects sharing an edge sums to one and leaves no seam.
 */
function drawMasked(env: DrawEnv, sp: ShapedParagraph, data: TextOpData): void {
  const { ck, canvas } = env;
  const bounds = data.ink === null ? null : ltrb(data.ink);
  canvas.saveLayer(undefined, bounds);
  try {
    drawRuns(env, sp, data);
    const layer = env.paints.layer;
    layer.setColor(ck.Color4f(0, 0, 0, 1));
    layer.setBlendMode(ck.BlendMode.DstIn);
    canvas.saveLayer(layer, bounds);
    const p = env.paints.fill;
    p.setShader(null);
    p.setStyle(ck.PaintStyle.Fill);
    p.setPathEffect(null);
    p.setAntiAlias(true);
    p.setBlendMode(ck.BlendMode.Plus);
    for (const entry of data.mask ?? []) {
      p.setColor(ck.Color4f(1, 1, 1, entry.a));
      for (const r of entry.rects) canvas.drawRect(ltrb(r), p);
    }
    p.setBlendMode(ck.BlendMode.SrcOver);
    canvas.restore();
  } finally {
    canvas.restore();
  }
}

/** Glyphs on a path: runs of glyphs with equal opacity become one RSXform text blob each. */
function drawOnPath(env: DrawEnv, sp: ShapedParagraph, data: TextOpData): void {
  const xf = data.path?.xf ?? [];
  const alpha = data.path?.a ?? [];
  let base = 0;
  for (const run of sp.runs) {
    const n = run.glyphs.length;
    let g = 0;
    while (g < n) {
      const a = alpha[base + g] ?? 0;
      if (a <= 0) {
        g++;
        continue;
      }
      let h = g + 1;
      while (h < n && alpha[base + h] === a) h++;
      const blob = env.ck.TextBlob.MakeFromRSXformGlyphs(
        run.glyphs.subarray(g, h),
        Float32Array.from(xf.slice(4 * (base + g), 4 * (base + h))),
        run.font,
      );
      if (blob !== null) {
        try {
          paintGlyphs(env, (p) => env.canvas.drawTextBlob(blob, 0, 0, p), data.fills[run.span] ?? null, data.stroke, a);
        } finally {
          blob.delete();
        }
      }
      g = h;
    }
    base += n;
  }
}

/** The drawer @omni/text registers for custom ops of kind "text". */
export const TEXT_DRAWER: CustomDrawer = {
  kind: 'text',
  composite: 'layer',
  bounds(op: CustomOp): Rect | null {
    return (op.data as unknown as TextOpData).ink;
  },
  draw(env: DrawEnv, op: CustomOp): void {
    const data = op.data as unknown as TextOpData;
    const sp = engineFor(env.ck).layout(data.spec);
    switch (data.mode) {
      case 'static':
        drawRuns(env, sp, data);
        return;
      case 'units':
        drawUnits(env, sp, data);
        return;
      case 'clip':
        drawClipped(env, sp, data);
        return;
      case 'mask':
        drawMasked(env, sp, data);
        return;
      case 'path':
        drawOnPath(env, sp, data);
        return;
    }
  },
};
