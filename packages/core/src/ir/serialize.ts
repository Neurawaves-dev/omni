import { anchorIdsOf } from '../anchors.ts';
import { OmniError } from '../errors.ts';
import { type PrepareOptions, throwIssues, validateComposition } from '../evaluate/prepare.ts';
import { isExprProp } from '../expr.ts';
import { blake3Hex } from '../hash.ts';
import { canonicalJson, deepFreeze, parseJson } from '../json.ts';
import type { Composition, Node, Prop, TimeOp, TimeRef } from './types.ts';

/** A prop without runtime-only parts: TS expressions keep lang and src and drop the function. */
function plainProp(prop: Prop): Prop {
  if (isExprProp(prop)) return { kind: 'expr', lang: prop.lang, src: prop.src };
  return prop;
}

function plainNode(node: Node): Node {
  const props: Record<string, Prop> = {};
  for (const [name, prop] of Object.entries(node.props)) props[name] = plainProp(prop);
  return { ...node, props };
}

/** The composition as plain JSON data (expression functions removed). */
export function toPlainIR(ir: Composition): Composition {
  const nodes: Record<string, Node> = {};
  for (const [id, node] of Object.entries(ir.nodes)) nodes[id] = plainNode(node);
  return { ...ir, nodes };
}

/**
 * Canonical JSON of a composition: sorted keys, normalized numbers, no
 * whitespace. serialize(parse(serialize(ir))) === serialize(ir).
 */
export function serialize(ir: Composition): string {
  return canonicalJson(toPlainIR(ir));
}

/**
 * Parse and validate a serialized composition. The result is frozen. TS
 * expressions come back without functions: they can be inspected, hashed and
 * serialized, but evaluating them throws OMNI_CORE_EXPR_UNBOUND.
 */
export function parse(text: string, options: PrepareOptions = {}): Composition {
  const value = parseJson(text);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new OmniError('OMNI_CORE_INVALID_IR', 'A composition must be a JSON object.');
  }
  const ir = value as unknown as Composition;
  const issues = validateComposition(ir, options);
  if (issues.length > 0) throwIssues(issues);
  return deepFreeze(ir);
}

/** BLAKE3 of the canonical JSON of the whole composition. */
export function hashIR(ir: Composition): string {
  return blake3Hex(serialize(ir));
}

function timeRefsOfProp(prop: Prop): TimeRef[] {
  if (prop === null || typeof prop !== 'object' || Array.isArray(prop)) return [];
  const p = prop as Record<string, unknown>;
  switch (p.kind) {
    case 'keyframes':
      return Array.isArray(p.frames) ? p.frames.map((f: { at: TimeRef }) => f.at) : [];
    case 'tween':
    case 'spring':
      return [p.start as TimeRef];
    default:
      return [];
  }
}

function timeRefsOfOps(ops: readonly TimeOp[] | undefined): TimeRef[] {
  const refs: TimeRef[] = [];
  for (const op of ops ?? []) {
    if (op.op === 'shift') refs.push(op.by);
    if (op.op === 'remap') for (const frame of op.frames) refs.push(frame.at);
  }
  return refs;
}

/** Ids of the nodes in a subtree, the root first. */
export function subtreeIds(ir: Composition, id: string): string[] {
  const ids: string[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    const node = ir.nodes[current];
    if (node === undefined)
      throw new OmniError('OMNI_CORE_UNKNOWN_NODE', `No node "${current}".`, { path: `nodes.${current}` });
    ids.push(current);
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i] as string);
  }
  return ids;
}

/** True when any node in the subtree has an expression prop. */
export function subtreeHasExpressions(ir: Composition, id: string): boolean {
  return subtreeIds(ir, id).some((nid) => Object.values((ir.nodes[nid] as Node).props).some(isExprProp));
}

/**
 * Merkle hash of a node: its own content (id, type, props, window, time ops,
 * layout, meta) and its children's hashes. Equal subtrees hash equally.
 */
export function nodeHash(ir: Composition, id: string, memo: Map<string, string> = new Map()): string {
  const cached = memo.get(id);
  if (cached !== undefined) return cached;
  const node = ir.nodes[id];
  if (node === undefined) throw new OmniError('OMNI_CORE_UNKNOWN_NODE', `No node "${id}".`, { path: `nodes.${id}` });
  const { parent: _parent, children, ...own } = plainNode(node);
  const hash = blake3Hex(canonicalJson(['omni.node', own, children.map((child) => nodeHash(ir, child, memo))]));
  memo.set(id, hash);
  return hash;
}

/**
 * The cache key of a subtree: its Merkle hash plus everything outside it that
 * its evaluation reads: the composition seed and fps, the time ops of its
 * ancestors, the anchors and assets it references, and, when it holds
 * expressions (which may read anything), the hash of the whole composition.
 * TS expressions are hashed by source text; values a closure captures are not
 * seen, so keys of subtrees with TS expressions are only valid within one run.
 */
export function subtreeHash(ir: Composition, id: string): string {
  const ids = subtreeIds(ir, id);
  const anchors = new Set<string>();
  const assets = new Set<string>();
  let hasExpr = false;
  for (const nid of ids) {
    const node = ir.nodes[nid] as Node;
    for (const ref of [...(node.window ?? []), ...timeRefsOfOps(node.time)])
      for (const a of anchorIdsOf(ref)) anchors.add(a);
    for (const prop of Object.values(node.props)) {
      if (isExprProp(prop)) hasExpr = true;
      for (const ref of timeRefsOfProp(prop)) for (const a of anchorIdsOf(ref)) anchors.add(a);
    }
    const asset = node.props.asset;
    if (typeof asset === 'string') assets.add(asset);
    else if (asset !== undefined && asset !== null) hasExpr = true;
  }
  const ancestors: (TimeOp[] | null)[] = [];
  for (let parent = ir.nodes[id]?.parent; parent !== undefined; parent = ir.nodes[parent]?.parent) {
    const ops = ir.nodes[parent]?.time;
    ancestors.push(ops ?? null);
    for (const ref of timeRefsOfOps(ops)) for (const a of anchorIdsOf(ref)) anchors.add(a);
  }
  const pick = <T>(record: Record<string, T>, keys: Set<string>): Record<string, T | null> =>
    Object.fromEntries([...keys].sort().map((k) => [k, record[k] ?? null]));
  return blake3Hex(
    canonicalJson([
      'omni.subtree',
      {
        irVersion: ir.irVersion,
        seed: ir.seed,
        fps: ir.fps,
        node: nodeHash(ir, id),
        ancestors,
        anchors: hasExpr ? ir.anchors : pick(ir.anchors, anchors),
        assets: hasExpr ? ir.assets : pick(ir.assets, assets),
        whole: hasExpr ? hashIR(ir) : null,
      },
    ]),
  );
}
