/**
 * Leaving out what failed. Core reports prop problems and stops before the
 * layout pass, and the layout pass stops at its first problem; to report
 * every problem in one run, the compiler drops each failing part and
 * validates again until nothing new turns up.
 */
import type { Composition, Node, OmniError } from '@omni/core';

/** A copy of the composition without the parts these problems point at, or undefined when none can be removed. */
export function pruneIssues(ir: Composition, issues: readonly OmniError[]): Composition | undefined {
  const copy = structuredClone(ir) as Composition;
  const ids = Object.keys(copy.nodes).sort((a, b) => b.length - a.length);
  let changed = false;
  for (const issue of issues) {
    const path = issue.path;
    if (path === undefined || !path.startsWith('nodes.')) continue;
    const rest = path.slice(6);
    const id = ids.find((n) => rest === n || rest.startsWith(`${n}.`) || rest.startsWith(`${n}[`));
    if (id === undefined) continue;
    const node = copy.nodes[id] as Node;
    const tail = rest.slice(id.length);
    const field = /^\.(props\.[^.[]+|time|window|layout|type)/.exec(tail)?.[1];
    if (field === undefined) {
      if (Object.keys(node.props).length > 0) {
        node.props = {};
        changed = true;
      }
      continue;
    }
    if (field.startsWith('props.')) {
      const name = field.slice(6);
      if (name in node.props) {
        delete node.props[name];
        changed = true;
      }
    } else if (field === 'type') {
      if (node.type !== 'group') {
        node.type = 'group';
        node.props = {};
        changed = true;
      }
    } else if (field in node) {
      delete (node as Partial<Node>)[field as 'time' | 'window' | 'layout'];
      changed = true;
    }
  }
  return changed ? copy : undefined;
}
