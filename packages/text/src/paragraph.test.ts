import type { CanvasKit } from 'canvaskit-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { diff } from '../test/helpers.ts';
import {
  type ParagraphSpec,
  resolveStyle,
  type ShapedParagraph,
  type TextEngine,
  type TextStyleToken,
  textReady,
} from './index.ts';

let engine: TextEngine;
let ck: CanvasKit;

beforeAll(async () => {
  engine = await textReady();
  ck = engine.ck;
});

function spec(text: string, token: TextStyleToken, extra: Partial<ParagraphSpec> = {}): ParagraphSpec {
  return {
    spans: [{ text, style: resolveStyle([token], 'test') }],
    align: 'start',
    direction: /[\u0600-\u06ff]/.test(text) ? 'rtl' : 'ltr',
    width: null,
    maxLines: null,
    ellipsis: null,
    ...extra,
  };
}

/** x of the glyph whose cluster starts at a UTF-16 offset. */
function xOf(sp: ShapedParagraph, offset: number): number {
  for (const run of sp.runs) {
    const i = run.clusters.indexOf(offset);
    if (i >= 0) return run.positions[2 * i] as number;
  }
  throw new Error(`no glyph at ${offset}`);
}

function pixels(draw: (canvas: import('canvaskit-wasm').Canvas) => void, w = 900, h = 260): Uint8Array {
  const surface = ck.MakeSurface(w, h);
  if (surface === null) throw new Error('no surface');
  const canvas = surface.getCanvas();
  canvas.clear(ck.WHITE);
  draw(canvas);
  const image = surface.makeImageSnapshot();
  const out = image.readPixels(0, 0, {
    width: w,
    height: h,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  }) as Uint8Array;
  image.delete();
  surface.delete();
  return out;
}

describe('shaping', () => {
  it('joins Arabic letters with contextual forms and lays them right to left', () => {
    const text = 'حركة';
    const sp = engine.layout(spec(text, { font: 'Noto Naskh Arabic', fallback: [], size: 48 }));
    expect(sp.joined).toBe(true);
    const shaped = sp.runs.flatMap((r) => [...r.glyphs]);
    const isolated = [...(engine.coverage('Noto Naskh Arabic')?.getGlyphIDs(text) ?? [])];
    expect(isolated).toHaveLength(4);
    // Joined (initial, medial, final) forms are other glyphs than the isolated forms of the cmap.
    expect(shaped.filter((g) => !isolated.includes(g)).length).toBeGreaterThanOrEqual(3);
    // Logical order runs right to left.
    expect(xOf(sp, 0)).toBeGreaterThan(xOf(sp, 1));
    expect(xOf(sp, 1)).toBeGreaterThan(xOf(sp, 2));
    expect(xOf(sp, 2)).toBeGreaterThan(xOf(sp, 3));
    expect(sp.safe).toEqual([0, 1, 2, 3, 4]);
  });

  it('lays out a mixed-direction line: the Latin name runs left to right inside the right-to-left line', () => {
    const text = 'جرّب Omni Studio الآن';
    const sp = engine.layout(spec(text, { font: ['Noto Naskh Arabic', 'Inter'], fallback: [], size: 40 }));
    const omni = text.indexOf('Omni');
    const studio = text.indexOf('Studio');
    const now = text.indexOf('الآن');
    expect(xOf(sp, omni)).toBeLessThan(xOf(sp, studio));
    expect(xOf(sp, 0)).toBeGreaterThan(xOf(sp, studio));
    expect(xOf(sp, now)).toBeLessThan(xOf(sp, omni));
    expect(sp.lines).toHaveLength(1);
  });

  it('never lets an effect cut inside a glyph cluster, such as a ligature', () => {
    const sp = engine.layout(spec('office', { font: 'Source Serif 4', fallback: [], size: 48 }));
    const glyphs = sp.runs.reduce((n, r) => n + r.glyphs.length, 0);
    expect(glyphs).toBeLessThan(6);
    for (const run of sp.runs) {
      const starts = [...new Set(run.clusters)].sort((a, b) => a - b);
      for (let k = 0; k + 1 < starts.length; k++) {
        for (let inside = (starts[k] as number) + 1; inside < (starts[k + 1] as number); inside++) {
          expect(sp.safe).not.toContain(inside);
        }
      }
    }
    expect(sp.graphemes).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('wraps at the width with tiled line bands, and cuts at maxLines with an ellipsis', () => {
    const text = 'Motion that lands on the word, every single time it speaks.';
    const sp = engine.layout(spec(text, { size: 32 }, { width: 300 }));
    expect(sp.lines.length).toBeGreaterThan(2);
    expect(sp.width).toBe(300);
    for (let i = 1; i < sp.lines.length; i++) expect(sp.lines[i]?.top).toBe(sp.lines[i - 1]?.bottom);
    expect(sp.lines[0]?.top).toBeLessThanOrEqual(0);
    const cut = engine.layout(spec(text, { size: 32 }, { width: 300, maxLines: 2, ellipsis: '\u2026' }));
    expect(cut.lines).toHaveLength(2);
    expect(cut.exceeded).toBe(true);
  });

  it('lays out unwrapped text at its own width', () => {
    const sp = engine.layout(spec('One line only', { size: 40 }));
    expect(sp.lines).toHaveLength(1);
    expect(sp.width).toBeGreaterThanOrEqual(sp.longestLine);
    expect(sp.width - sp.longestLine).toBeLessThan(0.05);
  });

  it('reports code points no font of the chain shapes', () => {
    const sp = engine.layout(spec('A 中', { font: 'Inter', fallback: [] }));
    expect(sp.unresolved).toEqual([0x4e2d]);
  });

  it('caches by spec: the same spec gives the same object', () => {
    const a = engine.layout(spec('cache me', { size: 30 }));
    expect(engine.layout(spec('cache me', { size: 30 }))).toBe(a);
    expect(engine.layout(spec('cache me', { size: 31 }))).not.toBe(a);
  });
});

describe('glyph-run drawing', () => {
  const cases: [string, string, TextStyleToken, Partial<ParagraphSpec>][] = [
    ['Arabic', 'مرحبا بالعالم، هذا اختبار للنص العربي', { font: 'Noto Naskh Arabic', size: 44 }, {}],
    ['Latin', 'Motion that lands on the word', { size: 48 }, {}],
    ['variable weight and opsz', 'Weight 650 at size 30', { size: 30, weight: 650 }, {}],
    ['italic face', 'An italic line', { size: 48, italic: true }, {}],
    ['fake italic fallback', 'abc مرحبا def', { font: ['Inter', 'Noto Naskh Arabic'], size: 44, italic: true }, {}],
    ['fallback fonts', 'Sum \u2211 arrow \u2192 star \u2605', { size: 40 }, {}],
    [
      'wrapped and justified',
      'Motion that lands on the word, every time it speaks to you.',
      { size: 30 },
      { width: 420, align: 'justify' },
    ],
    ['Kufi bold', 'حركة تنطق مع كل كلمة', { font: 'Noto Kufi Arabic', size: 44, weight: 700 }, {}],
    ['Devanagari', 'नमस्ते दुनिया', { size: 44 }, {}],
  ];
  for (const [name, text, token, extra] of cases) {
    it(`draws exactly what drawParagraph draws: ${name}`, () => {
      const sp = engine.layout(spec(text, token, extra));
      const reference = pixels((c) => c.drawParagraph(sp.paragraph, 12.25, 20.5));
      const paint = new ck.Paint();
      paint.setColor(ck.BLACK);
      paint.setAntiAlias(true);
      const runs = pixels((c) => {
        for (const run of sp.runs) c.drawGlyphs(run.glyphs, run.positions, 12.25, 20.5, run.font, paint);
      });
      paint.delete();
      expect(diff(reference, runs)).toEqual({ count: 0, max: 0 });
    });
  }
});
