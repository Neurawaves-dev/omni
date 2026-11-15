/**
 * The tex node's glyph outlines against MathJax's own SVG, for 20 expressions
 * (test/expressions.ts). MathJax's SVG markup goes through @omni/vector's SVG
 * importer, an independent reading of the same transforms, viewBox, paths and
 * rules, and both are placed at 64 pixels per em. Tolerances:
 * - Geometry: the same glyphs in the same order, and every point of every
 *   outline (segment ends and control points; rule corners) within 0.01 px.
 *   Measured: at most 2.3e-13 px.
 * - Pixels, black on white: soft ink overlap (ink = 255 minus the level) of at
 *   least 0.98 and at most 0.5% of pixels differing by more than 32 levels.
 *   Measured: 0.984 to 0.999, at most 0.15%. What differs is antialiasing:
 *   the importer draws rules as rect ops and each glyph alone, the tex node
 *   draws every glyph and rule as one path.
 * The importer reads nested <svg> viewports as plain groups, so expressions
 * that MathJax builds with them (long braces) are checked in layout.test.ts.
 */
import { composition, group, type LeafOp, prepare, rect, transformPoint } from '@omni/core';
import { createFrameRenderer } from '@omni/render';
import { parsePath, svg } from '@omni/vector';
import { describe, expect, it } from 'vitest';
import { tex } from '../api.ts';
import '../index.ts';
import { EXPRESSIONS } from '../../test/expressions.ts';
import { layoutTex } from './layout.ts';
import { mathJaxSvg } from './mathjax.ts';
import { placeGlyph, placementMatrix } from './pieces.ts';
import { expandTerms } from './shorthand.ts';

const SIZE = 64;
const POINT_TOLERANCE = 0.01;
const MIN_IOU = 0.98;
const MAX_DIFFERING = 0.005;

type Children = NonNullable<Parameters<typeof composition>[0]['children']>;

const scene = (children: Children, w: number, h: number) =>
  composition({
    id: 'cmp',
    width: w,
    height: h,
    fps: 1,
    duration: 1,
    children: [rect({ id: 'paper', x: w / 2, y: h / 2, width: w, height: h, fill: '#ffffff' }), ...children],
  });

async function pixels(ir: ReturnType<typeof scene>): Promise<Uint8Array> {
  const r = await createFrameRenderer(ir, { layerCache: false });
  try {
    return r.render(0).slice();
  } finally {
    r.dispose();
  }
}

/** Every point of a leaf op in canvas pixels: path points through its matrix, or a rect's four corners. */
function opPoints(op: LeafOp): [number, number][] {
  if (op.op === 'path') {
    return parsePath(op.d).flatMap((c) =>
      c.segs.flatMap((s) => [0, 2, 4, 6].map((k) => transformPoint(op.matrix, s[k] as number, s[k + 1] as number))),
    );
  }
  if (op.op === 'rect') {
    const { x, y, width, height } = op.rect;
    return [
      [x, y],
      [x + width, y],
      [x + width, y + height],
      [x, y + height],
    ].map(([px, py]) => transformPoint(op.matrix, px as number, py as number));
  }
  throw new Error(`unexpected ${op.op}`);
}

const bbox = (pts: [number, number][]) => [
  Math.min(...pts.map((p) => p[0])),
  Math.min(...pts.map((p) => p[1])),
  Math.max(...pts.map((p) => p[0])),
  Math.max(...pts.map((p) => p[1])),
];

describe('tex glyph outlines match MathJax SVG', () => {
  it('for 20 expressions, within the stated tolerances', async () => {
    const report: string[] = [];
    for (const source of EXPRESSIONS) {
      const layout = layoutTex(source);
      const w = (layout.box.width * SIZE) / 1000;
      const h = (layout.box.height * SIZE) / 1000;
      const W = Math.ceil(w) + 24;
      const H = Math.ceil(h) + 24;
      const ours = scene([tex({ id: 'eq', tex: source, size: SIZE, x: W / 2, y: H / 2, fill: '#000000' })], W, H);
      const theirs = scene(
        [group({ x: W / 2, y: H / 2, children: [svg(mathJaxSvg(expandTerms(source)), { width: w, height: h })] })],
        W,
        H,
      );
      // Geometry, glyph by glyph.
      const ops = prepare(theirs)
        .evaluate(0)
        .ops.filter((o): o is LeafOp => (o.op === 'path' || o.op === 'rect') && o.id !== 'paper');
      expect(ops.length, source).toBe(layout.glyphs.length);
      const m = placementMatrix(layout, { size: SIZE, anchorX: 0.5, anchorY: 0.5 });
      let worst = 0;
      layout.glyphs.forEach((g, i) => {
        const mine = placeGlyph(g, m).flatMap((c) =>
          c.segs.flatMap((s) =>
            [0, 2, 4, 6].map((k): [number, number] => [(s[k] as number) + W / 2, (s[k + 1] as number) + H / 2]),
          ),
        );
        const other = opPoints(ops[i] as LeafOp);
        if (g.key === 'rect') {
          const a = bbox(mine);
          const b = bbox(other);
          a.forEach((v, k) => {
            worst = Math.max(worst, Math.abs(v - (b[k] as number)));
          });
        } else {
          expect(mine.length, `${source} glyph ${i}`).toBe(other.length);
          mine.forEach((p, k) => {
            const q = other[k] as [number, number];
            worst = Math.max(worst, Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]));
          });
        }
      });
      // Pixels: soft ink overlap (ink = 255 - level) and the share of pixels that differ by more than 32 levels.
      const a = await pixels(ours);
      const b = await pixels(theirs);
      let both = 0;
      let either = 0;
      let differing = 0;
      for (let i = 0; i < a.length; i += 4) {
        const inkA = 255 - (a[i] as number);
        const inkB = 255 - (b[i] as number);
        both += Math.min(inkA, inkB);
        either += Math.max(inkA, inkB);
        if (Math.abs(inkA - inkB) > 32) differing++;
      }
      const iou = both / either;
      const share = differing / (W * H);
      report.push(
        `${source}: ${layout.glyphs.length} glyphs, max point error ${worst.toExponential(2)} px, ink IoU ${iou.toFixed(5)}, ${(100 * share).toFixed(3)}% px differ > 32`,
      );
      expect(worst, report.at(-1)).toBeLessThanOrEqual(POINT_TOLERANCE);
      expect(iou, report.at(-1)).toBeGreaterThanOrEqual(MIN_IOU);
      expect(share, report.at(-1)).toBeLessThanOrEqual(MAX_DIFFERING);
    }
    expect(report).toHaveLength(20);
    process.stdout.write(`${report.join('\n')}\n`);
  });
});
