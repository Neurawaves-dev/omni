/**
 * Type style tokens and their resolution. A token is a partial style (font,
 * size, weight, line height, tracking, features, ...). A text node's style is
 * resolved per span from, lowest priority first: the base style, the node's
 * token, the node's own props, the span's token and the span's own fields.
 * Themes (T15) supply their own token objects; these built-ins are neutral.
 */
import { textError } from './errors.ts';
import { fontLibrary } from './fonts/library.ts';

export type TextStyleToken = {
  /** A family, or families tried in order before the fallback chain. */
  font?: string | readonly string[];
  /** Families tried after `font`. Default: the manifest fallback chain. `[]` turns fallback off. */
  fallback?: readonly string[];
  /** Font size in pixels. */
  size?: number;
  /** 1 to 1000; drives the `wght` axis. Omni never synthesizes bold. */
  weight?: number;
  italic?: boolean;
  /** The `wdth` axis, in percent of normal width. */
  stretch?: number;
  /** The `opsz` axis. Default ("auto"): the font size in pixels, as CSS does. */
  opticalSize?: number | 'auto';
  /** Other variation axes by tag, for example `{ GRAD: 50 }`. */
  axes?: Readonly<Record<string, number>>;
  /** OpenType features by tag, for example `{ tnum: 1, liga: 0 }`. */
  features?: Readonly<Record<string, number | boolean>>;
  /** Line height as a multiple of the font size. Default: the font's own line spacing. */
  lineHeight?: number;
  /** Letter spacing in em (fractions of the font size). `letterSpacing` in pixels wins over it. */
  tracking?: number;
  letterSpacing?: number;
  wordSpacing?: number;
  /** BCP 47 language tag; affects shaping, line breaking and word units. */
  locale?: string;
};

/** Built-in type tokens. Use their names in `style`, or pass a token object. */
export const TYPE_TOKENS: Readonly<Record<string, Readonly<TextStyleToken>>> = Object.freeze({
  display: { font: 'Inter', size: 96, weight: 800, lineHeight: 1.05, tracking: -0.02 },
  headline: { font: 'Inter', size: 64, weight: 700, lineHeight: 1.1, tracking: -0.01 },
  title: { font: 'Inter', size: 44, weight: 650, lineHeight: 1.15 },
  body: { font: 'Inter', size: 32, weight: 400, lineHeight: 1.4 },
  caption: { font: 'Inter', size: 24, weight: 500, lineHeight: 1.3 },
  label: { font: 'Inter', size: 20, weight: 600, lineHeight: 1.2, tracking: 0.04 },
  code: { font: 'JetBrains Mono', size: 28, weight: 450, lineHeight: 1.45 },
  serif: { font: 'Source Serif 4', size: 34, weight: 400, lineHeight: 1.45 },
  quote: { font: 'Source Serif 4', size: 44, weight: 400, italic: true, lineHeight: 1.3 },
  hand: { font: 'Caveat', size: 52, weight: 500, lineHeight: 1.2 },
  arabic: { font: ['Noto Naskh Arabic', 'Inter'], size: 40, weight: 400, lineHeight: 1.6 },
  'arabic-display': { font: ['Noto Kufi Arabic', 'Inter'], size: 72, weight: 700, lineHeight: 1.35 },
  math: { font: 'STIX Two Math', size: 40, weight: 400, lineHeight: 1.3 },
});

/** What a style falls back to when nothing sets a field. */
export const BASE_STYLE: Readonly<TextStyleToken> = Object.freeze({ font: 'Inter', size: 48, weight: 400 });

/** A fully resolved span style: what the paragraph is shaped with. Part of the paragraph cache key. */
export type SpanStyle = {
  /** Canonical family names: the style's own, then the fallback chain, without repeats. */
  families: string[];
  size: number;
  italic: boolean;
  /** Variation axis values by tag. `wght` and `opsz` are always set. */
  variations: Record<string, number>;
  features: Record<string, number>;
  letterSpacing: number;
  wordSpacing: number;
  lineHeight: number | null;
  locale: string | null;
};

const TOKEN_KEYS = new Set([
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

const TAG = /^[A-Za-z0-9 ]{4}$/;

function bad(path: string, message: string): never {
  throw textError('OMNI_TEXT_BAD_STYLE', message, { path });
}

const show = (v: unknown): string => (typeof v === 'function' ? 'a function' : JSON.stringify(v));

function finite(v: unknown, path: string, min?: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) bad(path, `Expected a finite number, got ${show(v)}.`);
  if (min !== undefined && v < min) bad(path, `Expected a number >= ${min}, got ${v}.`);
  return v;
}

function names(v: unknown, path: string): string[] {
  const list = typeof v === 'string' ? [v] : v;
  if (!Array.isArray(list) || list.some((s) => typeof s !== 'string' || s.trim() === '')) {
    bad(path, `Expected a family name or a list of family names, got ${show(v)}.`);
  }
  return list as string[];
}

function tagged(v: unknown, path: string, what: string): Record<string, number> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) bad(path, `Expected an object of ${what} by tag.`);
  const out: Record<string, number> = {};
  for (const [tag, value] of Object.entries(v as Record<string, unknown>)) {
    if (!TAG.test(tag)) bad(`${path}.${tag}`, `"${tag}" is not a four-character OpenType tag.`);
    out[tag] = typeof value === 'boolean' ? (value ? 1 : 0) : finite(value, `${path}.${tag}`);
  }
  return out;
}

/** Check a token object, or look up a built-in token by name. A name is looked up in `table` (a theme's tokens) before the built-ins. */
export function resolveToken(value: unknown, path: string, table?: unknown): TextStyleToken {
  if (value === null || value === undefined) return {};
  if (typeof value === 'string') {
    const themed =
      table !== null && typeof table === 'object' && !Array.isArray(table)
        ? (table as Record<string, unknown>)[value]
        : undefined;
    if (themed !== undefined) return checkToken(themed as Record<string, unknown>, `${path}`);
    const token = TYPE_TOKENS[value];
    if (token === undefined) {
      bad(path, `No type token "${value}". Built-in tokens: ${Object.keys(TYPE_TOKENS).join(', ')}.`);
    }
    return token;
  }
  if (typeof value !== 'object' || Array.isArray(value))
    bad(path, `Expected a token name or object, got ${show(value)}.`);
  const token = value as Record<string, unknown>;
  for (const key of Object.keys(token))
    if (!TOKEN_KEYS.has(key)) bad(`${path}.${key}`, `Unknown style field "${key}".`);
  return checkToken(token, path);
}

/** Validate the fields of a token-shaped object (node props and spans use the same fields). */
export function checkToken(t: Record<string, unknown>, path: string): TextStyleToken {
  const out: { -readonly [K in keyof TextStyleToken]: TextStyleToken[K] } = {};
  if (t.font !== undefined && t.font !== null) out.font = names(t.font, `${path}.font`);
  if (t.fallback !== undefined && t.fallback !== null) {
    if (!Array.isArray(t.fallback)) bad(`${path}.fallback`, 'Expected a list of family names.');
    out.fallback = t.fallback.length === 0 ? [] : names(t.fallback, `${path}.fallback`);
  }
  if (t.size !== undefined && t.size !== null) out.size = finite(t.size, `${path}.size`, 0);
  if (t.weight !== undefined && t.weight !== null) {
    const w = finite(t.weight, `${path}.weight`, 1);
    if (w > 1000) bad(`${path}.weight`, `Weights run from 1 to 1000, got ${w}.`);
    out.weight = w;
  }
  if (t.italic !== undefined && t.italic !== null) {
    if (typeof t.italic !== 'boolean') bad(`${path}.italic`, `Expected true or false, got ${show(t.italic)}.`);
    out.italic = t.italic;
  }
  if (t.stretch !== undefined && t.stretch !== null) out.stretch = finite(t.stretch, `${path}.stretch`, 1);
  if (t.opticalSize !== undefined && t.opticalSize !== null) {
    out.opticalSize = t.opticalSize === 'auto' ? 'auto' : finite(t.opticalSize, `${path}.opticalSize`, 0);
  }
  if (t.axes !== undefined && t.axes !== null) out.axes = tagged(t.axes, `${path}.axes`, 'axis values');
  if (t.features !== undefined && t.features !== null)
    out.features = tagged(t.features, `${path}.features`, 'features');
  if (t.lineHeight !== undefined && t.lineHeight !== null)
    out.lineHeight = finite(t.lineHeight, `${path}.lineHeight`, 0);
  if (t.tracking !== undefined && t.tracking !== null) out.tracking = finite(t.tracking, `${path}.tracking`);
  if (t.letterSpacing !== undefined && t.letterSpacing !== null) {
    out.letterSpacing = finite(t.letterSpacing, `${path}.letterSpacing`);
  }
  if (t.wordSpacing !== undefined && t.wordSpacing !== null)
    out.wordSpacing = finite(t.wordSpacing, `${path}.wordSpacing`);
  if (t.locale !== undefined && t.locale !== null) {
    if (typeof t.locale !== 'string') bad(`${path}.locale`, `Expected a BCP 47 language tag, got ${show(t.locale)}.`);
    try {
      Intl.getCanonicalLocales(t.locale);
    } catch {
      bad(`${path}.locale`, `"${t.locale}" is not a valid BCP 47 language tag; use one such as "ar", "fr" or "en-US".`);
    }
    out.locale = t.locale;
  }
  return out;
}

/** Merge token layers, later layers winning; axes and features merge by tag. */
export function mergeTokens(layers: readonly TextStyleToken[]): TextStyleToken {
  const out: { -readonly [K in keyof TextStyleToken]: TextStyleToken[K] } = {};
  let axes: Record<string, number> | undefined;
  let features: Record<string, number | boolean> | undefined;
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer)) {
      if (value === undefined) continue;
      if (key === 'axes') axes = { ...axes, ...(value as Record<string, number>) };
      else if (key === 'features') features = { ...features, ...(value as Record<string, number | boolean>) };
      else if (key === 'letterSpacing') {
        out.letterSpacing = value as number;
        delete out.tracking;
      } else if (key === 'tracking') {
        out.tracking = value as number;
        delete out.letterSpacing;
      } else (out as Record<string, unknown>)[key] = value;
    }
  }
  if (axes !== undefined) out.axes = axes;
  if (features !== undefined) out.features = features;
  return out;
}

/**
 * Resolve merged token layers to the style a span is shaped with. `path`
 * names the node for errors. `scale` multiplies the size and the pixel
 * spacings (auto-fit uses it); an automatic `opsz` follows the scaled size.
 */
export function resolveStyle(layers: readonly TextStyleToken[], path: string, scale = 1): SpanStyle {
  const t = mergeTokens([BASE_STYLE, ...layers]);
  const size = (t.size ?? 48) * scale;
  const primary = typeof t.font === 'string' ? [t.font] : [...(t.font ?? ['Inter'])];
  const chain = [...primary, ...(t.fallback ?? fontLibrary.fallback)];
  const families: string[] = [];
  for (const name of chain) {
    const canonical = fontLibrary.require(name, `${path}.font`).name;
    if (!families.includes(canonical)) families.push(canonical);
  }
  const variations: Record<string, number> = { ...(t.axes ?? {}) };
  variations.wght = t.weight ?? 400;
  variations.opsz = t.opticalSize === undefined || t.opticalSize === 'auto' ? size : t.opticalSize;
  if (t.stretch !== undefined) variations.wdth = t.stretch;
  const features: Record<string, number> = {};
  for (const [tag, value] of Object.entries(t.features ?? {}))
    features[tag] = value === true ? 1 : value === false ? 0 : value;
  return {
    families,
    size,
    italic: t.italic ?? false,
    variations,
    features,
    letterSpacing: (t.letterSpacing ?? (t.tracking ?? 0) * (t.size ?? 48)) * scale,
    wordSpacing: (t.wordSpacing ?? 0) * scale,
    lineHeight: t.lineHeight ?? null,
    locale: t.locale ?? null,
  };
}
