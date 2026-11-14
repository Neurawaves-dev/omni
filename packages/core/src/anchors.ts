import { didYouMean, OmniError } from './errors.ts';
import type { Anchor, AnchorRef, Composition, NodeId, TimeRef } from './ir/types.ts';
import { deepFreeze } from './json.ts';

/** An anchor with its times known. Times are in the local timeline of `scope` (null: composition time). */
export type ResolvedAnchor = {
  id: string;
  kind: Anchor['kind'];
  ref: string;
  start: number;
  end: number;
  scope: NodeId | null;
};

/** Every declared anchor, and the times of those that are resolved. */
export type AnchorTable = {
  /** The resolved anchor, or undefined when it is declared but has no time yet, or not declared. */
  get(id: string): ResolvedAnchor | undefined;
  /** The declaration, resolved or not. */
  declaration(id: string): Anchor | undefined;
  ids(): string[];
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Build the anchor table of a composition from the times stored in `composition.anchors`. */
export function anchorTable(ir: Pick<Composition, 'anchors'>): AnchorTable {
  const declared = new Map<string, Anchor>();
  const resolved = new Map<string, ResolvedAnchor>();
  for (const [id, anchor] of Object.entries(ir.anchors)) {
    declared.set(id, anchor);
    if (isFiniteNumber(anchor.time)) {
      const end = isFiniteNumber(anchor.end) ? Math.max(anchor.end, anchor.time) : anchor.time;
      resolved.set(id, {
        id,
        kind: anchor.kind,
        ref: anchor.ref,
        start: anchor.time,
        end,
        scope: anchor.scope ?? null,
      });
    }
  }
  return {
    get: (id) => resolved.get(id),
    declaration: (id) => declared.get(id),
    ids: () => [...declared.keys()].sort(),
  };
}

function unresolvedHint(anchor: Anchor): string {
  const what = `${anchor.kind} ${JSON.stringify(anchor.ref)}`;
  const source =
    anchor.kind === 'word'
      ? 'speech alignment (a "word" resolver from @omni/speech)'
      : anchor.kind === 'beat'
        ? 'beat detection (a "beat" resolver from @omni/audio)'
        : `a "${anchor.kind}" resolver`;
  return `Anchor "${anchor.id}" (${what}) has no time yet. Run resolveAnchors(ir, resolvers) with ${source}, set its time, or use a number instead.`;
}

/** Look up an anchor for a reference, throwing OMNI_CORE_UNKNOWN_ANCHOR or OMNI_CORE_UNRESOLVED_ANCHOR. */
export function requireAnchor(table: AnchorTable, id: string, path?: string): ResolvedAnchor {
  const resolved = table.get(id);
  if (resolved !== undefined) return resolved;
  const declaration = table.declaration(id);
  const where = path === undefined ? {} : { path };
  if (declaration === undefined) {
    throw new OmniError('OMNI_CORE_UNKNOWN_ANCHOR', `No anchor "${id}" is declared.${didYouMean(id, table.ids())}`, {
      ...where,
      details: { anchor: id },
    });
  }
  throw new OmniError('OMNI_CORE_UNRESOLVED_ANCHOR', `Anchor "${id}" has no time.`, {
    ...where,
    hint: unresolvedHint(declaration),
    details: { anchor: id, kind: declaration.kind, ref: declaration.ref },
  });
}

/**
 * Maps a time measured in a scope's timeline (null: composition time) into the
 * timeline where a reference is used. Throws OMNI_CORE_ANCHOR_SCOPE when the
 * scope is not on the path to the use site.
 */
export type TimelineMap = (scope: NodeId | null, time: number) => number;

/** The time of an anchor reference in its anchor's own timeline: edge time plus offset. */
export function anchorRefTime(
  table: AnchorTable,
  ref: AnchorRef,
  path?: string,
): { time: number; scope: NodeId | null } {
  const anchor = requireAnchor(table, ref.anchor, path);
  const offset = ref.offset ?? 0;
  if (!isFiniteNumber(offset)) {
    throw new OmniError(
      'OMNI_CORE_BAD_TIME',
      `An anchor offset must be a finite number, got ${JSON.stringify(offset)}.`,
      {
        ...(path === undefined ? {} : { path }),
      },
    );
  }
  return { time: (ref.edge === 'end' ? anchor.end : anchor.start) + offset, scope: anchor.scope };
}

/** Resolve a time reference to seconds in the use site's timeline. */
export function resolveTimeRef(ref: TimeRef, table: AnchorTable, map: TimelineMap, path?: string): number {
  if (typeof ref === 'number') {
    if (!Number.isFinite(ref)) {
      throw new OmniError('OMNI_CORE_BAD_TIME', `A time must be a finite number, got ${ref}.`, {
        ...(path === undefined ? {} : { path }),
      });
    }
    return ref;
  }
  if (ref === null || typeof ref !== 'object' || typeof ref.anchor !== 'string') {
    throw new OmniError('OMNI_CORE_BAD_TIME', `A time must be seconds or { anchor }, got ${JSON.stringify(ref)}.`, {
      ...(path === undefined ? {} : { path }),
    });
  }
  const { time, scope } = anchorRefTime(table, ref, path);
  return map(scope, time);
}

/** The ids of anchors a time reference uses (zero or one). */
export function anchorIdsOf(ref: TimeRef): string[] {
  return typeof ref === 'object' && ref !== null && typeof ref.anchor === 'string' ? [ref.anchor] : [];
}

/**
 * The id that code on node `fromNode` means by `id`. A nested composition's
 * node and anchor ids are prefixed with the nest id ("intro/title"), so an
 * expression inside it can keep using the inner names: the innermost prefixed
 * id that exists wins, then the bare id.
 */
export function scopedId(exists: (id: string) => boolean, fromNode: string, id: string): string {
  const parts = fromNode.split('/');
  for (let i = parts.length - 1; i >= 1; i--) {
    const candidate = `${parts.slice(0, i).join('/')}/${id}`;
    if (exists(candidate)) return candidate;
  }
  return id;
}

/** Resolves an anchor that has no time, for example by aligning speech or detecting beats. */
export type AnchorResolver = (
  anchor: Anchor,
  ir: Composition,
) => { time: number; end?: number } | undefined | Promise<{ time: number; end?: number } | undefined>;

export type AnchorResolvers = Partial<Record<Anchor['kind'], AnchorResolver>>;

/**
 * Fill in anchor times with resolvers, one per anchor kind. Anchors that
 * already have a time are kept. Returns a new frozen composition; anchors no
 * resolver could place stay unresolved, and using them throws
 * OMNI_CORE_UNRESOLVED_ANCHOR.
 */
export async function resolveAnchors(ir: Composition, resolvers: AnchorResolvers): Promise<Composition> {
  const anchors: Record<string, Anchor> = {};
  for (const id of Object.keys(ir.anchors).sort()) {
    const anchor = ir.anchors[id] as Anchor;
    const resolver = resolvers[anchor.kind];
    if (isFiniteNumber(anchor.time) || resolver === undefined) {
      anchors[id] = anchor;
      continue;
    }
    const result = await resolver(anchor, ir);
    if (result === undefined) {
      anchors[id] = anchor;
      continue;
    }
    if (!isFiniteNumber(result.time) || (result.end !== undefined && !isFiniteNumber(result.end))) {
      throw new OmniError('OMNI_CORE_BAD_TIME', `The ${anchor.kind} resolver gave anchor "${id}" a non-finite time.`, {
        path: `anchors.${id}`,
      });
    }
    anchors[id] = { ...anchor, time: result.time, ...(result.end === undefined ? {} : { end: result.end }) };
  }
  return deepFreeze({ ...ir, anchors });
}
