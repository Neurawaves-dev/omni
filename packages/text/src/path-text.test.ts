import { tween } from '@omni/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { inkBox, renderRgba, scene, textOp } from '../test/helpers.ts';
import { measureText, type TextEngine, text, textReady } from './index.ts';

let engine: TextEngine;

beforeAll(async () => {
  engine = await textReady();
});

/** Anchor point (advance midpoint on the baseline) and angle of each placed glyph. */
function anchors(xf: number[], advances: number[]): { x: number; y: number; angle: number }[] {
  const out: { x: number; y: number; angle: number }[] = [];
  for (let g = 0; g < advances.length; g++) {
    const [c, s, tx, ty] = xf.slice(4 * g, 4 * g + 4) as [number, number, number, number];
    const a = (advances[g] as number) / 2;
    out.push({ x: c * a + tx, y: s * a + ty, angle: Math.atan2(s, c) });
  }
  return out;
}

function advancesOf(spec: Parameters<TextEngine['layout']>[0]): number[] {
  const sp = engine.layout(spec);
  return sp.runs.flatMap((run) =>
    [...run.glyphs].map(
      (_, g) =>
        (g + 1 < run.glyphs.length ? (run.positions[2 * g + 2] as number) : run.end) - (run.positions[2 * g] as number),
    ),
  );
}

describe('text on a path', () => {
  it('sits on a straight path exactly where the line would lay it out', () => {
    const m = measureText({ text: 'Straight', size: 40, path: 'M 50 100 L 900 100' });
    const data = m.data;
    if (data?.path === undefined) throw new Error('no path data');
    const sp = engine.layout(data.spec);
    const run = sp.runs[0];
    if (run === undefined) throw new Error('no run');
    const points = anchors(data.path.xf, advancesOf(data.spec));
    for (const [g, p] of points.entries()) {
      expect(p.angle).toBeCloseTo(0, 9);
      expect(p.y).toBeCloseTo(100, 4);
      const x0 = run.positions[2 * g] as number;
      expect(data.path.xf[4 * g + 2]).toBeCloseTo(50 + x0 - (sp.lines[0]?.left ?? 0), 3);
    }
  });

  it('keeps every glyph on a curve, turned to its tangent', () => {
    const r = 200;
    const d = `M ${-r} 0 A ${r} ${r} 0 0 1 ${r} 0`;
    const m = measureText({ text: 'Text that follows a curve', size: 28, path: d, pathAlign: 'center' });
    const data = m.data;
    if (data?.path === undefined) throw new Error('no path data');
    const points = anchors(data.path.xf, advancesOf(data.spec));
    expect(points.length).toBeGreaterThan(20);
    for (const p of points) {
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(r, 1);
      // On a clockwise arc over the top, the tangent is perpendicular to the radius.
      const radial = Math.atan2(p.y, p.x);
      expect(Math.abs(Math.cos(p.angle - radial))).toBeLessThan(1e-3);
    }
    const ink = data.ink;
    if (ink === null) throw new Error('no ink');
    expect(ink.y).toBeLessThan(-r);
  });

  it('hides glyphs past the ends of the path', () => {
    const m = measureText({ text: 'A line far longer than its short path', size: 30, path: 'M 0 0 L 120 0' });
    const alpha = m.data?.path?.a ?? [];
    expect(alpha.filter((a) => a > 0).length).toBeGreaterThan(2);
    expect(alpha.filter((a) => a === 0).length).toBeGreaterThan(10);
  });

  it('moves along the path with pathOffset, and draws there', async () => {
    const ir = scene(
      [
        text({
          id: 'p',
          text: 'slide',
          size: 30,
          fill: '#fff',
          path: 'M 20 100 L 380 100',
          pathOffset: tween(0, 200, { duration: 1 }),
        }),
      ],
      { duration: 1 },
    );
    const x = (t: number) => textOp(ir, 'p', t)?.data.path?.xf[2] ?? Number.NaN;
    expect(x(0.5) - x(0)).toBeCloseTo(100, 0);
    const box = inkBox(await renderRgba(ir, 0), 400);
    expect(box?.l).toBeGreaterThanOrEqual(19);
    expect(box?.b).toBeLessThanOrEqual(110);
  });

  it('moves kinetic units in the tangent frame', () => {
    const m = measureText({
      text: 'wave',
      size: 30,
      path: 'M 0 0 L 400 0',
      kinetic: { by: 'grapheme', from: { opacity: 1, y: -20 }, easing: 'linear', stagger: 0 },
      progress: 0.5,
    });
    const xf = m.data?.path?.xf ?? [];
    // y across a left-to-right path is down the page; halfway through, glyphs sit 10 px up.
    expect(xf[3]).toBeCloseTo(-10, 4);
  });

  it('rejects path data that does not parse', () => {
    expect(() => measureText({ text: 'x', path: 'not a path' })).toThrow(/does not parse or has no length/);
  });
});
