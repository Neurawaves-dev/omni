/**
 * The `captions` node type: burned-in captions drawn by @omni/text. The node
 * holds every caption's lines (word runs) once; two number props pick what
 * shows: `caption`, the caption on screen, and `word`, the last word that has
 * started. The `captions()` builder keyframes both on the narration's word
 * anchors, so the word-by-word highlight follows the spoken words. Each frame
 * emits a rounded box (optional) and one `text` op, styled per word: plain,
 * the current word highlighted, or karaoke (every spoken word highlighted).
 * Right-to-left captions lay out right to left.
 */
import {
  at,
  type CommonProps,
  type EmitContext,
  enumOf,
  type Json,
  type KeyframeInput,
  keyframes,
  type LeafOp,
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
} from '@omni/core';
import { TEXT_PROPS, type TextStyleToken, textData } from '@omni/text';
import { speechError } from '../errors.ts';
import type { NarrationData } from '../narrate/result.ts';
import { buildCaptions, type Caption, type CaptionOptions } from './build.ts';

const JSON_PROP = { kind: 'json' } as const;
const nullable = (type: PropDef['type'], doc: string): PropDef => ({ type, default: null, nullable: true, doc });

/** A run in the node's data: [word index, text, 1 when no space follows]. */
export type CaptionRunData = [number, string, 0 | 1];
/** One caption in the node's data. */
export type CaptionData = { dir: 'ltr' | 'rtl'; lines: CaptionRunData[][] };

export const CAPTION_MODES = ['plain', 'highlight', 'karaoke'] as const;
export type CaptionMode = (typeof CAPTION_MODES)[number];

/** The captions node's own props (common transform props are added by core). */
export const CAPTIONS_PROPS: Record<string, PropDef> = {
  captions: { type: JSON_PROP, default: [], doc: 'Caption data: [{ dir, lines: [[[word, text, join], ...], ...] }].' },
  caption: {
    type: NUMBER,
    default: -1,
    doc: 'Index of the caption on screen, -1 for none. The builder keyframes it on word anchors.',
  },
  word: {
    type: NUMBER,
    default: -1,
    doc: 'Index of the last word that has started, -1 before the first. Keyframed on word anchors.',
  },
  mode: {
    type: enumOf(...CAPTION_MODES),
    default: 'highlight',
    doc: 'plain, highlight (the current word) or karaoke.',
  },
  style: { type: JSON_PROP, default: 'caption', doc: 'A type token name or token object, as for text.' },
  typeTokens: {
    type: JSON_PROP,
    default: null,
    doc: 'Type tokens by name, tried before the built-in ones, as for text. A theme sets this to its own tokens.',
  },
  font: { type: JSON_PROP, default: null, doc: 'A family or families tried before the fallback chain.' },
  size: { type: NON_NEGATIVE, default: 54, doc: 'Font size in pixels.' },
  weight: nullable({ kind: 'number', min: 1, max: 1000 }, 'Weight 1 to 1000.'),
  lineHeight: nullable(NON_NEGATIVE, 'Line height as a multiple of the size.'),
  letterSpacing: nullable(NUMBER, 'Letter spacing in pixels.'),
  locale: { type: JSON_PROP, default: null, doc: 'BCP 47 tag for shaping.' },
  fill: { type: PAINT, default: '#ffffff', doc: 'Text paint.' },
  highlight: { type: PAINT, default: '#facc15', doc: 'Paint of the highlighted word or words.' },
  stroke: { type: PAINT, default: null, doc: 'Outline paint, or null.' },
  strokeWidth: { type: NON_NEGATIVE, default: 4 },
  background: { type: PAINT, default: [0.04, 0.05, 0.08, 0.72], doc: 'Box behind the text, or null.' },
  padding: { type: { kind: 'numbers' }, default: [28, 14], doc: 'Box padding [x, y] in pixels.' },
  radius: { type: NON_NEGATIVE, default: 18, doc: 'Box corner radius.' },
  align: { type: enumOf('start', 'end', 'left', 'right', 'center'), default: 'center' },
  direction: {
    type: enumOf('auto', 'ltr', 'rtl'),
    default: 'auto',
    doc: 'auto: each caption’s own direction (from its language or first letter).',
  },
  anchorX: { type: NUMBER, default: 0.5, doc: 'Where the local origin sits in the text box: 0 left, 1 right.' },
  anchorY: { type: NUMBER, default: 1, doc: '0 top, 1 bottom (the default, so two-line captions grow upward).' },
};

let textDefaults: Record<string, unknown> | undefined;

/** Every text prop at its default, normalized as emit receives props. */
function baseTextProps(): Record<string, unknown> {
  if (textDefaults === undefined) {
    textDefaults = {};
    for (const [name, def] of Object.entries(TEXT_PROPS)) {
      textDefaults[name] = normalizeValue(def, def.default, `text.${name}`);
    }
  }
  return textDefaults;
}

function bad(id: string, message: string, prop = 'captions'): never {
  throw speechError('OMNI_SPEECH_BAD_CAPTIONS', message, { path: `nodes.${id}.props.${prop}` });
}

function captionAt(p: Readonly<Record<string, unknown>>, id: string): CaptionData | null {
  const list = p.captions;
  if (!Array.isArray(list)) bad(id, 'captions must be a list of caption data.');
  const k = Math.round(p.caption as number);
  if (k < 0 || k >= list.length) return null;
  const entry = list[k] as CaptionData;
  const lines = entry?.lines;
  const ok =
    Array.isArray(lines) &&
    lines.length >= 1 &&
    lines.every(
      (line) =>
        Array.isArray(line) &&
        line.every(
          (run) =>
            Array.isArray(run) &&
            Number.isInteger(run[0]) &&
            typeof run[1] === 'string' &&
            (run[2] === 0 || run[2] === 1),
        ),
    );
  if (!ok) bad(id, `Caption ${k} is not { dir, lines: [[[word, text, join], ...], ...] }.`);
  return entry;
}

function emitCaptions(ctx: EmitContext): LeafOp[] | null {
  const p = ctx.props;
  const entry = captionAt(p, ctx.id);
  if (entry === null) return null;
  const active = Math.round(p.word as number);
  const mode = p.mode as CaptionMode;
  const fill = p.fill as Paint | null;
  const highlight = p.highlight as Paint | null;
  const spans: { text: string; fill: Paint | null }[] = [];
  entry.lines.forEach((line, li) => {
    line.forEach(([word, text, join], ri) => {
      const end = ri === line.length - 1 ? (li === entry.lines.length - 1 ? '' : '\n') : join === 1 ? '' : ' ';
      const lit = mode === 'highlight' ? word === active : mode === 'karaoke' ? word <= active : false;
      spans.push({ text: `${text}${end}`, fill: lit ? highlight : fill });
    });
  });
  const direction = p.direction === 'auto' ? (entry.dir === 'rtl' ? 'rtl' : 'ltr') : (p.direction as string);
  const props: Record<string, unknown> = {
    ...baseTextProps(),
    style: p.style,
    typeTokens: p.typeTokens,
    font: p.font,
    size: p.size,
    weight: p.weight,
    lineHeight: p.lineHeight,
    letterSpacing: p.letterSpacing,
    locale: p.locale,
    fill,
    stroke: p.stroke,
    strokeWidth: p.strokeWidth,
    spans,
    align: p.align,
    direction,
    anchorX: p.anchorX,
    anchorY: p.anchorY,
  };
  const data = textData(props, ctx.id);
  if (data === null) return null;
  const ops: LeafOp[] = [];
  const background = p.background as Paint | null;
  if (background !== null) {
    const padding = p.padding as number[];
    const px = padding[0] ?? 0;
    const py = padding[1] ?? px;
    const box: Rect = data.box;
    const rect = { x: box.x - px, y: box.y - py, width: box.width + 2 * px, height: box.height + 2 * py };
    const r = Math.min(p.radius as number, rect.width / 2, rect.height / 2);
    ops.push({
      op: 'rect',
      id: ctx.id,
      matrix: ctx.matrix,
      opacity: ctx.opacity,
      blend: ctx.blend,
      rect,
      radii: [r, r, r, r],
      fill: background,
      stroke: null,
    });
  }
  ops.push({
    op: 'custom',
    kind: 'text',
    id: ctx.id,
    matrix: ctx.matrix,
    opacity: ctx.opacity,
    blend: ctx.blend,
    data: data as unknown as Json,
  });
  return ops;
}

/** The `captions` node type. @omni/speech registers it in core's default registry on import. */
export const CAPTIONS_NODE_TYPE: NodeTypeDef = {
  type: 'captions',
  doc: 'Burned-in captions with a word-by-word highlight, drawn by @omni/text.',
  props: CAPTIONS_PROPS,
  // Under a theme: its caption style (colors, size, box, mode) and its type tokens.
  themeDefaults: (theme) => {
    const caption = theme.caption;
    const own = caption !== null && typeof caption === 'object' && !Array.isArray(caption) ? caption : {};
    return { ...own, ...(theme['type.styles'] === undefined ? {} : { typeTokens: theme['type.styles'] }) };
  },
  emit: emitCaptions,
};

/** Caption data for the node from built captions. */
export function captionData(captions: readonly Caption[]): CaptionData[] {
  return captions.map((c) => ({
    dir: c.direction,
    lines: c.lines.map((line) => line.runs.map((run): CaptionRunData => [run.word, run.text, run.join ? 1 : 0])),
  }));
}

export type CaptionsInput = NodeInput &
  CommonProps &
  Omit<CaptionOptions, 'lang'> & {
    /** The narration whose words the captions show (its anchors must be in the composition: narrationAnchors). */
    narration: NarrationData;
    /** The prefix given to narrationAnchors. Default "". */
    prefix?: string;
    /** Prebuilt captions (from buildCaptions on the narration's words). Default: built here. */
    captions?: readonly Caption[];
    mode?: CaptionMode;
    style?: string | TextStyleToken;
    font?: string | readonly string[];
    size?: number;
    weight?: number;
    lineHeight?: number;
    letterSpacing?: number;
    locale?: string;
    fill?: PaintInput | null;
    highlight?: PaintInput | null;
    stroke?: PaintInput | null;
    strokeWidth?: number;
    background?: PaintInput | null;
    padding?: readonly [number, number];
    radius?: number;
    align?: 'start' | 'end' | 'left' | 'right' | 'center';
    direction?: 'auto' | 'ltr' | 'rtl';
    anchorX?: number;
    anchorY?: number;
  };

const offset = (seconds: number) => (Math.abs(seconds) < 1e-9 ? {} : { offset: seconds });

/**
 * A captions node for a narration. Captions are built from its words (or
 * given), and the `caption` and `word` props are keyframed on the word
 * anchors `<prefix>word-<i>`, so put `narrationAnchors(narration, { start,
 * prefix })` in the composition.
 */
export function captions(input: CaptionsInput): NodeSpec {
  const {
    narration,
    prefix = '',
    captions: given,
    format,
    maxChars,
    maxLines,
    minDuration,
    maxDuration,
    linger,
    ...rest
  } = input;
  const built =
    given ??
    buildCaptions(narration.words, {
      lang: narration.lang,
      ...(format === undefined ? {} : { format }),
      ...(maxChars === undefined ? {} : { maxChars }),
      ...(maxLines === undefined ? {} : { maxLines }),
      ...(minDuration === undefined ? {} : { minDuration }),
      ...(maxDuration === undefined ? {} : { maxDuration }),
      ...(linger === undefined ? {} : { linger }),
      ...(rest.direction === undefined ? {} : { direction: rest.direction }),
    });
  const words = narration.words;
  const shown: KeyframeInput<number>[] = [[0, -1]];
  built.forEach((c, k) => {
    const first = c.words[0] as number;
    const last = c.words[c.words.length - 1] as number;
    const firstWord = words[first];
    const lastWord = words[last];
    if (firstWord === undefined || lastWord === undefined) {
      throw speechError('OMNI_SPEECH_BAD_CAPTIONS', `Caption ${k} shows a word the narration does not have.`);
    }
    shown.push([at(`${prefix}word-${first}`, offset(c.start - firstWord.start)), k, 'hold']);
    const next = built[k + 1];
    if (next === undefined || next.start > c.end) {
      shown.push([at(`${prefix}word-${last}`, { edge: 'end', ...offset(c.end - lastWord.end) }), -1, 'hold']);
    }
  });
  const spoken: KeyframeInput<number>[] = [
    [0, -1],
    ...words.map((_, i): KeyframeInput<number> => [at(`${prefix}word-${i}`), i, 'hold']),
  ];
  return node('captions', {
    ...rest,
    captions: captionData(built) as unknown as Json,
    caption: keyframes(shown),
    word: keyframes(spoken),
  } as NodeInput & Record<string, unknown>);
}
