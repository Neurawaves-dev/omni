/**
 * The static layout model of a composition, built once by prepare: which
 * nodes take part, how each is placed (by relations, by its container, or
 * read as a fixed target), which props layout owns, and the safe zone.
 * Spec mistakes throw here, before any frame.
 */
import { didYouMean, type JsonObject, type Plan, type PlanNode, type Rect } from '@omni/core';
import { type ContainerType, isContainerType } from './containers.ts';
import { layoutError } from './errors.ts';
import { safeZone } from './safe-zones.ts';
import { type Sizer, sizerFor } from './sizers.ts';
import { hasFlowKeys, type ParsedSpec, parseSpec, SPECIAL_TARGETS } from './spec.ts';

/**
 * free: placed by relations (or raw x and y), solved as constraints;
 * flow: placed by its container;
 * target: not laid out, but read as a fixed box because a relation names it.
 */
export type Role = 'free' | 'flow' | 'target';

export type LNode = {
  index: number;
  id: string;
  plan: PlanNode;
  spec: ParsedSpec;
  role: Role;
  container: ContainerType | null;
  /** The container that places a flow node. */
  flowParent: LNode | null;
  /** The free node at the top of a flow node's containers; the node itself otherwise. */
  root: LNode;
  /** Flow children of a container, in order. */
  children: LNode[];
  /** Natural sizes; null for containers (Yoga sizes them). */
  sizer: Sizer | null;
  /** The node sets x or y itself (raw positions win). */
  ownX: boolean;
  ownY: boolean;
  /** Size props layout writes. */
  sizeProps: string[];
  /** The nearest ancestor that takes part in layout, or null. */
  layoutParent: LNode | null;
};

export type LayoutModel = {
  plan: Plan;
  width: number;
  height: number;
  safe: Rect;
  /** Participants and targets in tree order (parents first). */
  nodes: LNode[];
  byId: ReadonlyMap<string, LNode>;
  free: LNode[];
  /** Plan nodes whose authored x and y place others: every ancestor of a model node, and targets. */
  chain: PlanNode[];
  owns: Map<string, Set<string>>;
};

const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

function walk(node: PlanNode, out: PlanNode[]): void {
  out.push(node);
  for (const child of node.children) walk(child, out);
}

/** Build the layout model, or null when nothing in the composition uses layout. */
export function buildModel(plan: Plan): LayoutModel | null {
  const order: PlanNode[] = [];
  walk(plan.root, order);
  const specs = new Map<PlanNode, ParsedSpec>();
  for (const node of order) {
    const raw = plan.ir.nodes[node.id]?.layout;
    specs.set(node, parseSpec(isObject(raw) ? raw : undefined, `nodes.${node.id}.layout`));
  }
  const rootSpec = specs.get(plan.root) as ParsedSpec;
  for (const node of order) {
    const spec = specs.get(node) as ParsedSpec;
    if (node !== plan.root && spec.safeZone !== null) {
      throw layoutError('OMNI_LAYOUT_BAD_SPEC', 'safeZone belongs on the root node only.', {
        path: `nodes.${node.id}.layout.safeZone`,
      });
    }
  }
  const inFlow = (node: PlanNode): boolean =>
    node.parent !== null && isContainerType(node.parent.type.type) && !node.props.has('x') && !node.props.has('y');
  const participates = (node: PlanNode): boolean =>
    isContainerType(node.type.type) || inFlow(node) || (specs.get(node) as ParsedSpec).active;

  const nodes: LNode[] = [];
  const byId = new Map<string, LNode>();
  const make = (node: PlanNode, role: Role): LNode => {
    const spec = specs.get(node) as ParsedSpec;
    const type = node.type.type;
    const container = isContainerType(type) ? type : null;
    const sizer = container === null ? sizerFor(type, node.type.props) : null;
    const sizeProps = (container === null ? (sizer as Sizer).sizeProps : ['width', 'height']).filter(
      (name) => !node.props.has(name),
    );
    const l: LNode = {
      index: nodes.length,
      id: node.id,
      plan: node,
      spec,
      role,
      container,
      flowParent: null,
      root: undefined as unknown as LNode,
      children: [],
      sizer,
      ownX: node.props.has('x'),
      ownY: node.props.has('y'),
      sizeProps: role === 'target' ? [] : sizeProps,
      layoutParent: null,
    };
    l.root = l;
    nodes.push(l);
    byId.set(node.id, l);
    return l;
  };

  for (const node of order) {
    if (!participates(node)) continue;
    const l = make(node, inFlow(node) ? 'flow' : 'free');
    const spec = l.spec;
    const at = `nodes.${node.id}.layout`;
    if (l.role === 'flow') {
      l.flowParent = byId.get((node.parent as PlanNode).id) as LNode;
      l.flowParent.children.push(l);
      l.root = l.flowParent.root;
      if (spec.relations.length > 0) {
        throw layoutError(
          'OMNI_LAYOUT_IN_FLOW',
          `"${node.id}" sits in ${node.parent?.type.type} "${node.parent?.id}", which places it, so its relations cannot apply.`,
          { path: (spec.relations[0] as { path: string }).path },
        );
      }
    } else if (hasFlowKeys(spec)) {
      throw layoutError(
        'OMNI_LAYOUT_BAD_SPEC',
        'grow, shrink, basis and alignSelf apply only inside a row, column, stack or grid.',
        {
          path: at,
        },
      );
    }
    const sizeType = node.type.props;
    if ((spec.width !== null || spec.height !== null) && (l.container !== null || sizeType.width !== undefined)) {
      throw layoutError(
        'OMNI_LAYOUT_BAD_SPEC',
        `A ${node.type.type} has its own width and height props; set those instead.`,
        {
          path: `${at}.${spec.width !== null ? 'width' : 'height'}`,
        },
      );
    }
  }

  // Relation targets that do not take part themselves are read as fixed boxes.
  for (const l of [...nodes]) {
    for (const r of l.spec.relations) {
      if ((SPECIAL_TARGETS as readonly string[]).includes(r.to)) {
        if (r.to === 'parent') {
          const parent = l.plan.parent;
          if (parent !== null && parent !== plan.root && !byId.has(parent.id)) {
            throw layoutError(
              'OMNI_LAYOUT_UNKNOWN_TARGET',
              `The parent of "${l.id}", "${parent.id}", has no layout box.`,
              {
                path: r.path,
                hint: 'Give the parent a layout box (layout: { width, height }), make it a container, or name another target.',
              },
            );
          }
        }
        continue;
      }
      if (r.to === l.id) {
        throw layoutError('OMNI_LAYOUT_UNKNOWN_TARGET', `"${l.id}" cannot relate to itself.`, { path: r.path });
      }
      const target = plan.nodes.get(r.to);
      if (target === undefined) {
        throw layoutError(
          'OMNI_LAYOUT_UNKNOWN_TARGET',
          `No node "${r.to}".${didYouMean(r.to, [...plan.nodes.keys(), ...SPECIAL_TARGETS])}`,
          { path: r.path },
        );
      }
      if (!byId.has(r.to)) make(target, 'target');
    }
  }
  if (nodes.length === 0) return null;
  nodes.sort((a, b) => order.indexOf(a.plan) - order.indexOf(b.plan));
  nodes.forEach((l, i) => {
    l.index = i;
  });

  const inChain = new Set<PlanNode>();
  for (const l of nodes) {
    for (let p = l.plan.parent; p !== null; p = p.parent) {
      inChain.add(p);
      const lp = byId.get(p.id);
      if (lp !== undefined && lp.role !== 'target' && l.layoutParent === null) l.layoutParent = lp;
    }
    if (l.role === 'target') inChain.add(l.plan);
  }
  const owns = new Map<string, Set<string>>();
  for (const l of nodes) {
    if (l.role === 'target') continue;
    const set = new Set<string>(l.sizeProps);
    if (!l.ownX) set.add('x');
    if (!l.ownY) set.add('y');
    if (set.size > 0) owns.set(l.id, set);
  }
  const safe = safeZone(
    plan.ir.width,
    plan.ir.height,
    rootSpec.safeZone ?? undefined,
    `nodes.${plan.root.id}.layout.safeZone`,
  );
  return {
    plan,
    width: plan.ir.width,
    height: plan.ir.height,
    safe,
    nodes,
    byId,
    free: nodes.filter((l) => l.role === 'free'),
    chain: order.filter((n) => inChain.has(n)),
    owns,
  };
}

/** True when `a` is an ancestor of `b` in the scene tree. */
export function isAncestor(a: PlanNode, b: PlanNode): boolean {
  for (let p = b.parent; p !== null; p = p.parent) if (p === a) return true;
  return false;
}
