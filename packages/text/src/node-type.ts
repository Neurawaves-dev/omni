/**
 * The `text` node type: props, the emit that shapes (through the cached
 * engine) and resolves units, fit and path placement into one custom op, and
 * the TS builder. Shaping at evaluation time puts the text's real bounds and
 * unit geometry in the FrameState, where checks and layout can read them.
 */
import {
  type Animatable,
  type CommonProps,
  type EmitContext,
  enumOf,
  type Json,
  type LeafOp,
  type Mat2D,
  NON_NEGATIVE,
  type NodeInput,
  type NodeSpec,
  type NodeTypeDef,
  NUMBER,
  node,
  normalizeValue,
  PAINT,
  type Paint,
  type PaintInput,
  type PropDef,
  type Rect,
  STRING,
  UNIT,
} from '@omni/core';
import { type ContentSpan, paragraphSpec, resolveContent, type SpanInput, type TextContent } from './content.ts';
import { currentEngine } from './engine.ts';
import { textError } from './errors.ts';
import { type FitMode, fitScale } from './fit.ts';
import { isRest, type KineticInput, parseKinetic, poseMatrix, REST, unitPoses } from './kinetic.ts';
import type { TextMaskEntry, TextOpData, TextStroke, TextUnitDraw } from './op-data.ts';
import type { TextAlignName } from './paragraph.ts';
import { type PathAlign, placeOnPath } from './path-text.ts';
import { isBlank } from './segment.ts';
import { resolveStyle, type TextStyleToken } from './style.ts';
import { type UnitGeometry, unitGeometry } from './units.ts';

const JSON_PROP = { kind: 'json' } as const;
const nullable = (type: PropDef['type'], doc: string): PropDef => ({ type, default: null, nullable: true, doc });

/** The text node's own props (common transform props are added by core). */
export const TEXT_PROPS: Record<string, PropDef> = {
  text: { type: STRING, default: '', doc: 'The text. Newlines break lines. Ignored when `spans` is set.' },
  spans: { type: JSON_PROP, default: null, doc: 'Rich text: [{ text, ...style fields, style?, fill? }], or null.' },
  style: { type: JSON_PROP, default: null, doc: 'A type token name (see TYPE_TOKENS) or a token object.' },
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

const VALIGN = { top: 0, middle: 0.5, bottom: 1 } as const;
const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];

function bad(path: string, message: string): never {
  throw textError('OMNI_TEXT_BAD_STYLE', message, { path });
}

const offsetRect = (r: Rect, dx: number, dy: number): Rect => ({
  x: r.x + dx,
  y: r.y + dy,
  width: r.width,
  height: r.height,
});

const grow = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  width: r.width + 2 * by,
  height: r.height + 2 * by,
});

function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (a === null) return b;
  if (b === null) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** The bounding box of a rect under a matrix. */
function transformRect(m: Readonly<Mat2D>, r: Rect): Rect {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x, r.y + r.height],
    [r.x + r.width, r.y + r.height],
  ] as const) {
    xs.push(m[0] * x + m[2] * y + m[4]);
    ys.push(m[1] * x + m[3] * y + m[5]);
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function strokeOf(p: Readonly<Record<string, unknown>>): TextStroke | null {
  const paint = p.stroke as Paint | null;
  const width = p.strokeWidth as number;
  if (paint === null || width <= 0) return null;
  return { paint, width, join: p.strokeJoin as TextStroke['join'] };
}

/** How far a stroke reaches past the glyph outlines (miters can spike). */
const strokeOutset = (s: TextStroke | null): number => (s === null ? 0 : (s.width / 2) * (s.join === 'miter' ? 4 : 1));

function ellipsisOf(value: unknown, path: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') bad(path, `Expected a string or null, got ${JSON.stringify(value)}.`);
  return value;
}

/** Content for text on a path: one line, so newlines become spaces. */
function oneLine(content: TextContent): TextContent {
  const spans: ContentSpan[] = content.spans.map((s) => ({
    ...s,
    text: s.text.replace(/\r\n|[\n\r\u2028\u2029]/g, ' '),
  }));
  return { text: spans.map((s) => s.text).join(''), spans };
}

/**
 * The resolved op data of a text node from its props (as emit receives
 * them): shaped, fitted, placed and posed. null when nothing would draw.
 */
export function textData(p: Readonly<Record<string, unknown>>, id: string): TextOpData | null {
  const at = `nodes.${id}.props`;
  const pathData = (p.path as string).trim();
  const onPath = pathData !== '';
  let content = resolveContent(p, id);
  if (onPath) content = oneLine(content);
  if (isBlank(content.text)) return null;
  const engine = currentEngine(`nodes.${id}`);
  const maxLines = p.maxLines === null ? null : Math.max(1, Math.floor(p.maxLines as number));
  const params = {
    align: p.align as TextAlignName,
    direction: p.direction as 'auto' | 'ltr' | 'rtl',
    width: onPath ? null : (p.width as number | null),
    maxLines: onPath ? null : maxLines,
    ellipsis: ellipsisOf(p.ellipsis, `${at}.ellipsis`),
  };

  let scale = 1;
  let overflow = false;
  const fit = p.fit as FitMode;
  if (fit !== 'none' && !onPath) {
    const width = p.width as number | null;
    const height = p.height as number | null;
    if (width === null || height === null) bad(`${at}.fit`, `fit "${fit}" needs both width and height.`);
    const first = content.spans[0] as ContentSpan;
    const result = fitScale(engine, (s) => paragraphSpec(content, params, s, at), {
      mode: fit,
      width,
      height,
      baseSize: resolveStyle(first.layers, at).size,
      minSize: Math.max(1, p.minSize as number),
      maxSize: (p.maxSize as number | null) ?? height,
    });
    scale = result.scale;
    overflow = result.overflow;
  }
  const spec = paragraphSpec(content, params, scale, at);
  const sp = engine.layout(spec);
  overflow ||= sp.exceeded;
  const stroke = strokeOf(p);
  const pad = strokeOutset(stroke) + 1;
  const fills = content.spans.map((s) => s.fill);
  const kinetic = parseKinetic(p.kinetic, `${at}.kinetic`);
  const progress = p.progress as number;
  const base = {
    v: 1 as const,
    spec,
    size: spec.spans[0]?.style.size ?? 0,
    fills,
    stroke,
    lines: sp.lines.length,
    overflow,
  };
  const op = (data: TextOpData): TextOpData => data;

  if (onPath) {
    const measure = engine.path(pathData);
    if (measure === null) {
      throw textError(
        'OMNI_TEXT_BAD_PATH',
        `Path ${JSON.stringify(pathData.slice(0, 60))} does not parse or has no length.`,
        {
          path: `${at}.path`,
        },
      );
    }
    let poseOf: (run: number, glyph: number) => typeof REST | null = () => null;
    if (kinetic !== null) {
      const by = kinetic.by === 'grapheme' && sp.joined ? 'word' : kinetic.by;
      const units = unitGeometry(sp, by, engine.ck);
      const poses = unitPoses(kinetic, units.length, progress);
      const owner = sp.runs.map((run) => new Int32Array(run.glyphs.length).fill(-1));
      for (const unit of units)
        for (const part of unit.parts) for (const g of part.indices) (owner[part.run] as Int32Array)[g] = unit.index;
      const opacityOnly = kinetic.mode === 'mask';
      poseOf = (run, glyph) => {
        const u = (owner[run] as Int32Array)[glyph] as number;
        const pose = u < 0 ? null : (poses[u]?.pose ?? null);
        if (pose === null || isRest(pose)) return null;
        return opacityOnly ? { ...REST, opacity: pose.opacity } : pose;
      };
    }
    const placed = placeOnPath(sp, measure, p.pathOffset as number, p.pathAlign as PathAlign, poseOf);
    if (placed.ink === null || placed.alpha.every((a) => a <= 0)) return null;
    const ink = grow(placed.ink, pad);
    return op({
      ...base,
      origin: [0, 0],
      box: placed.ink,
      ink,
      mode: 'path',
      path: { xf: placed.xf, a: placed.alpha },
    });
  }

  const boxW = (p.width as number | null) ?? sp.width;
  const boxH = (p.height as number | null) ?? sp.height;
  const bx = 0 - (p.anchorX as number) * boxW;
  const by = 0 - (p.anchorY as number) * boxH;
  const vy = p.height === null ? 0 : (boxH - sp.height) * VALIGN[p.valign as keyof typeof VALIGN];
  const [ox, oy] = [bx, by + vy];
  const box: Rect = { x: bx, y: by, width: boxW, height: boxH };
  const staticInk = sp.ink === null ? null : grow(offsetRect(sp.ink, ox, oy), pad);
  const staticData = (): TextOpData => ({ ...base, origin: [ox, oy], box, ink: staticInk, mode: 'static' });
  if (kinetic === null) return op(staticData());

  const units = unitGeometry(sp, kinetic.by, engine.ck);
  const poses = unitPoses(kinetic, units.length, progress);
  const masked = kinetic.mode === 'mask' || (kinetic.by === 'grapheme' && sp.joined);
  if (masked) {
    const alphas = poses.map((u) => u.pose.opacity);
    if (alphas.every((a) => a >= 1)) return op(staticData());
    const mask: TextMaskEntry[] = [];
    for (const [i, unit] of units.entries()) {
      const a = alphas[i] as number;
      if (a <= 0 || unit.maskRects.length === 0) continue;
      mask.push({ s: unit.start, e: unit.end, a, rects: unit.maskRects.map((r) => offsetRect(r, ox, oy)) });
    }
    if (mask.length === 0) return null;
    const clip = mask.every((m) => m.a >= 1);
    return op({ ...base, origin: [ox, oy], box, ink: staticInk, mode: clip ? 'clip' : 'mask', by: kinetic.by, mask });
  }

  if (poses.every((u) => isRest(u.pose))) return op(staticData());
  const draws: TextUnitDraw[] = [];
  let ink: Rect | null = null;
  for (const [i, unit] of units.entries()) {
    const pose = (poses[i] as { pose: typeof REST }).pose;
    if (pose.opacity <= 0 || unit.parts.length === 0 || unit.box === null) continue;
    const m = isRest(pose) ? IDENTITY : poseMatrix(pose, ...pivot(unit, kinetic.origin, ox, oy));
    draws.push({ i, m, o: pose.opacity });
    if (unit.ink !== null) ink = unionRect(ink, transformRect(m, offsetRect(unit.ink, ox, oy)));
  }
  if (draws.length === 0) return null;
  return op({
    ...base,
    origin: [ox, oy],
    box,
    ink: ink === null ? null : grow(ink, pad),
    mode: 'units',
    by: kinetic.by,
    units: draws,
  });
}

function pivot(unit: UnitGeometry, origin: 'center' | 'baseline', ox: number, oy: number): [number, number] {
  const b = unit.box as Rect;
  const x = ox + b.x + b.width / 2;
  return [x, oy + (origin === 'baseline' ? unit.baseline : b.y + b.height / 2)];
}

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
  emit: emitText,
};

type Anim<T> = Animatable<T>;

export type TextInput = NodeInput &
  CommonProps & {
    text?: Anim<string>;
    spans?: Anim<SpanInput[] | null>;
    style?: Anim<string | TextStyleToken | null>;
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
  if (data === null)
    return { box: { x: 0, y: 0, width: 0, height: 0 }, ink: null, size: 0, lines: 0, overflow: false, data };
  return { box: data.box, ink: data.ink, size: data.size, lines: data.lines, overflow: data.overflow, data };
}

/** A constant's value, or an animation's first known value. */
function firstValue(raw: unknown, fallback: Json): unknown {
  if (constant(raw)) return raw;
  if (typeof raw === 'function') return fallback;
  const p = raw as Record<string, unknown>;
  if (p.kind === 'const') return p.value;
  if (p.kind === 'keyframes' && Array.isArray(p.frames))
    return (p.frames[0] as { value?: unknown } | undefined)?.value ?? fallback;
  if (p.kind === 'tween' || p.kind === 'spring') return p.from;
  if (p.kind === 'driver') return p.default;
  return fallback;
}
