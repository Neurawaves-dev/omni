/**
 * A text node's content: its spans (or its single `text`), each with the
 * token layers its style resolves from and its fill. Browser-safe.
 */
import { normalizePaint, type Paint } from '@omni/core';
import { textError } from './errors.ts';
import type { ParagraphSpec, TextAlignName } from './paragraph.ts';
import { detectDirection } from './segment.ts';
import { checkToken, resolveStyle, resolveToken, type TextStyleToken } from './style.ts';

/** A span of rich text: its text plus any style field, a token in `style`, and a `fill`. */
export type SpanInput = TextStyleToken & { text: string; style?: string | TextStyleToken; fill?: unknown };

export type ContentSpan = { text: string; layers: TextStyleToken[]; fill: Paint | null };

export type TextContent = { text: string; spans: ContentSpan[] };

const SPAN_KEYS = new Set([
  'text',
  'style',
  'fill',
  'font',
  'fallback',
  'size',
  'weight',
  'italic',
  'stretch',
  'opticalSize',
  'axes',
  'features',
  'lineHeight',
  'tracking',
  'letterSpacing',
  'wordSpacing',
  'locale',
]);

/** The node props that are style fields, in token form. */
const NODE_STYLE_PROPS = [
  'font',
  'fallback',
  'size',
  'weight',
  'italic',
  'stretch',
  'opticalSize',
  'axes',
  'features',
  'lineHeight',
  'letterSpacing',
  'wordSpacing',
  'locale',
] as const;

function bad(path: string, message: string): never {
  throw textError('OMNI_TEXT_BAD_STYLE', message, { path });
}

/** Resolve a text node's props (as emit receives them) to its content. */
export function resolveContent(props: Readonly<Record<string, unknown>>, id: string): TextContent {
  const path = `nodes.${id}.props`;
  const own: Record<string, unknown> = {};
  for (const key of NODE_STYLE_PROPS) if (props[key] !== null && props[key] !== undefined) own[key] = props[key];
  const nodeLayers = [resolveToken(props.style, `${path}.style`, props.typeTokens), checkToken(own, path)];
  const fill = (props.fill ?? null) as Paint | null;
  const spansProp = props.spans;
  if (spansProp === null || spansProp === undefined) {
    const text = String(props.text ?? '');
    return { text, spans: [{ text, layers: nodeLayers, fill }] };
  }
  if (!Array.isArray(spansProp)) bad(`${path}.spans`, 'Expected a list of spans ({ text, ...style }) or null.');
  const spans: ContentSpan[] = [];
  for (const [i, raw] of spansProp.entries()) {
    const at = `${path}.spans[${i}]`;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) bad(at, 'Expected a span object.');
    const span = raw as Record<string, unknown>;
    for (const key of Object.keys(span)) if (!SPAN_KEYS.has(key)) bad(`${at}.${key}`, `Unknown span field "${key}".`);
    if (typeof span.text !== 'string') bad(`${at}.text`, 'Every span needs a `text` string.');
    const { text, style, fill: spanFill, ...fields } = span;
    const layers = [...nodeLayers, resolveToken(style, `${at}.style`, props.typeTokens), checkToken(fields, at)];
    let paint: Paint | null = fill;
    if (spanFill !== undefined) {
      try {
        paint = normalizePaint(spanFill, `${at}.fill`);
      } catch (cause) {
        throw textError('OMNI_TEXT_BAD_STYLE', `Bad span fill: ${(cause as Error).message}`, {
          path: `${at}.fill`,
          cause,
        });
      }
    }
    if (text !== '') spans.push({ text, layers, fill: paint });
  }
  return { text: spans.map((s) => s.text).join(''), spans };
}

export type LayoutParams = {
  align: TextAlignName;
  direction: 'auto' | 'ltr' | 'rtl';
  width: number | null;
  maxLines: number | null;
  ellipsis: string | null;
};

/** The paragraph spec of some content at a size scale. */
export function paragraphSpec(content: TextContent, params: LayoutParams, scale: number, path: string): ParagraphSpec {
  return {
    spans: content.spans.map((s) => ({ text: s.text, style: resolveStyle(s.layers, path, scale) })),
    align: params.align,
    direction: params.direction === 'auto' ? detectDirection(content.text) : params.direction,
    width: params.width,
    maxLines: params.maxLines,
    ellipsis: params.ellipsis,
  };
}
