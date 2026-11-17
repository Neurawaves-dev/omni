/** The anchors of a scene as markers for the timeline: the named moments that have a time in the scene's own clock. */
import type { Composition } from '@omni/core';

export type Marker = { id: string; kind: 'word' | 'beat' | 'marker' | 'event'; label: string; time: number };

export function markersOf(ir: Pick<Composition, 'anchors'>): Marker[] {
  return Object.values(ir.anchors)
    .filter((a) => a.time !== undefined && a.scope === undefined)
    .map((a) => ({ id: a.id, kind: a.kind, label: a.ref, time: a.time as number }))
    .sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
}
