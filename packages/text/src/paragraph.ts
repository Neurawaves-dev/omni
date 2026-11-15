/**
 * The paragraph wrapper: build a CanvasKit Paragraph (SkParagraph, with
 * HarfBuzz shaping, ICU bidi and line breaking) from a ParagraphSpec, lay it
 * out, and read back what drawing and kinetic units need: line boxes, glyph
 * runs with their fonts, positions, clusters and ink, grapheme boundaries and
 * the boundaries where effects may cut without splitting a glyph cluster.
 * Browser-safe: no Node modules.
 */
import type { Rect } from '@omni/core';
import type { CanvasKit, Font as CkFont, FontCollection, Paragraph } from 'canvaskit-wasm';
import { fontLibrary } from './fonts/library.ts';
import { graphemeBoundaries, hasJoiningScript, utf8ToUtf16 } from './segment.ts';
import type { SpanStyle } from './style.ts';

export type TextAlignName = 'start' | 'end' | 'left' | 'right' | 'center' | 'justify';

export type SpanSpec = { text: string; style: SpanStyle };

/** Everything that decides how a paragraph shapes and breaks. Its canonical JSON is the cache key. */
export type ParagraphSpec = {
  spans: SpanSpec[];
  align: TextAlignName;
  direction: 'ltr' | 'rtl';
  /** Wrap width in pixels, or null for no wrapping (lines break only at newlines). */
  width: number | null;
  maxLines: number | null;
  ellipsis: string | null;
};

export type GlyphRun = {
  line: number;
  /** Index of the span the run belongs to. */
  span: number;
  /** Family name inside the run's font file. */
  family: string;
  /** The CanvasKit font the run draws with (owned by the shaped paragraph). */
  font: CkFont;
  glyphs: Uint16Array;
  /** x, y of each glyph in paragraph coordinates; y is the baseline. */
  positions: Float32Array;
  /** x after the last glyph. */
  end: number;
  /** UTF-16 offset where each glyph's cluster starts. */
  clusters: Int32Array;
  /** Ink box of each glyph (left, top, right, bottom) in paragraph coordinates. */
  ink: Float32Array;
  /** SkParagraph slants a run whose family has no italic face when italic is asked for. */
  fakeItalic: boolean;
};

export type LineBox = {
  index: number;
  start: number;
  end: number;
  /** End without trailing white space. */
  endTrimmed: number;
  left: number;
  width: number;
  baseline: number;
  /** The baseline glyphs are drawn on (SkParagraph rounds it to a whole pixel). */
  glyphBaseline: number;
  ascent: number;
  descent: number;
  /** The line's band: adjacent lines share their boundary, so bands tile the paragraph. */
  top: number;
  bottom: number;
};

export type ShapedParagraph = {
  key: string;
  spec: ParagraphSpec;
  text: string;
  paragraph: Paragraph;
  /** The width it was laid out at: the wrap width, or the longest line when it does not wrap. */
  width: number;
  height: number;
  longestLine: number;
  minIntrinsicWidth: number;
  maxIntrinsicWidth: number;
  /** maxLines cut the text. */
  exceeded: boolean;
  lines: LineBox[];
  runs: GlyphRun[];
  /** Union of glyph ink in paragraph coordinates, or null when nothing has ink. */
  ink: Rect | null;
  graphemes: number[];
  /** Grapheme boundaries that are also glyph-cluster boundaries: where effects may cut. */
  safe: number[];
  safeSet: ReadonlySet<number>;
  /** The text has letters of a joining script. */
  joined: boolean;
  /** Code points no font of the chain could shape. */
  unresolved: number[];
  /** UTF-16 start of each span, plus the text length. */
  spanStarts: number[];
  /** Per-kind unit geometry, filled on demand by units.ts. */
  readonly memo: Map<string, unknown>;
};

/** The text of a spec. */
export function specText(spec: ParagraphSpec): string {
  return spec.spans.map((s) => s.text).join('');
}

function align(ck: CanvasKit, name: TextAlignName) {
  switch (name) {
    case 'left':
      return ck.TextAlign.Left;
    case 'right':
      return ck.TextAlign.Right;
    case 'center':
      return ck.TextAlign.Center;
    case 'justify':
      return ck.TextAlign.Justify;
    case 'end':
      return ck.TextAlign.End;
    default:
      return ck.TextAlign.Start;
  }
}

const sortedEntries = (o: Record<string, number>): [string, number][] =>
  Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * CanvasKit text style for a span. Weight goes through the `wght` axis and
 * the requested CSS weight stays normal, so SkParagraph never fakes bold.
 */
function textStyle(ck: CanvasKit, s: SpanStyle) {
  return new ck.TextStyle({
    color: ck.BLACK,
    fontFamilies: s.families,
    fontSize: s.size,
    fontStyle: {
      weight: ck.FontWeight.Normal,
      slant: s.italic ? ck.FontSlant.Italic : ck.FontSlant.Upright,
      width: ck.FontWidth.Normal,
    },
    fontVariations: sortedEntries(s.variations).map(([axis, value]) => ({ axis, value })),
    fontFeatures: sortedEntries(s.features).map(([name, value]) => ({ name, value })),
    letterSpacing: s.letterSpacing,
    wordSpacing: s.wordSpacing,
    ...(s.lineHeight === null ? {} : { heightMultiplier: s.lineHeight, halfLeading: true }),
    locale: s.locale ?? '',
  });
}

/** Build and lay out the CanvasKit paragraph for a spec. The caller deletes it. */
export function makeParagraph(ck: CanvasKit, collection: FontCollection, spec: ParagraphSpec): Paragraph {
  const first = spec.spans[0]?.style;
  if (first === undefined) throw new Error('A paragraph needs at least one span.');
  const style = new ck.ParagraphStyle({
    textStyle: textStyle(ck, first),
    textAlign: align(ck, spec.align),
    textDirection: spec.direction === 'rtl' ? ck.TextDirection.RTL : ck.TextDirection.LTR,
    applyRoundingHack: false,
    replaceTabCharacters: true,
    ...(spec.maxLines === null ? {} : { maxLines: spec.maxLines }),
    ...(spec.ellipsis === null ? {} : { ellipsis: spec.ellipsis }),
  });
  const builder = ck.ParagraphBuilder.MakeFromFontCollection(style, collection);
  try {
    for (const span of spec.spans) {
      builder.pushStyle(textStyle(ck, span.style));
      builder.addText(span.text);
      builder.pop();
    }
    const paragraph = builder.build();
    if (spec.width === null) {
      paragraph.layout(1e7);
      // A hair over the widest line, so laying out again never re-wraps it.
      paragraph.layout(Math.ceil(paragraph.getMaxIntrinsicWidth() * 64 + 1) / 64);
    } else {
      paragraph.layout(Math.max(spec.width, 1 / 64));
    }
    return paragraph;
  } finally {
    builder.delete();
  }
}

function utf16At(map: Int32Array, byte: number, length: number): number {
  for (let b = Math.min(Math.max(byte, 0), map.length - 1); b >= 0; b--) {
    const v = map[b] as number;
    if (v >= 0) return Math.min(v, length);
  }
  return 0;
}

function spanIndex(starts: readonly number[], at: number): number {
  let lo = 0;
  let hi = starts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] as number) <= at) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

/** Whether SkParagraph slants this run: italic asked for, and the run's family has no italic face. */
function isFakeItalic(style: SpanStyle, family: string): boolean {
  if (!style.italic) return false;
  const owns = (name: string) => fontLibrary.get(name)?.faces.some((f) => f.internal === family) === true;
  const name = style.families.find(owns) ?? fontLibrary.list().find((f) => owns(f.name))?.name;
  return name !== undefined && fontLibrary.get(name)?.hasItalic === false;
}

/** Lay out a spec and read back lines, runs, ink and boundaries. */
export function shapeParagraph(
  ck: CanvasKit,
  collection: FontCollection,
  spec: ParagraphSpec,
  key: string,
): ShapedParagraph {
  const text = specText(spec);
  const paragraph = makeParagraph(ck, collection, spec);
  const spanStarts: number[] = [];
  let at = 0;
  for (const span of spec.spans) {
    spanStarts.push(at);
    at += span.text.length;
  }
  spanStarts.push(text.length);

  const height = paragraph.getHeight();
  const metrics = paragraph.getLineMetrics();
  const shapedLines = paragraph.getShapedLines();
  const lines: LineBox[] = metrics.map((m, index) => ({
    index,
    start: m.startIndex,
    end: m.endIndex,
    endTrimmed: m.endExcludingWhitespaces,
    left: m.left,
    width: m.width,
    baseline: m.baseline,
    glyphBaseline: shapedLines[index]?.baseline ?? m.baseline,
    ascent: m.ascent,
    descent: m.descent,
    top: m.baseline - m.ascent,
    bottom: m.baseline + m.descent,
  }));
  for (let i = 1; i < lines.length; i++) {
    const above = lines[i - 1] as LineBox;
    const below = lines[i] as LineBox;
    const shared = (above.bottom + below.top) / 2;
    above.bottom = shared;
    below.top = shared;
  }
  if (lines.length > 0) {
    (lines[0] as LineBox).top = Math.min(0, (lines[0] as LineBox).top);
    const last = lines[lines.length - 1] as LineBox;
    last.bottom = Math.max(height, last.bottom);
  }

  const map = utf8ToUtf16(text);
  const runs: GlyphRun[] = [];
  const clusterSet = new Set<number>([0, text.length]);
  let inkL = Number.POSITIVE_INFINITY;
  let inkT = Number.POSITIVE_INFINITY;
  let inkR = Number.NEGATIVE_INFINITY;
  let inkB = Number.NEGATIVE_INFINITY;
  for (const [lineIndex, line] of shapedLines.entries()) {
    for (const run of line.runs) {
      const n = run.glyphs.length;
      const typeface = run.typeface;
      if (n === 0) {
        typeface?.delete();
        continue;
      }
      const family = typeface?.getFamilyName() ?? '';
      const scaleX = (run as { scaleX?: number }).scaleX;
      const allGlyphs = Uint16Array.from(run.glyphs);
      const allPositions = Float32Array.from(run.positions.subarray(0, 2 * n));
      const runEnd = run.positions[2 * n] ?? (allPositions[2 * n - 2] as number);
      const allClusters = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        allClusters[i] = utf16At(map, run.offsets[i] as number, text.length);
        clusterSet.add(allClusters[i] as number);
      }
      // SkParagraph merges spans of the same style into one run; split it again at span
      // boundaries (by each glyph's cluster), so every run has one span and draws with its fill.
      let from = 0;
      while (from < n) {
        const span = spanIndex(spanStarts, allClusters[from] as number);
        let to = from + 1;
        while (to < n && spanIndex(spanStarts, allClusters[to] as number) === span) to++;
        const font = new ck.Font(typeface, run.size);
        font.setSubpixel(true);
        font.setEdging(ck.FontEdging.AntiAlias);
        font.setHinting(ck.FontHinting.Slight);
        if (scaleX !== undefined && scaleX !== 1) font.setScaleX(scaleX);
        const fakeItalic = isFakeItalic((spec.spans[span] as SpanSpec).style, family);
        if (fakeItalic) font.setSkewX(-1 / 4);
        const glyphs = allGlyphs.slice(from, to);
        const positions = allPositions.slice(2 * from, 2 * to);
        const end = to < n ? (allPositions[2 * to] as number) : runEnd;
        const clusters = allClusters.slice(from, to);
        const count = to - from;
        const bounds = font.getGlyphBounds(glyphs, null);
        const ink = new Float32Array(4 * count);
        for (let i = 0; i < count; i++) {
          const x = positions[2 * i] as number;
          const y = positions[2 * i + 1] as number;
          const l = (bounds[4 * i] as number) + x;
          const t = (bounds[4 * i + 1] as number) + y;
          const r = (bounds[4 * i + 2] as number) + x;
          const b = (bounds[4 * i + 3] as number) + y;
          ink.set([l, t, r, b], 4 * i);
          if (r > l && b > t) {
            if (l < inkL) inkL = l;
            if (t < inkT) inkT = t;
            if (r > inkR) inkR = r;
            if (b > inkB) inkB = b;
          }
        }
        runs.push({ line: lineIndex, span, family, font, glyphs, positions, end, clusters, ink, fakeItalic });
        from = to;
      }
      typeface?.delete();
    }
  }
  for (const line of lines) {
    clusterSet.add(line.start);
    clusterSet.add(line.end);
  }
  const locale = spec.spans[0]?.style.locale ?? null;
  const graphemes = graphemeBoundaries(text, locale);
  const safe = graphemes.filter((b) => clusterSet.has(b));
  return {
    key,
    spec,
    text,
    paragraph,
    width: paragraph.getMaxWidth(),
    height,
    longestLine: paragraph.getLongestLine(),
    minIntrinsicWidth: paragraph.getMinIntrinsicWidth(),
    maxIntrinsicWidth: paragraph.getMaxIntrinsicWidth(),
    exceeded: paragraph.didExceedMaxLines(),
    lines,
    runs,
    ink: inkR > inkL ? { x: inkL, y: inkT, width: inkR - inkL, height: inkB - inkT } : null,
    graphemes,
    safe,
    safeSet: new Set(safe),
    joined: hasJoiningScript(text),
    unresolved: paragraph.unresolvedCodepoints(),
    spanStarts,
    memo: new Map(),
  };
}

/** Free the CanvasKit objects of a shaped paragraph. */
export function deleteShaped(shaped: ShapedParagraph): void {
  for (const run of shaped.runs) run.font.delete();
  shaped.paragraph.delete();
}
