/**
 * Everything layout reads at one frame, as plain data: authored positions,
 * the props sizers and containers read, and which avoid nodes are shown.
 * The solver is a pure function of a snapshot, so a snapshot's BLAKE3 hash
 * keys the layout cache.
 */
import { COMMON_PROPS, hashJson, type LayoutReader, type PlanNode } from '@omni/core';
import type { LayoutModel, LNode } from './model.ts';
import type { SizerInput } from './sizers.ts';

/** Container props the flow reads. */
export const FLOW_PROPS = [
  'gap',
  'padding',
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'direction',
  'align',
  'justify',
  'wrap',
  'columns',
] as const;

export type NodeSnap = {
  /** Authored x and y (raw positions, or the defaults layout replaces). */
  x: number;
  y: number;
  /** What the sizer reads; null for containers. */
  size: SizerInput | null;
  /** Container props; null for other nodes. */
  flow: Readonly<Record<string, unknown>> | null;
  /** Inside its windows and visible (read for avoid nodes only; true otherwise). */
  shown: boolean;
};

export type Snapshot = {
  t: number;
  frame: number;
  nodes: NodeSnap[];
  /** Authored x and y of every chain node, by plan node. */
  chain: Map<PlanNode, [number, number]>;
  key: string;
};

function sizerProps(l: LNode, reader: LayoutReader): Record<string, unknown> {
  const reads = l.sizer?.reads ?? [];
  const names = reads === 'all' ? Object.keys(l.plan.type.props).filter((name) => !(name in COMMON_PROPS)) : reads;
  const props: Record<string, unknown> = {};
  for (const name of names) props[name] = reader.authored(l.plan, name);
  return props;
}

/** Read one frame's layout inputs. */
export function readSnapshot(model: LayoutModel, reader: LayoutReader): Snapshot {
  const assets = model.plan.ir.assets;
  const asset = (id: string) => assets[id];
  const keyParts: unknown[] = [];
  const nodes = model.nodes.map((l): NodeSnap => {
    const x = reader.authored(l.plan, 'x') as number;
    const y = reader.authored(l.plan, 'y') as number;
    let size: SizerInput | null = null;
    let flow: Record<string, unknown> | null = null;
    if (l.container === null) {
      size = {
        id: l.id,
        type: l.plan.type.type,
        props: sizerProps(l, reader),
        own: new Set(l.plan.props.keys()),
        box: { width: l.spec.width, height: l.spec.height },
        asset,
      };
    } else {
      flow = {};
      for (const name of FLOW_PROPS) if (name in l.plan.type.props) flow[name] = reader.authored(l.plan, name);
    }
    const shown = l.spec.avoid === null ? true : reader.shown(l.plan);
    keyParts.push([x, y, size?.props ?? flow, shown]);
    return { x, y, size, flow, shown };
  });
  const chain = new Map<PlanNode, [number, number]>();
  for (const p of model.chain) {
    const xy: [number, number] = [reader.authored(p, 'x') as number, reader.authored(p, 'y') as number];
    chain.set(p, xy);
    keyParts.push(xy);
  }
  return { t: reader.t, frame: reader.frame, nodes, chain, key: hashJson(keyParts) };
}
