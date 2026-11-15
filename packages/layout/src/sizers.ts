/**
 * Natural sizes of node types: how big a node wants to be at a width
 * constraint, where its local origin sits in its box, which dimensions it
 * fixed itself, and which size props layout writes back. Built-ins cover
 * rect, ellipse, image, text, group and path; packs add theirs with
 * registerSizer(). Sizers are pure functions of the props they read.
 */
import type { AssetRef } from '@omni/core';
import { textData } from '@omni/text';

export type MeasureMode = 'exact' | 'atMost' | 'none';

/** What a sizer sees of one node at one frame. */
export type SizerInput = {
  readonly id: string;
  readonly type: string;
  /** Authored values of the props in `reads` (every prop of the type when reads is "all"). */
  readonly props: Readonly<Record<string, unknown>>;
  /** Props the node sets itself. */
  readonly own: ReadonlySet<string>;
  /** layout.width and layout.height. */
  readonly box: { readonly width: number | null; readonly height: number | null };
  readonly asset: (id: string) => AssetRef | undefined;
};

export type Size = { width: number; height: number };

export type Sizer = {
  /** Props layout writes on this type, when the node leaves them out. */
  readonly sizeProps: readonly string[];
  /** Props whose authored values the sizer reads; "all" for every prop of the type. */
  readonly reads: readonly string[] | 'all';
  /** Natural size: at exactly `width`, at most `width`, or unconstrained. */
  measure(input: SizerInput, width: number, mode: MeasureMode): Size;
  /** Where the local origin sits in the box, as fractions of its width and height. */
  anchor(input: SizerInput): [number, number];
  /** Dimensions the node fixed itself; layout keeps them. */
  fixed(input: SizerInput): { width: boolean; height: boolean };
  /** Size props for a laid-out box. Leave a prop out to keep the node's own value. */
  output(input: SizerInput, box: Size): Record<string, number>;
};

const own = (input: SizerInput, name: string): boolean => input.own.has(name) && input.props[name] !== null;
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** rect, ellipse, and any type with numeric width and height props. */
export const BOX_PROPS_SIZER: Sizer = {
  sizeProps: ['width', 'height'],
  reads: ['width', 'height'],
  measure: (input) => ({ width: num(input.props.width), height: num(input.props.height) }),
  anchor: () => [0.5, 0.5],
  fixed: (input) => ({ width: own(input, 'width'), height: own(input, 'height') }),
  output: (_input, box) => ({ width: box.width, height: box.height }),
};

const IMAGE_SIZER: Sizer = {
  sizeProps: ['width', 'height'],
  reads: ['width', 'height', 'asset'],
  measure(input) {
    const asset = input.asset(input.props.asset as string);
    return {
      width: num(input.props.width, num(asset?.width)),
      height: num(input.props.height, num(asset?.height)),
    };
  },
  anchor: () => [0.5, 0.5],
  fixed: (input) => ({ width: own(input, 'width'), height: own(input, 'height') }),
  output: (_input, box) => ({ width: box.width, height: box.height }),
};

/** Nodes without size props (group, path, ...): the box is layout.width x layout.height, 0 when left out. */
function layoutBoxSizer(anchor: [number, number]): Sizer {
  return {
    sizeProps: [],
    reads: [],
    measure: (input) => ({ width: input.box.width ?? 0, height: input.box.height ?? 0 }),
    anchor: () => anchor,
    fixed: () => ({ width: false, height: false }),
    output: () => ({}),
  };
}

export const GROUP_SIZER: Sizer = layoutBoxSizer([0.5, 0.5]);
const PATH_SIZER: Sizer = layoutBoxSizer([0, 0]);

/** The text box (node-local) at a wrap width, or with the node's own width when it set one. */
function textBox(input: SizerInput, width: number | null): { x: number; y: number; width: number; height: number } {
  const props = { ...input.props, kinetic: null, progress: 1, ...(width === null ? {} : { width }) };
  const data = textData(props, input.id);
  return data === null ? { x: 0, y: 0, width: 0, height: 0 } : data.box;
}

const onPath = (input: SizerInput): boolean => ((input.props.path as string | undefined) ?? '').trim() !== '';

const TEXT_SIZER: Sizer = {
  sizeProps: ['width', 'height'],
  reads: 'all',
  measure(input, width, mode) {
    if (own(input, 'width') || onPath(input) || mode === 'none') return textBox(input, null);
    const natural = textBox(input, null);
    if (mode === 'atMost' && natural.width <= width) return natural;
    return textBox(input, Math.max(0, width));
  },
  anchor(input) {
    if (!onPath(input)) return [num(input.props.anchorX, 0.5), num(input.props.anchorY, 0.5)];
    const box = textBox(input, null);
    return [box.width > 0 ? -box.x / box.width : 0, box.height > 0 ? -box.y / box.height : 0];
  },
  fixed(input) {
    const fit = input.props.fit !== undefined && input.props.fit !== 'none';
    const path = onPath(input);
    return { width: own(input, 'width') || fit || path, height: own(input, 'height') || fit || path };
  },
  output(input, box) {
    const out: Record<string, number> = {};
    if (onPath(input)) return out;
    const natural = textBox(input, null);
    let height = natural.height;
    if (!own(input, 'width') && Math.abs(box.width - natural.width) > 1 / 64) {
      out.width = box.width;
      height = textBox(input, box.width).height;
    }
    if (!own(input, 'height') && Math.abs(box.height - height) > 1 / 64) out.height = box.height;
    return out;
  },
};

const SIZERS = new Map<string, Sizer>([
  ['rect', BOX_PROPS_SIZER],
  ['ellipse', BOX_PROPS_SIZER],
  ['image', IMAGE_SIZER],
  ['text', TEXT_SIZER],
  ['group', GROUP_SIZER],
  ['path', PATH_SIZER],
]);

/** Teach layout the natural size of a node type (packs call this for their types). */
export function registerSizer(type: string, sizer: Sizer): void {
  SIZERS.set(type, sizer);
}

/** The sizer of a type: registered, else rect-like when it has width and height props, else a layout box. */
export function sizerFor(type: string, props: Readonly<Record<string, { type: { kind: string } }>>): Sizer {
  const found = SIZERS.get(type);
  if (found !== undefined) return found;
  const numeric = (name: string) => props[name]?.type.kind === 'number';
  return numeric('width') && numeric('height') ? BOX_PROPS_SIZER : GROUP_SIZER;
}
