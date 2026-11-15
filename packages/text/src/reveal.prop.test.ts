/**
 * P12: reveal effects never split a joined cluster in scripts that join
 * letters. For random Arabic strings, fonts, widths and reveal progress, a
 * per-letter reveal draws every shaped run exactly once (never per letter),
 * and every mask or clip edge falls on a grapheme-cluster boundary that no
 * glyph cluster straddles.
 */
import { type CustomOp, IDENTITY } from '@omni/core';
import { createNodeBackend, type DrawEnv, type NodeRasterBackend, type NodeSurface } from '@omni/render';
import type { Canvas } from 'canvaskit-wasm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkProperty } from '../../core/test/property.ts';
import {
  graphemeBoundaries,
  measureText,
  type ShapedParagraph,
  TEXT_DRAWER,
  type TextEngine,
  type TextOpData,
  textReady,
  unitGeometry,
} from './index.ts';

let engine: TextEngine;
let backend: NodeRasterBackend;
let surface: NodeSurface;

beforeAll(async () => {
  engine = await textReady();
  backend = await createNodeBackend();
  surface = backend.createSurface(64, 64);
});

afterAll(() => {
  backend.disposeSurface(surface);
  backend.dispose();
});

const LETTERS = [...'ابتثجحخدذرزسشصضطظعغفقكلمنهوي', 'ة', 'ى', 'ء', 'أ', 'إ', 'آ', 'ؤ', 'ئ'];
const MARKS = ['\u064e', '\u064f', '\u0650', '\u0651', '\u0652', '\u064b', '\u064c', '\u064d', '\u0651\u064e'];
const OTHERS = ['لا', 'لأ', 'لإ', 'لآ', 'ـ', ' ', ' ', '، ', '؟', '٣', '٤٥', 'الله'];
const FONTS = ['Noto Naskh Arabic', 'Noto Kufi Arabic', 'Noto Sans Arabic'];

const token = fc.oneof(
  {
    weight: 6,
    arbitrary: fc
      .tuple(fc.constantFrom(...LETTERS), fc.option(fc.constantFrom(...MARKS), { nil: '' }))
      .map(([l, m]) => l + m),
  },
  { weight: 2, arbitrary: fc.constantFrom(...OTHERS) },
);

const arabic = fc
  .array(token, { minLength: 1, maxLength: 28 })
  .map((parts) => parts.join(''))
  // At least one Arabic letter (the tatweel U+0640 alone is not a letter of the script).
  .filter((s) => /[\u0621-\u063f\u0641-\u064a]/.test(s));

const scenario = fc.record({
  text: arabic,
  font: fc.constantFrom(...FONTS),
  size: fc.integer({ min: 18, max: 72 }),
  width: fc.option(fc.integer({ min: 120, max: 600 }), { nil: null }),
  progress: fc.double({ min: 0, max: 1, noNaN: true }),
  stagger: fc.double({ min: 0, max: 1.5, noNaN: true }),
  by: fc.constantFrom('grapheme' as const, 'grapheme' as const, 'word' as const, 'line' as const),
  forceMask: fc.boolean(),
  easing: fc.constantFrom('linear', 'cubic-out', 'back-out', 'steps1', 'steps3'),
});

/** For each glyph, its cluster [start, end): end is the next cluster start in the paragraph. */
function glyphClusters(sp: ShapedParagraph): [number, number][] {
  const starts = [...new Set(sp.runs.flatMap((r) => [...r.clusters]))].sort((a, b) => a - b);
  return starts.map((s, i) => [s, starts[i + 1] ?? sp.text.length]);
}

/** Draw an op with a canvas that records every glyph draw (and refuses paragraph draws). */
function drawCounted(op: CustomOp): { runs: number; glyphs: number[]; paragraphs: number } {
  const env = backend.env(surface, IDENTITY);
  const seen = { runs: 0, glyphs: [] as number[], paragraphs: 0 };
  const canvas = new Proxy(env.canvas, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (key === 'drawGlyphs') {
        return (glyphs: Uint16Array, ...rest: unknown[]) => {
          seen.runs++;
          seen.glyphs.push(glyphs.length);
          return (value as (...a: unknown[]) => unknown).call(target, glyphs, ...rest);
        };
      }
      if (key === 'drawParagraph' || key === 'drawTextBlob') {
        return (...args: unknown[]) => {
          seen.paragraphs++;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as Canvas;
  env.canvas.save();
  TEXT_DRAWER.draw({ ...env, canvas } as DrawEnv, op, { alpha: 1, blend: 'normal' });
  env.canvas.restore();
  return seen;
}

describe('P12: cluster-safe reveals for joined scripts', () => {
  it('draws each shaped run once and cuts only at safe grapheme boundaries', () => {
    let masked = 0;
    checkProperty(
      fc.property(scenario, (s) => {
        const easing =
          s.easing === 'steps1'
            ? { name: 'steps' as const, count: 1 }
            : s.easing === 'steps3'
              ? { name: 'steps' as const, count: 3 }
              : s.easing;
        const kinetic = { by: s.by, stagger: s.stagger, easing, ...(s.forceMask ? { mode: 'mask' as const } : {}) };
        const { data } = measureText({
          id: 'line',
          text: s.text,
          font: s.font,
          fallback: [],
          size: s.size,
          width: s.width,
          kinetic,
          progress: s.progress,
        });
        if (data === null) return true;
        const isReveal = s.by === 'grapheme' || s.forceMask;
        if (!isReveal) return true;
        // A joined per-letter reveal never moves glyphs on their own.
        expect(['static', 'clip', 'mask']).toContain(data.mode);
        if (data.mode === 'static') return true;
        masked++;
        const sp = engine.layout(data.spec);
        const graphemes = new Set(graphemeBoundaries(sp.text));
        const clusters = glyphClusters(sp);
        for (const entry of data.mask ?? []) {
          for (const b of [entry.s, entry.e]) {
            expect(graphemes.has(b), `boundary ${b} of "${sp.text}" is not a grapheme boundary`).toBe(true);
            for (const [cs, ce] of clusters) {
              expect(cs < b && b < ce, `boundary ${b} splits glyph cluster [${cs}, ${ce}) of "${sp.text}"`).toBe(false);
            }
          }
        }
        // Every inner edge of a mask rect is a cluster edge; only a line's outer edges are pushed out.
        const units = unitGeometry(sp, data.by ?? 'grapheme', engine.ck);
        const [ox, oy] = data.origin;
        for (const entry of data.mask ?? []) {
          const unit = units.find((u) => u.start === entry.s && u.end === entry.e);
          expect(unit).toBeDefined();
          if (unit === undefined) continue;
          for (const [k, r] of entry.rects.entries()) {
            const exact = unit.rects[k];
            if (exact === undefined) throw new Error('rect count differs');
            const lineRects = units.flatMap((u) => u.rects).filter((q) => q.y === exact.y);
            const minX = Math.min(...lineRects.map((q) => q.x));
            const maxX = Math.max(...lineRects.map((q) => q.x + q.width));
            const left = r.x - ox;
            const right = r.x + r.width - ox;
            expect(Math.abs(left - exact.x) < 1e-6 || (left < exact.x && exact.x === minX)).toBe(true);
            expect(
              Math.abs(right - (exact.x + exact.width)) < 1e-6 ||
                (right > exact.x + exact.width && exact.x + exact.width === maxX),
            ).toBe(true);
            expect(r.y - oy).toBeLessThanOrEqual(exact.y);
          }
        }
        // The run is drawn once: one drawGlyphs per shaped run, each with all of its glyphs.
        const op = {
          op: 'custom',
          kind: 'text',
          id: 'line',
          matrix: [1, 0, 0, 1, 0, 0],
          opacity: 1,
          blend: 'normal',
          data,
        } as unknown as CustomOp;
        const seen = drawCounted(op);
        expect(seen.paragraphs).toBe(0);
        expect(seen.runs).toBe(sp.runs.length);
        expect(seen.glyphs).toEqual(sp.runs.map((r) => r.glyphs.length));
        return true;
      }),
      { numRuns: 240 },
    );
    // Vacuity guard: enough runs reach mask mode. The count depends on the random seed (52 was seen at 240 runs), so the
    // bound sits well below the typical value.
    expect(masked).toBeGreaterThan(30);
  });

  it('uses clip mode when every revealed unit is fully visible, and mask mode while letters fade', () => {
    const text = 'حركة تنطق مع كل كلمة';
    const stepped = measureText({
      text,
      font: 'Noto Naskh Arabic',
      kinetic: { by: 'grapheme', easing: { name: 'steps', count: 1 } },
      progress: 0.5,
    });
    expect(stepped.data?.mode).toBe('clip');
    const fading = measureText({ text, font: 'Noto Naskh Arabic', kinetic: { by: 'grapheme' }, progress: 0.5 });
    expect(fading.data?.mode).toBe('mask');
    expect((fading.data as TextOpData).mask?.some((m) => m.a > 0 && m.a < 1)).toBe(true);
    expect(measureText({ text, font: 'Noto Naskh Arabic', kinetic: { by: 'grapheme' }, progress: 0 }).data).toBeNull();
    expect(measureText({ text, font: 'Noto Naskh Arabic', kinetic: { by: 'grapheme' }, progress: 1 }).data?.mode).toBe(
      'static',
    );
  });
});
