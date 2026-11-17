import { didYouMean, OmniError } from '../errors.ts';
import type { Composition, Node } from '../ir/types.ts';

/** One path segment of a node id: explicit ids are a single segment; derived ids join segments with "/". */
export const ID_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;

export function isValidNodeId(id: string): boolean {
  return id.split('/').every((segment) => ID_SEGMENT.test(segment));
}

const ANCHOR_KINDS = new Set(['word', 'beat', 'marker', 'event']);

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const positiveInt = (value: unknown): boolean => typeof value === 'number' && Number.isInteger(value) && value > 0;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Check the composition's shape: header fields, node records, the tree, anchors
 * and assets. Returns node ids with parents before children, or undefined when
 * the tree itself is broken.
 */
export function validateStructure(ir: Composition, issues: OmniError[]): string[] | undefined {
  const add = (code: string, message: string, path: string): void => {
    issues.push(new OmniError(code, message, { path }));
  };
  if (!isObject(ir)) {
    add('OMNI_CORE_INVALID_IR', 'A composition must be an object.', '$');
    return undefined;
  }
  if (ir.irVersion !== 1) {
    add(
      'OMNI_CORE_IR_VERSION',
      `Unknown irVersion ${JSON.stringify(ir.irVersion)}; this engine reads version 1.`,
      'irVersion',
    );
    return undefined;
  }
  if (typeof ir.id !== 'string' || ir.id.length === 0)
    add('OMNI_CORE_INVALID_IR', 'id must be a non-empty string.', 'id');
  if (!positiveInt(ir.width)) add('OMNI_CORE_INVALID_IR', 'width must be a positive integer.', 'width');
  if (!positiveInt(ir.height)) add('OMNI_CORE_INVALID_IR', 'height must be a positive integer.', 'height');
  if (!isObject(ir.fps) || !positiveInt(ir.fps.num) || !positiveInt(ir.fps.den)) {
    add('OMNI_CORE_INVALID_IR', 'fps must be { num, den } with positive integers.', 'fps');
  }
  if (!positiveInt(ir.durationFrames))
    add('OMNI_CORE_INVALID_IR', 'durationFrames must be a positive integer.', 'durationFrames');
  if (typeof ir.seed !== 'number' || !Number.isInteger(ir.seed) || ir.seed < 0 || ir.seed > 0xffffffff) {
    add('OMNI_CORE_INVALID_IR', 'seed must be an unsigned 32-bit integer.', 'seed');
  }
  if (ir.theme !== undefined && (!isObject(ir.theme) || typeof ir.theme.id !== 'string')) {
    add('OMNI_CORE_INVALID_IR', 'theme must be { id } or { id, tokens }.', 'theme');
  } else if (ir.theme !== undefined && ir.theme.tokens !== undefined && !isObject(ir.theme.tokens)) {
    add('OMNI_CORE_INVALID_IR', 'theme.tokens must be an object (a theme definition).', 'theme.tokens');
  }
  if (!isObject(ir.audio)) add('OMNI_CORE_INVALID_IR', 'audio must be an object.', 'audio');
  for (const field of ['nodes', 'anchors', 'assets'] as const) {
    if (!isObject(ir[field])) {
      add('OMNI_CORE_INVALID_IR', `${field} must be an object.`, field);
      return undefined;
    }
  }

  for (const [id, asset] of Object.entries(ir.assets)) {
    const path = `assets.${id}`;
    if (!isObject(asset) || typeof asset.kind !== 'string' || typeof asset.src !== 'string') {
      add('OMNI_CORE_INVALID_IR', 'An asset must be { kind, src }.', path);
      continue;
    }
    for (const key of ['width', 'height', 'duration'] as const) {
      const value = asset[key];
      if (value !== undefined && (!finite(value) || value <= 0))
        add('OMNI_CORE_INVALID_IR', `${key} must be positive.`, `${path}.${key}`);
    }
  }

  for (const [id, anchor] of Object.entries(ir.anchors)) {
    const path = `anchors.${id}`;
    if (!isObject(anchor) || anchor.id !== id) {
      add('OMNI_CORE_INVALID_IR', 'An anchor must be an object whose id matches its key.', path);
      continue;
    }
    if (!ANCHOR_KINDS.has(anchor.kind as string))
      add('OMNI_CORE_INVALID_IR', 'kind must be word, beat, marker or event.', `${path}.kind`);
    if (typeof anchor.ref !== 'string') add('OMNI_CORE_INVALID_IR', 'ref must be a string.', `${path}.ref`);
    if (anchor.time !== undefined && !finite(anchor.time))
      add('OMNI_CORE_BAD_TIME', 'time must be a finite number.', `${path}.time`);
    if (anchor.end !== undefined && (!finite(anchor.end) || (finite(anchor.time) && anchor.end < anchor.time))) {
      add('OMNI_CORE_BAD_TIME', 'end must be a finite number at or after time.', `${path}.end`);
    }
    if (anchor.scope !== undefined && (typeof anchor.scope !== 'string' || !(anchor.scope in ir.nodes))) {
      add('OMNI_CORE_UNKNOWN_NODE', `Anchor scope ${JSON.stringify(anchor.scope)} is not a node.`, `${path}.scope`);
    }
  }

  let broken = false;
  for (const [id, node] of Object.entries(ir.nodes)) {
    const path = `nodes.${id}`;
    if (!isObject(node) || node.id !== id) {
      add('OMNI_CORE_INVALID_IR', 'A node must be an object whose id matches its key.', path);
      broken = true;
      continue;
    }
    if (!isValidNodeId(id)) add('OMNI_CORE_BAD_ID', `Node id "${id}" has characters that are not allowed.`, path);
    if (typeof node.type !== 'string') add('OMNI_CORE_INVALID_IR', 'type must be a string.', `${path}.type`);
    if (!isObject(node.props)) {
      add('OMNI_CORE_INVALID_IR', 'props must be an object.', `${path}.props`);
      broken = true;
    }
    if (!Array.isArray(node.children) || !node.children.every((c) => typeof c === 'string')) {
      add('OMNI_CORE_INVALID_IR', 'children must be an array of node ids.', `${path}.children`);
      broken = true;
    }
    if (node.time !== undefined && !Array.isArray(node.time))
      add('OMNI_CORE_INVALID_IR', 'time must be an array of ops.', `${path}.time`);
    if (node.meta !== undefined && !isObject(node.meta))
      add('OMNI_CORE_INVALID_IR', 'meta must be an object.', `${path}.meta`);
    if (node.layout !== undefined && !isObject(node.layout))
      add('OMNI_CORE_INVALID_IR', 'layout must be an object.', `${path}.layout`);
  }
  if (broken) return undefined;

  if (typeof ir.root !== 'string' || !(ir.root in ir.nodes)) {
    add(
      'OMNI_CORE_UNKNOWN_NODE',
      `Root "${String(ir.root)}" is not a node.${didYouMean(String(ir.root), Object.keys(ir.nodes))}`,
      'root',
    );
    return undefined;
  }
  const rootNode = ir.nodes[ir.root] as Node;
  if (rootNode.parent !== undefined)
    add('OMNI_CORE_INVALID_IR', 'The root node cannot have a parent.', `nodes.${ir.root}.parent`);

  const order: string[] = [];
  const seen = new Set<string>();
  const stack: string[] = [ir.root];
  seen.add(ir.root);
  while (stack.length > 0) {
    const id = stack.pop() as string;
    order.push(id);
    const node = ir.nodes[id] as Node;
    const children = node.children;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i] as string;
      const path = `nodes.${id}.children[${i}]`;
      const childNode = ir.nodes[child];
      if (childNode === undefined) {
        add(
          'OMNI_CORE_UNKNOWN_NODE',
          `Child "${child}" is not a node.${didYouMean(child, Object.keys(ir.nodes))}`,
          path,
        );
        broken = true;
        continue;
      }
      if (seen.has(child)) {
        add('OMNI_CORE_INVALID_IR', `Node "${child}" appears twice in the tree.`, path);
        broken = true;
        continue;
      }
      if (childNode.parent !== id) {
        add('OMNI_CORE_INVALID_IR', `Node "${child}" must have parent "${id}".`, `nodes.${child}.parent`);
        broken = true;
      }
      seen.add(child);
      stack.push(child);
    }
  }
  for (const id of Object.keys(ir.nodes)) {
    if (!seen.has(id)) {
      add('OMNI_CORE_INVALID_IR', `Node "${id}" is not reachable from the root.`, `nodes.${id}`);
      broken = true;
    }
  }
  return broken ? undefined : order;
}
