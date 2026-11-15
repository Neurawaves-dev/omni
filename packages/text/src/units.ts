/**
 * Kinetic units: graphemes, words and lines taken from a shaped paragraph.
 * Each unit is a UTF-16 range whose ends are safe boundaries (grapheme
 * boundaries that no glyph cluster spans), with its rectangles from the
 * paragraph's range rects, its glyphs by run, and its ink. Blank text joins
 * the unit before it on the same line. In joined scripts, words and lines
 * never cut between two letters that connect.
 * Browser-safe: no Node modules.
 */
import type { Rect } from '@omni/core';
import type { CanvasKit } from 'canvaskit-wasm';
import type { LineBox, ShapedParagraph } from './paragraph.ts';
import { isBlank, joinsAcross, wordSegments } from './segment.ts';

export type UnitKind = 'grapheme' | 'word' | 'line';

export const UNIT_KINDS: readonly UnitKind[] = ['grapheme', 'word', 'line'];

/** The glyphs of a unit within one run, ready to draw. */
export type UnitPart = { run: number; glyphs: Uint16Array; positions: Float32Array; indices: Uint32Array };

export type UnitGeometry = {
  index: number;
  start: number;
  end: number;
  line: number;
  /** Rects in paragraph coordinates: x edges at the unit's cluster boundaries, y spanning its line band. */
  rects: Rect[];
  /** The same rects, with the outer edges of each line and the paragraph pushed out to cover ink overhang. */
  maskRects: Rect[];
  /** Union of rects, or null when the unit has no visible extent (cut by maxLines). */
  box: Rect | null;
  baseline: number;
  /** Union of the unit's glyph ink, or null when it has none. */
  ink: Rect | null;
  parts: UnitPart[];
};

function lineAt(lines: readonly LineBox[], at: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((lines[mid] as LineBox).start <= at) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

/** Where words start: after white space, and between two adjacent words (scripts written without spaces). */
function wordCuts(text: string, locale: string | null): number[] {
  const segments = wordSegments(text, locale);
  const cuts: number[] = [];
  for (const [k, seg] of segments.entries()) {
    const prev = segments[k - 1];
    const blank = isBlank(text.slice(seg.start, seg.end));
    if (blank) continue;
    if (prev === undefined || isBlank(text.slice(prev.start, prev.end)) || (prev.wordLike && seg.wordLike)) {
      cuts.push(seg.start);
    }
  }
  return cuts;
}

/** The UTF-16 ranges of a paragraph's units of one kind, in logical order. */
export function unitRanges(sp: ShapedParagraph, kind: UnitKind): [number, number][] {
  const text = sp.text;
  const n = text.length;
  if (n === 0) return [];
  const locale = sp.spec.spans[0]?.style.locale ?? null;
  const candidates =
    kind === 'grapheme' ? sp.safe : kind === 'line' ? sp.lines.map((l) => l.start) : wordCuts(text, locale);
  const cuts = new Set<number>([0, n]);
  for (const c of candidates) {
    if (c <= 0 || c >= n || !sp.safeSet.has(c)) continue;
    if (kind !== 'grapheme' && joinsAcross(text, c)) continue;
    cuts.add(c);
  }
  for (const line of sp.lines) if (line.start > 0 && line.start < n) cuts.add(line.start);
  const sorted = [...cuts].sort((a, b) => a - b);
  const segments: [number, number][] = [];
  for (let i = 0; i + 1 < sorted.length; i++) segments.push([sorted[i] as number, sorted[i + 1] as number]);
  // Blank segments join the unit before them on the same line, else the one after.
  const out: [number, number][] = [];
  let pending: number | null = null;
  for (const [start, end] of segments) {
    const blank = isBlank(text.slice(start, end));
    if (!blank) {
      out.push([pending ?? start, end]);
      pending = null;
      continue;
    }
    const last = out[out.length - 1];
    if (last !== undefined && pending === null && lineAt(sp.lines, last[0]) === lineAt(sp.lines, start)) {
      last[1] = end;
    } else {
      pending ??= start;
    }
  }
  const last = out[out.length - 1];
  if (pending !== null && last !== undefined) last[1] = n;
  return out;
}

const union = (a: Rect | null, b: Rect): Rect => {
  if (a === null) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

function lineInk(sp: ShapedParagraph): (Rect | null)[] {
  const out: (Rect | null)[] = sp.lines.map(() => null);
  for (const run of sp.runs) {
    for (let g = 0; g < run.glyphs.length; g++) {
      const l = run.ink[4 * g] as number;
      const t = run.ink[4 * g + 1] as number;
      const r = run.ink[4 * g + 2] as number;
      const b = run.ink[4 * g + 3] as number;
      if (r > l && b > t) out[run.line] = union(out[run.line] ?? null, { x: l, y: t, width: r - l, height: b - t });
    }
  }
  return out;
}

/** Push the outer edges of each line's outermost rects (and the paragraph's top and bottom) out over ink overhang. */
function extendOuterEdges(sp: ShapedParagraph, units: UnitGeometry[]): void {
  const inks = lineInk(sp);
  const lastLine = sp.lines.length - 1;
  const byLine = new Map<number, Rect[]>();
  for (const unit of units) {
    for (const rect of unit.maskRects) {
      const line = sp.lines.findIndex((l) => rect.y + rect.height / 2 >= l.top && rect.y + rect.height / 2 <= l.bottom);
      const list = byLine.get(line) ?? [];
      list.push(rect);
      byLine.set(line, list);
    }
  }
  for (const [index, rects] of byLine) {
    const line = sp.lines[index];
    if (line === undefined) continue;
    const pad = line.bottom - line.top;
    const ink = inks[index] ?? null;
    let left = rects[0] as Rect;
    let right = rects[0] as Rect;
    for (const r of rects) {
      if (r.x < left.x) left = r;
      if (r.x + r.width > right.x + right.width) right = r;
    }
    const newLeft = Math.min(left.x, ink?.x ?? left.x) - pad;
    left.width += left.x - newLeft;
    left.x = newLeft;
    const newRight = Math.max(right.x + right.width, ink === null ? 0 : ink.x + ink.width) + pad;
    right.width = newRight - right.x;
    for (const r of rects) {
      if (index === 0) {
        const top = Math.min(r.y, ink?.y ?? r.y) - pad;
        r.height += r.y - top;
        r.y = top;
      }
      if (index === lastLine) {
        const bottom = Math.max(r.y + r.height, ink === null ? 0 : ink.y + ink.height) + pad;
        r.height = bottom - r.y;
      }
    }
  }
}

/** Geometry of every unit of a kind (memoized on the shaped paragraph). */
export function unitGeometry(sp: ShapedParagraph, kind: UnitKind, ck: CanvasKit): UnitGeometry[] {
  const memoKey = `units:${kind}`;
  const memo = sp.memo.get(memoKey) as UnitGeometry[] | undefined;
  if (memo !== undefined) return memo;
  const units: UnitGeometry[] = unitRanges(sp, kind).map(([start, end], index) => {
    // The unit's line is the line of its first visible character (leading blank lines join the unit after them).
    let first = start;
    while (first < end - 1 && isBlank(sp.text[first] ?? '')) first++;
    const line = sp.lines[lineAt(sp.lines, first)] as LineBox | undefined;
    const rects: Rect[] = [];
    for (const r of sp.paragraph.getRectsForRange(start, end, ck.RectHeightStyle.Tight, ck.RectWidthStyle.Tight)) {
      const [l, t, rr, b] = r.rect as unknown as [number, number, number, number];
      if (!(rr > l)) continue;
      const mid = (t + b) / 2;
      const band = sp.lines.find((ln) => mid >= ln.top && mid <= ln.bottom) ?? line;
      if (band === undefined) continue;
      rects.push({ x: l, y: band.top, width: rr - l, height: band.bottom - band.top });
    }
    let box: Rect | null = null;
    for (const r of rects) box = union(box, r);
    let ink: Rect | null = null;
    const parts: UnitPart[] = [];
    for (const [runIndex, run] of sp.runs.entries()) {
      const picked: number[] = [];
      for (let g = 0; g < run.glyphs.length; g++) {
        const c = run.clusters[g] as number;
        if (c < start || c >= end) continue;
        picked.push(g);
        const l = run.ink[4 * g] as number;
        const t = run.ink[4 * g + 1] as number;
        const r = run.ink[4 * g + 2] as number;
        const b = run.ink[4 * g + 3] as number;
        if (r > l && b > t) ink = union(ink, { x: l, y: t, width: r - l, height: b - t });
      }
      if (picked.length === 0) continue;
      const indices = Uint32Array.from(picked);
      const glyphs = new Uint16Array(picked.length);
      const positions = new Float32Array(2 * picked.length);
      for (const [k, g] of picked.entries()) {
        glyphs[k] = run.glyphs[g] as number;
        positions[2 * k] = run.positions[2 * g] as number;
        positions[2 * k + 1] = run.positions[2 * g + 1] as number;
      }
      parts.push({ run: runIndex, glyphs, positions, indices });
    }
    return {
      index,
      start,
      end,
      line: line?.index ?? 0,
      rects,
      maskRects: rects.map((r) => ({ ...r })),
      box,
      baseline: line?.glyphBaseline ?? 0,
      ink,
      parts,
    };
  });
  extendOuterEdges(sp, units);
  sp.memo.set(memoKey, units);
  return units;
}
