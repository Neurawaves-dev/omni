/**
 * The `text` node type: its props, the emit that turns resolved props into
 * one custom op (see layout.ts), the TS builder, and measureText for layout
 * and checks.
 */
import {
  type Animatable,
  type CommonProps,
  type EmitContext,
  enumOf,
  type Json,
  type LeafOp,
  NON_NEGATIVE,
  type NodeInput,
  type NodeSpec,
  type NodeTypeDef,
  NUMBER,
  node,
  normalizeValue,
  PAINT,
  type PaintInput,
  type PropDef,
  type Rect,
  STRING,
  themedProps,
  UNIT,
} from '@omni/core';
import { resolveContent, type SpanInput } from './content.ts';
import type { FitMode } from './fit.ts';
import { type KineticInput, parseKinetic } from './kinetic.ts';
import { textData } from './layout.ts';
import type { TextOpData } from './op-data.ts';
import type { TextAlignName } from './paragraph.ts';
import type { PathAlign } from './path-text.ts';
import { resolveStyle, type TextStyleToken } from './style.ts';

const JSON_PROP = { kind: 'json' } as const;
const nullable = (type: PropDef['type'], doc: string): PropDef => ({ type, default: null, nullable: true, doc });

/** The text node's own props (common transform props are added by core). */
export const TEXT_PROPS: Record<string, PropDef> = {
  text: { type: STRING, default: '', doc: 'The text. Newlines break lines. Ignored when `spans` is set.' },
  spans: { type: JSON_PROP, default: null, doc: 'Rich text: [{ text, ...style fields, style?, fill? }], or null.' },
  style: { type: JSON_PROP, default: null, doc: 'A type token name (see TYPE_TOKENS) or a token object.' },
  typeTokens: {
    type: JSON_PROP,
    default: null,
    doc: 'Type tokens by name, tried before TYPE_TOKENS when `style` (or a span style) names one. A theme sets this to its own tokens.',
  },
  font: { type: JSON_PROP, default: null, doc: 'A family, or families tried in order before the fallback chain.' },
  fallback: {
    type: JSON_PROP,
    default: null,
    doc: 'Families tried after `font`; null for the default chain, [] for none.',
  },
  size: nullable(NON_NEGATIVE, 'Font size in pixels (null: from the token, else 48).'),
  weight: nullable({ kind: 'number', min: 1, max: 1000 }, 'Weight 1 to 1000, through the wght axis. Animatable.'),
  italic: { type: JSON_PROP, default: null, doc: 'true, false, or null for the token.' },
  stretch: nullable({ kind: 'number', min: 1 }, 'The wdth axis in percent. Animatable.'),
  opticalSize: nullable(NON_NEGATIVE, 'The opsz axis; null follows the font size, as CSS does. Animatable.'),
  axes: { type: JSON_PROP, default: null, doc: 'Other variation axes by tag, for example { GRAD: 50 }.' },
  features: { type: JSON_PROP, default: null, doc: 'OpenType features by tag, for example { tnum: 1, liga: 0 }.' },
  lineHeight: nullable(NON_NEGATIVE, 'Line height as a multiple of the size (null: the font\u2019s own).'),
  letterSpacing: nullable(NUMBER, 'Letter spacing in pixels (tokens give tracking in em).'),
  wordSpacing: nullable(NUMBER, 'Extra space between words, in pixels.'),
  locale: { type: JSON_PROP, default: null, doc: 'BCP 47 language tag for shaping, line breaks and word units.' },
  fill: { type: PAINT, default: '#000000', doc: 'Text paint (color or gradient in local coordinates), or null.' },
  stroke: { type: PAINT, default: null, doc: 'Outline paint, drawn over the fill, or null.' },
  strokeWidth: { type: NON_NEGATIVE, default: 1 },
  strokeJoin: { type: enumOf('miter', 'round', 'bevel'), default: 'round' },
  width: nullable(NON_NEGATIVE, 'Wrap width in pixels; null for no wrapping.'),
  height: nullable(NON_NEGATIVE, 'Box height; with width, the box that fit and valign use.'),
  align: { type: enumOf('start', 'end', 'left', 'right', 'center', 'justify'), default: 'start' },
  valign: {
    type: enumOf('top', 'middle', 'bottom'),
    default: 'top',
    doc: 'Vertical place in the box when height is set.',
  },
  direction: { type: enumOf('auto', 'ltr', 'rtl'), default: 'auto', doc: 'Base direction; auto: first strong letter.' },
  maxLines: nullable({ kind: 'number', min: 1 }, 'Lines to keep; the rest is cut (with `ellipsis` if set).'),
  ellipsis: { type: JSON_PROP, default: null, doc: 'Text that ends a line cut by maxLines, for example "\u2026".' },
  anchorX: { type: NUMBER, default: 0.5, doc: 'Where the local origin sits in the box: 0 left, 0.5 center, 1 right.' },
  anchorY: { type: NUMBER, default: 0.5, doc: '0 top, 0.5 middle, 1 bottom.' },
  fit: { type: enumOf('none', 'shrink', 'fill'), default: 'none', doc: 'Auto-fit to width x height.' },
  minSize: { type: NON_NEGATIVE, default: 8, doc: 'Smallest size auto-fit may use.' },
  maxSize: nullable(NON_NEGATIVE, 'Largest size for fit "fill" (null: the box height).'),
  path: { type: STRING, default: '', doc: 'SVG path data to set the text on (local coordinates); "" for none.' },
  pathOffset: { type: NUMBER, default: 0, doc: 'Distance along the path in pixels. Animatable.' },
  pathAlign: { type: enumOf('start', 'center', 'end'), default: 'start' },
  kinetic: {
    type: JSON_PROP,
    default: null,
    doc: 'Kinetic units: { by, from, to, stagger, easing, order, origin, mode }.',
  },
  progress: { type: UNIT, default: 1, doc: 'Kinetic progress, 0 to 1. Animate it with tween, keyframes or spring.' },
};

function emitText(ctx: EmitContext): LeafOp | null {
  const data = textData(ctx.props, ctx.id);
  if (data === null) return null;
  return {
    op: 'custom',
    kind: 'text',
    id: ctx.id,
    matrix: ctx.matrix,
    opacity: ctx.opacity,
    blend: ctx.blend,
    data: data as unknown as Json,
  };
}

/** The `text` node type. @omni/text registers it in core's default registry on import. */
export const TEXT_NODE_TYPE: NodeTypeDef = {
  type: 'text',
  doc: 'Shaped text (CanvasKit Paragraph): spans, style tokens, kinetic units, auto-fit, text on a path.',
  props: TEXT_PROPS,
  // Under a theme: the ink color, the theme's own type tokens, and its body style unless the node picks one.
  themeDefaults: themedProps({
    fill: 'color.ink',
    typeTokens: 'type.styles',
    style: (t) => (t['type.styles'] === undefined ? undefined : 'body'),
  }),
  emit: emitText,
};

type Anim<T> = Animatable<T>;

export type TextInput = NodeInput &
  CommonProps & {
    text?: Anim<string>;
    spans?: Anim<SpanInput[] | null>;
    style?: Anim<string | TextStyleToken | null>;
    typeTokens?: Anim<Record<string, TextStyleToken> | null>;
    font?: Anim<string | readonly string[] | null>;
    fallback?: Anim<readonly string[] | null>;
    size?: Anim<number | null>;
    weight?: Anim<number | null>;
    italic?: Anim<boolean | null>;
    stretch?: Anim<number | null>;
    opticalSize?: Anim<number | null>;
    axes?: Anim<Record<string, number> | null>;
    features?: Anim<Record<string, number | boolean> | null>;
    lineHeight?: Anim<number | null>;
    letterSpacing?: Anim<number | null>;
    wordSpacing?: Anim<number | null>;
    locale?: Anim<string | null>;
    fill?: Anim<PaintInput | null>;
    stroke?: Anim<PaintInput | null>;
    strokeWidth?: Anim<number>;
    strokeJoin?: Anim<'miter' | 'round' | 'bevel'>;
    width?: Anim<number | null>;
    height?: Anim<number | null>;
    align?: Anim<TextAlignName>;
    valign?: Anim<'top' | 'middle' | 'bottom'>;
    direction?: Anim<'auto' | 'ltr' | 'rtl'>;
    maxLines?: Anim<number | null>;
    ellipsis?: Anim<string | null>;
    anchorX?: Anim<number>;
    anchorY?: Anim<number>;
    fit?: Anim<FitMode>;
    minSize?: Anim<number>;
    maxSize?: Anim<number | null>;
    path?: Anim<string>;
    pathOffset?: Anim<number>;
    pathAlign?: Anim<PathAlign>;
    kinetic?: Anim<KineticInput | null>;
    progress?: Anim<number>;
  };

const ANIMATION_KINDS = new Set(['keyframes', 'tween', 'spring', 'expr', 'driver', 'const']);

/** A constant (not an animation or expression), so the builder can check it early. */
function constant(value: unknown): boolean {
  if (typeof value === 'function') return false;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return true;
  return !ANIMATION_KINDS.has((value as { kind?: unknown }).kind as string);
}

/**
 * A text node. Constant styles, spans and kinetic specs are checked here, so
 * mistakes surface when the composition is built rather than at render time.
 */
export function text(input: TextInput = {}): NodeSpec {
  const where = `nodes.${input.id ?? 'text'}.props`;
  const props: Record<string, unknown> = {};
  for (const key of ['text', 'spans', 'style', 'font', 'fallback', 'italic', 'axes', 'features', 'locale'] as const) {
    const value = input[key];
    if (value !== undefined && constant(value)) props[key] = value;
  }
  const content = resolveContent(props, input.id ?? 'text');
  for (const span of content.spans) resolveStyle(span.layers, where);
  if (input.kinetic !== undefined && constant(input.kinetic)) parseKinetic(input.kinetic, `${where}.kinetic`);
  return node('text', input as NodeInput & Record<string, unknown>);
}

/** What measureText() reports, in the node's local coordinates (before its transform). */
export type TextMeasure = {
  /** The layout box that anchors and alignment apply to. */
  box: Rect;
  /** Bounds of the drawn pixels, or null when nothing draws. */
  ink: Rect | null;
  /** First span's font size after auto-fit. */
  size: number;
  lines: number;
  overflow: boolean;
  /** The full op data, as the FrameState would carry it. */
  data: TextOpData | null;
};

/**
 * Lay out text without a composition, for layout and checks: the same
 * shaping, fit and placement as evaluation, with constant props (animated
 * props use their first value). Needs the text engine (see textReady()).
 */
export function measureText(input: TextInput): TextMeasure {
  const id = input.id ?? 'text';
  const props: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(TEXT_PROPS)) {
    const raw = (input as Record<string, unknown>)[name];
    const value = raw === undefined ? def.default : firstValue(raw, def.default);
    props[name] = normalizeValue(def, value, `nodes.${id}.props.${name}`);
  }
  const data = textData(props, id);
  if (data === null) {
    return { box: { x: 0, y: 0, width: 0, height: 0 }, ink: null, size: 0, lines: 0, overflow: false, data };
  }
  return { box: data.box, ink: data.ink, size: data.size, lines: data.lines, overflow: data.overflow, data };
}

/** A constant's value, or an animation's first known value. */
function firstValue(raw: unknown, fallback: Json): unknown {
  if (constant(raw)) return raw;
  if (typeof raw === 'function') return fallback;
  const p = raw as Record<string, unknown>;
  if (p.kind === 'const') return p.value;
  if (p.kind === 'keyframes' && Array.isArray(p.frames)) {
    return (p.frames[0] as { value?: unknown } | undefined)?.value ?? fallback;
  }
  if (p.kind === 'tween' || p.kind === 'spring') return p.from;
  if (p.kind === 'driver') return p.default;
  return fallback;
}
