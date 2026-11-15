import { beforeAll, describe, expect, it } from 'vitest';
import {
  type ParagraphSpec,
  parseKinetic,
  poseMatrix,
  REST,
  resolveStyle,
  type TextEngine,
  type TextStyleToken,
  textReady,
  type UnitKind,
  unitGeometry,
  unitPoses,
  unitProgress,
  unitRanges,
  unitRanks,
} from './index.ts';

let engine: TextEngine;

beforeAll(async () => {
  engine = await textReady();
});

function shaped(text: string, token: TextStyleToken = {}, width: number | null = null) {
  const spec: ParagraphSpec = {
    spans: [{ text, style: resolveStyle([token], 'test') }],
    align: 'start',
    direction: /[\u0600-\u06ff]/.test(text) ? 'rtl' : 'ltr',
    width,
    maxLines: null,
    ellipsis: null,
  };
  return engine.layout(spec);
}

const texts = (text: string, kind: UnitKind, token: TextStyleToken = {}, width: number | null = null) =>
  unitRanges(shaped(text, token, width), kind).map(([s, e]) => text.slice(s, e));

describe('unit ranges', () => {
  it('splits graphemes, keeping combining marks and emoji sequences whole, with spaces on the unit before', () => {
    expect(texts('Hé y', 'grapheme')).toEqual(['H', 'é ', 'y']);
    expect(texts('ok 👍🏽!', 'grapheme')).toEqual(['o', 'k ', '👍🏽', '!']);
  });

  it('splits words after white space, with punctuation on its word', () => {
    expect(texts('Hello, world! (Omni) e-mail', 'word')).toEqual(['Hello, ', 'world! ', '(Omni) ', 'e-mail']);
    expect(texts('  lead and trail  ', 'word')).toEqual(['  lead ', 'and ', 'trail  ']);
  });

  it('splits words in scripts without spaces', () => {
    expect(texts('你好世界', 'word', { font: 'Noto Sans' }).length).toBeGreaterThan(1);
  });

  it('splits lines where the paragraph breaks them', () => {
    const lines = texts('Motion that lands on the word, every single time.', 'line', { size: 32 }, 260);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.join('')).toBe('Motion that lands on the word, every single time.');
    expect(texts('one\n\ntwo', 'line')).toEqual(['one\n', '\ntwo']);
  });

  it('keeps Arabic words whole and graphemes at cluster boundaries', () => {
    const text = 'حركة تنطق مع كل كلمة';
    expect(texts(text, 'word', { font: 'Noto Naskh Arabic' })).toEqual(['حركة ', 'تنطق ', 'مع ', 'كل ', 'كلمة']);
    const graphemes = texts('بَيتٌ', 'grapheme', { font: 'Noto Naskh Arabic' });
    expect(graphemes).toEqual(['بَ', 'ي', 'تٌ']);
  });

  it('covers the text with no gaps or overlaps', () => {
    for (const kind of ['grapheme', 'word', 'line'] as const) {
      const text = 'Mixed: جرّب Omni 2.0 الآن\nsecond line';
      const sp = shaped(text, { font: ['Noto Naskh Arabic', 'Inter'] });
      const ranges = unitRanges(sp, kind);
      expect(ranges[0]?.[0]).toBe(0);
      expect(ranges[ranges.length - 1]?.[1]).toBe(text.length);
      for (let i = 1; i < ranges.length; i++) expect(ranges[i]?.[0]).toBe(ranges[i - 1]?.[1]);
    }
  });
});

describe('unit geometry', () => {
  it('gives each unit rects in its line band, its glyphs and ink', () => {
    const sp = shaped('Two words', { size: 40 });
    const [a, b] = unitGeometry(sp, 'word', engine.ck);
    if (a === undefined || b === undefined) throw new Error('expected two words');
    expect(a.rects).toHaveLength(1);
    expect(b.rects[0]?.x).toBeCloseTo((a.rects[0]?.x ?? 0) + (a.rects[0]?.width ?? 0), 3);
    expect(a.rects[0]?.y).toBe(sp.lines[0]?.top);
    expect(a.parts.reduce((n, p) => n + p.glyphs.length, 0)).toBe(4);
    expect(a.ink?.width).toBeGreaterThan(0);
    // Mask rects push the line's outer edges out; inner edges stay on the cluster boundary.
    expect(a.maskRects[0]?.x).toBeLessThan(a.rects[0]?.x ?? 0);
    expect((a.maskRects[0]?.x ?? 0) + (a.maskRects[0]?.width ?? 0)).toBeCloseTo(
      (a.rects[0]?.x ?? 0) + (a.rects[0]?.width ?? 0),
      6,
    );
    expect(unitGeometry(sp, 'word', engine.ck)).toBe(unitGeometry(sp, 'word', engine.ck));
  });
});

describe('kinetic timing', () => {
  it('staggers units across overall progress', () => {
    expect(unitProgress(0, [0, 1, 2], 1)).toEqual([0, 0, 0]);
    expect(unitProgress(1, [0, 1, 2], 1)).toEqual([1, 1, 1]);
    // One after another: each unit has a third of the time.
    const mid = unitProgress(0.5, [0, 1, 2], 1);
    expect(mid[0]).toBe(1);
    expect(mid[1]).toBeCloseTo(0.5);
    expect(mid[2]).toBe(0);
    // Stagger 0 moves every unit together.
    expect(unitProgress(0.3, [0, 1, 2], 0)).toEqual([0.3, 0.3, 0.3]);
  });

  it('orders units forward, reverse, from the center and from the edges', () => {
    expect(unitRanks(5, 'forward')).toEqual([0, 1, 2, 3, 4]);
    expect(unitRanks(5, 'reverse')).toEqual([4, 3, 2, 1, 0]);
    expect(unitRanks(5, 'center')).toEqual([2, 1, 0, 1, 2]);
    expect(unitRanks(4, 'edges')).toEqual([0, 1, 1, 0]);
  });

  it('eases poses from `from` to `to`', () => {
    const spec = parseKinetic(
      { by: 'word', from: { opacity: 0, y: 40, scale: 0.5 }, easing: 'linear', stagger: 0 },
      'k',
    );
    if (spec === null) throw new Error('spec');
    const [half] = unitPoses(spec, 1, 0.5);
    expect(half?.pose).toEqual({ opacity: 0.5, x: 0, y: 20, scale: 0.75, rotation: 0 });
    expect(unitPoses(spec, 1, 1)[0]?.pose).toEqual(REST);
  });

  it('defaults to a fade in, with given pose fields over the rest pose', () => {
    expect(parseKinetic({ by: 'line' }, 'k')?.from).toEqual({ ...REST, opacity: 0 });
    expect(parseKinetic({ by: 'line', from: { y: 10 } }, 'k')?.from).toEqual({ ...REST, y: 10 });
    expect(() => parseKinetic({ by: 'letter' }, 'k')).toThrow(/"grapheme", "word" or "line"/);
    expect(() => parseKinetic({ by: 'word', from: { blur: 2 } }, 'k')).toThrow(/Unknown pose field/);
    expect(() => parseKinetic({ by: 'word', easing: 'cubic-sideways' }, 'k')).toThrow(/Bad kinetic easing/);
  });

  it('builds pose matrices about a pivot', () => {
    const m = poseMatrix({ opacity: 1, x: 10, y: 0, scale: 2, rotation: 90 }, 100, 50);
    // The pivot moves by the offset only.
    expect(m[0] * 100 + m[2] * 50 + m[4]).toBeCloseTo(110);
    expect(m[1] * 100 + m[3] * 50 + m[5]).toBeCloseTo(50);
    // A point right of the pivot turns clockwise to below it, twice as far.
    expect(m[0] * 101 + m[2] * 50 + m[4]).toBeCloseTo(110);
    expect(m[1] * 101 + m[3] * 50 + m[5]).toBeCloseTo(52);
  });
});
