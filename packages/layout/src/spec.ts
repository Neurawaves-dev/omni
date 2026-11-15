/**
 * The `layout` field of a node (Node.layout in the IR): relations, flags,
 * box sizes and flex item settings, as plain JSON. parseSpec checks it and
 * brings it to one resolved form; mistakes throw OMNI_LAYOUT_BAD_SPEC with a
 * path and a "did you mean" hint.
 */
import { didYouMean, type JsonObject, type Rect } from '@omni/core';
import { layoutError } from './errors.ts';

export type Strength = 'required' | 'strong' | 'medium' | 'weak';
export const STRENGTHS: readonly Strength[] = ['required', 'strong', 'medium', 'weak'];

/** Relations in the order they are added to the solver. */
export const RELATION_KINDS = [
  'below',
  'above',
  'leftOf',
  'rightOf',
  'alignX',
  'alignY',
  'centerIn',
  'inside',
] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

export type EdgeX = 'left' | 'center' | 'right' | 'stretch';
export type EdgeY = 'top' | 'center' | 'bottom' | 'stretch';
export type Edge = EdgeX | EdgeY;

/** A node id, or "frame" (the canvas), "safe" (the safe zone) or "parent" (the parent's layout box). */
export type Target = string;
export const SPECIAL_TARGETS = ['frame', 'safe', 'parent'] as const;

/** A relation: a target, or the target with its own margin, strength and (for alignX, alignY) edge. */
export type RelationInput = Target | { to: Target; margin?: number; strength?: Strength; edge?: Edge };

export type ItemAlign = 'start' | 'center' | 'end' | 'stretch';

/** What `layout` accepts. Every key is optional. */
export type LayoutInput = {
  /** This node's top sits `margin` below the target's bottom. */
  below?: RelationInput;
  above?: RelationInput;
  leftOf?: RelationInput;
  rightOf?: RelationInput;
  /** Align a vertical edge (default the centers), or both edges with "stretch". */
  alignX?: RelationInput;
  /** Align a horizontal edge (default the centers), or both edges with "stretch". */
  alignY?: RelationInput;
  centerIn?: RelationInput;
  /** Stay inside the target, `margin` in from each edge. */
  inside?: RelationInput;
  /** width / height. */
  aspect?: number | { ratio: number; strength?: Strength };
  /** Default margin of this node's relations, and its flex margin inside a container. Default 0. */
  margin?: number;
  /** Default strength of this node's relations. Default "required". */
  strength?: Strength;
  /** Keep the node inside the format's safe zone. */
  safe?: boolean;
  /** Take part in the collision pass; a number is the gap to keep from other `avoid` nodes. */
  avoid?: boolean | number;
  /** Box size for nodes without size props (group, path). */
  width?: number;
  height?: number;
  /** Flex item settings, inside row, column and grid. */
  grow?: number;
  shrink?: number;
  basis?: number;
  alignSelf?: ItemAlign;
  /** Root only: a safe-zone preset name or a rectangle in canvas pixels. */
  safeZone?: string | Rect;
};

export type Relation = {
  kind: RelationKind;
  to: Target;
  margin: number;
  strength: Strength;
  edge: Edge;
  /** Where the relation came from, for reports: `nodes.<id>.layout.<kind>`. */
  path: string;
};

export type ParsedSpec = {
  relations: Relation[];
  aspect: { ratio: number; strength: Strength; path: string } | null;
  margin: number;
  safe: boolean;
  /** Gap kept by the collision pass, or null when the node does not take part. */
  avoid: number | null;
  width: number | null;
  height: number | null;
  grow: number | null;
  shrink: number | null;
  basis: number | null;
  alignSelf: ItemAlign | null;
  safeZone: string | Rect | null;
  /** True when any key is set besides safeZone. */
  active: boolean;
};

const KEYS = [
  ...RELATION_KINDS,
  'aspect',
  'margin',
  'strength',
  'safe',
  'avoid',
  'width',
  'height',
  'grow',
  'shrink',
  'basis',
  'alignSelf',
  'safeZone',
];
const EDGES_X: readonly EdgeX[] = ['left', 'center', 'right', 'stretch'];
const EDGES_Y: readonly EdgeY[] = ['top', 'center', 'bottom', 'stretch'];
const ITEM_ALIGN: readonly ItemAlign[] = ['start', 'center', 'end', 'stretch'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function bad(path: string, message: string): never {
  throw layoutError('OMNI_LAYOUT_BAD_SPEC', message, { path });
}

function finite(value: unknown, path: string, min = Number.NEGATIVE_INFINITY): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    bad(
      path,
      `Expected a finite number${min > Number.NEGATIVE_INFINITY ? ` >= ${min}` : ''}, got ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

function strengthOf(value: unknown, path: string): Strength {
  if (typeof value === 'string' && (STRENGTHS as readonly string[]).includes(value)) return value as Strength;
  bad(
    path,
    `Unknown strength ${JSON.stringify(value)}.${didYouMean(String(value), STRENGTHS)} Use required, strong, medium or weak.`,
  );
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], path: string, what: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
  bad(
    path,
    `Unknown ${what} ${JSON.stringify(value)}.${didYouMean(String(value), allowed)} Use ${allowed.join(', ')}.`,
  );
}

function relation(
  kind: RelationKind,
  value: unknown,
  base: { margin: number; strength: Strength },
  path: string,
): Relation {
  const edges: readonly Edge[] = kind === 'alignX' ? EDGES_X : kind === 'alignY' ? EDGES_Y : ['center'];
  if (typeof value === 'string') {
    if (value === '') bad(path, 'A relation needs a target id.');
    return { kind, to: value, margin: base.margin, strength: base.strength, edge: 'center', path };
  }
  if (!isObject(value))
    bad(path, `Expected a target id or { to, margin?, strength?, edge? }, got ${JSON.stringify(value)}.`);
  for (const key of Object.keys(value)) {
    if (!['to', 'margin', 'strength', 'edge'].includes(key)) {
      bad(`${path}.${key}`, `Unknown relation key "${key}".${didYouMean(key, ['to', 'margin', 'strength', 'edge'])}`);
    }
  }
  if (typeof value.to !== 'string' || value.to === '') bad(`${path}.to`, 'A relation needs `to`: a target id.');
  if (value.edge !== undefined && edges.length === 1)
    bad(`${path}.edge`, `"${kind}" has no edge; only alignX and alignY do.`);
  return {
    kind,
    to: value.to,
    margin: value.margin === undefined ? base.margin : finite(value.margin, `${path}.margin`),
    strength: value.strength === undefined ? base.strength : strengthOf(value.strength, `${path}.strength`),
    edge: value.edge === undefined ? 'center' : oneOf(value.edge, edges, `${path}.edge`, 'edge'),
    path,
  };
}

function safeZoneOf(value: unknown, path: string): string | Rect {
  if (typeof value === 'string') return value;
  if (!isObject(value)) bad(path, 'Expected a preset name or { x, y, width, height }.');
  return {
    x: finite(value.x, `${path}.x`),
    y: finite(value.y, `${path}.y`),
    width: finite(value.width, `${path}.width`, 0),
    height: finite(value.height, `${path}.height`, 0),
  };
}

const EMPTY: ParsedSpec = Object.freeze({
  relations: [],
  aspect: null,
  margin: 0,
  safe: false,
  avoid: null,
  width: null,
  height: null,
  grow: null,
  shrink: null,
  basis: null,
  alignSelf: null,
  safeZone: null,
  active: false,
}) as ParsedSpec;

/** Check a node's `layout` and resolve defaults. `path` is `nodes.<id>.layout`. */
export function parseSpec(spec: JsonObject | undefined, path: string): ParsedSpec {
  if (spec === undefined) return EMPTY;
  if (!isObject(spec)) bad(path, 'layout must be an object.');
  for (const key of Object.keys(spec)) {
    if (!KEYS.includes(key)) bad(`${path}.${key}`, `Unknown layout key "${key}".${didYouMean(key, KEYS)}`);
  }
  const margin = spec.margin === undefined ? 0 : finite(spec.margin, `${path}.margin`);
  const strength = spec.strength === undefined ? 'required' : strengthOf(spec.strength, `${path}.strength`);
  const relations: Relation[] = [];
  for (const kind of RELATION_KINDS) {
    const value = spec[kind];
    // The node's margin is a gap: it applies to below, above, leftOf, rightOf and inside. Alignments take
    // an offset only from their own margin.
    const gap = kind === 'alignX' || kind === 'alignY' || kind === 'centerIn' ? 0 : margin;
    if (value !== undefined) relations.push(relation(kind, value, { margin: gap, strength }, `${path}.${kind}`));
  }
  let aspect: ParsedSpec['aspect'] = null;
  if (spec.aspect !== undefined) {
    const at = `${path}.aspect`;
    if (isObject(spec.aspect)) {
      aspect = {
        ratio: finite(spec.aspect.ratio, `${at}.ratio`, Number.MIN_VALUE),
        strength: spec.aspect.strength === undefined ? strength : strengthOf(spec.aspect.strength, `${at}.strength`),
        path: at,
      };
    } else {
      aspect = { ratio: finite(spec.aspect, at, Number.MIN_VALUE), strength, path: at };
    }
  }
  if (spec.safe !== undefined && typeof spec.safe !== 'boolean') bad(`${path}.safe`, 'safe must be true or false.');
  let avoid: number | null = null;
  if (spec.avoid === true) avoid = 0;
  else if (typeof spec.avoid === 'number') avoid = finite(spec.avoid, `${path}.avoid`, 0);
  else if (spec.avoid !== undefined && spec.avoid !== false)
    bad(`${path}.avoid`, 'avoid must be true, false or a gap in pixels.');
  const num = (key: string, min?: number): number | null =>
    spec[key] === undefined ? null : finite(spec[key], `${path}.${key}`, min);
  const parsed: ParsedSpec = {
    relations,
    aspect,
    margin,
    safe: spec.safe === true,
    avoid,
    width: num('width', 0),
    height: num('height', 0),
    grow: num('grow', 0),
    shrink: num('shrink', 0),
    basis: num('basis', 0),
    alignSelf:
      spec.alignSelf === undefined ? null : oneOf(spec.alignSelf, ITEM_ALIGN, `${path}.alignSelf`, 'alignSelf'),
    safeZone: spec.safeZone === undefined ? null : safeZoneOf(spec.safeZone, `${path}.safeZone`),
    active: false,
  };
  parsed.active = Object.keys(spec).some((key) => key !== 'safeZone');
  return parsed;
}

/** True when the spec sets any flex item key. */
export function hasFlowKeys(spec: ParsedSpec): boolean {
  return spec.grow !== null || spec.shrink !== null || spec.basis !== null || spec.alignSelf !== null;
}
