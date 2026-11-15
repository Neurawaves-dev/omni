/**
 * Missing-glyph detection (R5.4, R16.1): before shaping, check every
 * character of a text node against the cmap of each font in its fallback
 * chain. Glyph id 0 is .notdef, so a character whose id is 0 in every font
 * would draw as an empty box. T17 turns these issues into quality checks.
 */
import { type Composition, errorDocAnchor, type Node, type NodeSpec } from '@omni/core';
import { resolveContent } from './content.ts';
import { currentEngine, type TextEngine } from './engine.ts';
import { TEXT_ERRORS } from './errors.ts';
import { resolveStyle } from './style.ts';

export type MissingGlyphIssue = {
  code: 'OMNI_TEXT_MISSING_GLYPH';
  severity: 'error';
  nodeId: string;
  /** The text that was checked (one of the node's values when its text is animated). */
  text: string;
  /** The missing characters, each once, in order of first use. */
  missing: string;
  /** The same characters as U+XXXX. */
  codepoints: string[];
  /** UTF-16 ranges of the missing characters in `text`. */
  ranges: [number, number][];
  /** The families that were checked, in order. */
  fonts: string[];
  message: string;
  hint: string;
  docAnchor: string;
  path: string;
};

/** Controls, format characters and separators: they never need a glyph. */
const INVISIBLE = /^[\p{Cc}\p{Cf}\p{Z}]$/u;

/** Characters that never need a glyph: invisible ones, variation selectors and tags. */
function ignorable(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  if ((cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0000 && cp <= 0xe007f) || (cp >= 0xe0100 && cp <= 0xe01ef))
    return true;
  return INVISIBLE.test(ch);
}

const ANIMATIONS = new Set(['keyframes', 'tween', 'spring', 'driver', 'const', 'expr']);

/** Every value a prop can take that is known without evaluating: constants, keyframe values, tween ends. */
function values(prop: unknown): unknown[] {
  if (typeof prop === 'function') return [];
  if (prop === null || typeof prop !== 'object' || Array.isArray(prop)) return [prop];
  const p = prop as Record<string, unknown>;
  if (typeof p.kind !== 'string' || !ANIMATIONS.has(p.kind)) return [prop];
  switch (p.kind) {
    case 'const':
      return [p.value];
    case 'keyframes':
      return Array.isArray(p.frames) ? p.frames.map((f) => (f as { value?: unknown }).value) : [];
    case 'tween':
    case 'spring':
      return [p.from, p.to];
    case 'driver':
      return [p.default];
    default:
      return [];
  }
}

/** Constant props for each combination of the node's known text values (other props take their first value). */
function variants(props: Readonly<Record<string, unknown>>): Record<string, unknown>[] {
  const base: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(props)) {
    if (key === 'text' || key === 'spans') continue;
    const vs = values(prop);
    if (vs.length > 0) base[key] = vs[0];
  }
  const out: Record<string, unknown>[] = [];
  const spans = values(props.spans).filter((v) => v !== null && v !== undefined);
  for (const value of spans) out.push({ ...base, spans: value });
  if (spans.length === 0)
    for (const value of values(props.text)) if (typeof value === 'string') out.push({ ...base, text: value });
  return out;
}

const hex = (cp: number): string => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * Characters of a text node (an IR node or a builder spec) that no font of
 * its fallback chain covers, as issues with code OMNI_TEXT_MISSING_GLYPH.
 * Needs the text engine (see textReady()).
 */
export function findMissingGlyphs(
  textNode: Node | NodeSpec,
  options: { engine?: TextEngine } = {},
): MissingGlyphIssue[] {
  const id = 'id' in textNode && typeof textNode.id === 'string' ? textNode.id : 'text';
  if (textNode.type !== 'text') return [];
  const engine = options.engine ?? currentEngine(`nodes.${id}`);
  const covered = new Map<string, boolean>();
  const issues: MissingGlyphIssue[] = [];
  const seen = new Set<string>();
  for (const props of variants(textNode.props as Record<string, unknown>)) {
    const content = resolveContent(props, id);
    if (seen.has(content.text)) continue;
    seen.add(content.text);
    const missing: string[] = [];
    const ranges: [number, number][] = [];
    const fonts: string[] = [];
    let at = 0;
    for (const span of content.spans) {
      const families = resolveStyle(span.layers, `nodes.${id}.props`).families;
      for (const f of families) if (!fonts.includes(f)) fonts.push(f);
      for (const ch of span.text) {
        const start = at;
        at += ch.length;
        if (ignorable(ch)) continue;
        const has = families.some((family) => {
          const key = `${family}\u0000${ch}`;
          let ok = covered.get(key);
          if (ok === undefined) {
            const typeface = engine.coverage(family);
            ok = typeface !== null && (typeface.getGlyphIDs(ch)[0] ?? 0) !== 0;
            covered.set(key, ok);
          }
          return ok;
        });
        if (has) continue;
        if (!missing.includes(ch)) missing.push(ch);
        const last = ranges[ranges.length - 1];
        if (last !== undefined && last[1] === start) last[1] = at;
        else ranges.push([start, at]);
      }
    }
    if (missing.length === 0) continue;
    const codepoints = missing.map((ch) => hex(ch.codePointAt(0) ?? 0));
    issues.push({
      code: 'OMNI_TEXT_MISSING_GLYPH',
      severity: 'error',
      nodeId: id,
      text: content.text,
      missing: missing.join(''),
      codepoints,
      ranges,
      fonts,
      message: `Text node "${id}" has ${missing.length} character${missing.length === 1 ? '' : 's'} no font covers: ${codepoints.join(', ')}.`,
      hint: TEXT_ERRORS.OMNI_TEXT_MISSING_GLYPH.hint,
      docAnchor: errorDocAnchor('OMNI_TEXT_MISSING_GLYPH'),
      path: `nodes.${id}.props.${textNode.props.spans === undefined || textNode.props.spans === null ? 'text' : 'spans'}`,
    });
  }
  return issues;
}

/** Missing-glyph issues for every text node of a composition. */
export function findMissingGlyphsIn(ir: Composition, options: { engine?: TextEngine } = {}): MissingGlyphIssue[] {
  return Object.values(ir.nodes).flatMap((n) => (n.type === 'text' ? findMissingGlyphs(n, options) : []));
}
