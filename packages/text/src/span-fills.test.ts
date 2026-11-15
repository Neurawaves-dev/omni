/**
 * Spans that share a style but not a fill: SkParagraph shapes them as one
 * run, so the paragraph splits runs again at span boundaries and each span
 * draws with its own fill (the captions node's word highlight relies on it).
 */
import { composition, evaluate } from '@omni/core';
import { createFrameRenderer } from '@omni/render';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolveStyle, resolveToken, type TextEngine, text, textReady } from './index.ts';

let engine: TextEngine;

beforeAll(async () => {
  engine = await textReady();
});

describe('span fills', () => {
  it('gives every span its own runs, in Latin and Arabic', () => {
    const style = resolveStyle([resolveToken('body', 'test')], 'test');
    for (const words of [
      ['One ', 'two ', 'three'],
      ['كل ', 'شكل ', 'يبدأ'],
    ]) {
      const sp = engine.layout({
        spans: words.map((w) => ({ text: w, style })),
        align: 'start',
        direction: /[\u0600-\u06ff]/.test(words[0] as string) ? 'rtl' : 'ltr',
        width: null,
        maxLines: null,
        ellipsis: null,
      });
      expect([...new Set(sp.runs.map((r) => r.span))].sort()).toEqual([0, 1, 2]);
      for (const run of sp.runs) {
        for (const c of run.clusters) {
          const owner = sp.spanStarts.findIndex((s, i) => c >= s && c < (sp.spanStarts[i + 1] ?? Infinity));
          expect(owner).toBe(run.span);
        }
      }
    }
  });

  it('draws each span in its fill', async () => {
    const ir = composition({
      id: 'fills',
      width: 400,
      height: 80,
      fps: 30,
      duration: 1,
      children: [
        text({
          id: 't',
          x: 200,
          y: 40,
          size: 48,
          weight: 800,
          spans: [
            { text: 'IIII ', fill: '#ff0000' },
            { text: 'IIII', fill: '#0000ff' },
          ],
        }),
      ],
    });
    const op = evaluate(ir, 0).ops.find((o) => o.op === 'custom');
    expect(op?.op === 'custom' && (op.data as { fills: unknown[] }).fills.length).toBe(2);
    const renderer = await createFrameRenderer(ir, { background: '#ffffff' });
    try {
      const rgba = renderer.render(0);
      let red = 0;
      let blue = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        const [r, g, b] = [rgba[i] as number, rgba[i + 1] as number, rgba[i + 2] as number];
        if (r > 200 && g < 60 && b < 60) red++;
        if (b > 200 && r < 60 && g < 60) blue++;
      }
      expect(red).toBeGreaterThan(200);
      expect(blue).toBeGreaterThan(200);
    } finally {
      renderer.dispose();
    }
  });
});
