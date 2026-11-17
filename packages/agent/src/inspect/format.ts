/**
 * Text for `omni inspect` and `omni why`: short, stable lines an agent can
 * read. Numbers are rounded to two decimals, props appear in a fixed order,
 * and only props that differ from the node type's default are shown. The
 * JSON forms carry everything.
 */
import type { Composition, LayoutSpec } from '@omni/core';
import type { LayoutIssue } from '@omni/layout';
import type { NodeState, SceneState } from './resolve.ts';

/** Props shown in the tree, in this order, when a node sets them. */
const SHOWN = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'scale',
  'scaleX',
  'scaleY',
  'opacity',
  'fill',
  'stroke',
  'text',
  'asset',
] as const;

const DEFAULTS: Record<string, number> = { rotation: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1 };

/** A number rounded to two decimals, without a trailing `.00` or `-0`. */
export function fmt(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

function hex(color: readonly number[]): string {
  const byte = (v: number | undefined) =>
    Math.round(Math.min(1, Math.max(0, v ?? 0)) * 255)
      .toString(16)
      .padStart(2, '0');
  const alpha = (color[3] ?? 1) < 1 ? byte(color[3]) : '';
  return `#${byte(color[0])}${byte(color[1])}${byte(color[2])}${alpha}`;
}

/** One resolved value, short. */
export function short(value: unknown): string {
  if (value === null || value === undefined) return 'none';
  if (typeof value === 'number') return fmt(value);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') {
    const one = value.replace(/\s+/g, ' ');
    return JSON.stringify(one.length > 32 ? `${one.slice(0, 31)}…` : one);
  }
  if (typeof value === 'object' && 'type' in value) {
    const paint = value as { type: string; color?: number[] };
    return paint.type === 'solid' && paint.color !== undefined ? hex(paint.color) : `${paint.type}-gradient`;
  }
  const json = JSON.stringify(value) ?? 'undefined';
  return json.length > 40 ? `${json.slice(0, 39)}…` : json;
}

function reason(state: SceneState, node: NodeState): string {
  const by = node.hiddenBy;
  if (by === null) return '';
  const owner = by.id === node.id ? '' : ` (ancestor ${by.id})`;
  if (by.reason === 'window') {
    const w = (state.nodes[by.id] as NodeState).window;
    return `outside its window${w ? ` [${fmt(w[0])}, ${fmt(w[1])})` : ''}${owner}`;
  }
  return `${by.reason === 'visible' ? 'visible is false' : 'opacity is 0'}${owner}`;
}

function nodeLine(state: SceneState, node: NodeState, base = 0): string {
  const parts = [`${'  '.repeat(node.depth - base)}${node.id} ${node.type}`];
  const pos = `pos=(${fmt(node.position[0])},${fmt(node.position[1])})`;
  parts.push(pos);
  for (const name of SHOWN) {
    if (name === 'x' || name === 'y' || !(name in node.props)) continue;
    const value = node.props[name];
    if (name in DEFAULTS && typeof value === 'number' && fmt(value) === fmt(DEFAULTS[name] as number)) continue;
    if (value === null && (name === 'fill' || name === 'stroke')) continue;
    if (name === 'width' || name === 'height') {
      if (node.type === 'group' || value === null) continue;
    }
    parts.push(`${name}=${short(value)}`);
  }
  if (node.layoutSet.length > 0) parts.push(`layout:${node.layoutSet.join(',')}`);
  const issues = state.layout?.issues.filter((i) => i.nodeId === node.id) ?? [];
  for (const i of issues) parts.push(`!${i.code}`);
  if (Object.keys(node.errors).length > 0) parts.push(`!errors:${Object.keys(node.errors).join(',')}`);
  if (!node.shown) parts.push(`[hidden: ${reason(state, node)}]`);
  return parts.join(' ');
}

export type InspectOptions = {
  /** Show only this node and what is under it. */
  under?: string;
  /** Deepest level shown below the starting node (0 shows only that node). */
  depth?: number;
  /** Children shown per node before the rest are summarized; 0 shows all. */
  children?: number;
};

/** The ids to print, in draw order, and the summary lines that stand for what was left out. */
type Line = { id: string } | { indent: number; text: string };

function visibleOrder(state: SceneState, options: InspectOptions): Line[] {
  const start = options.under ?? state.root;
  const limit = options.children ?? 8;
  const out: Line[] = [];
  const walk = (id: string, level: number): void => {
    const node = state.nodes[id] as NodeState;
    out.push({ id });
    if (options.depth !== undefined && level >= options.depth) {
      if (node.children.length > 0) {
        out.push({
          indent: level + 1,
          text: `... ${node.children.length} children not shown (--depth ${options.depth})`,
        });
      }
      return;
    }
    const shown = limit === 0 ? node.children : node.children.slice(0, limit);
    for (const child of shown) walk(child, level + 1);
    const hidden = node.children.length - shown.length;
    if (hidden > 0) {
      const types = new Map<string, number>();
      for (const child of node.children.slice(shown.length)) {
        const type = (state.nodes[child] as NodeState).type;
        types.set(type, (types.get(type) ?? 0) + 1);
      }
      const what = [...types].map(([type, n]) => `${type} x${n}`).join(', ');
      const first = node.children[shown.length];
      const last = node.children[node.children.length - 1];
      out.push({ indent: level + 1, text: `... ${hidden} more under ${node.id} (${what}): ${first} to ${last}` });
    }
  };
  walk(start, 0);
  return out;
}

/** The scene tree at one time, as text. */
export function inspectText(state: SceneState, options: InspectOptions = {}): string {
  const head = [
    `scene ${state.id}: ${state.width}x${state.height} @ ${fmt(state.fps)} fps, ${fmt(state.duration)} s${state.theme === null ? '' : `, theme ${state.theme}`}`,
    `t=${fmt(state.t)} s (frame ${fmt(state.frame)}): ${state.order.length} nodes, ${state.opCount} draw op${state.opCount === 1 ? '' : 's'}`,
  ];
  const shown = state.order.filter((id) => (state.nodes[id] as NodeState).shown).length;
  if (shown < state.order.length) head[1] += `, ${state.order.length - shown} hidden`;
  const base = (state.nodes[options.under ?? state.root] as NodeState).depth;
  const body = visibleOrder(state, options).map((entry) =>
    'id' in entry
      ? nodeLine(state, state.nodes[entry.id] as NodeState, base)
      : `${'  '.repeat(entry.indent)}${entry.text}`,
  );
  return `${[...head, ...body].join('\n')}\n`;
}

/** The scene state without the draw list, for `--json`. */
export function inspectJson(state: SceneState): unknown {
  const { frameState: _frame, nodes, ...rest } = state;
  return {
    ...rest,
    nodes: state.order.map((id) => {
      const { world, ...node } = nodes[id] as NodeState;
      return { ...node, world };
    }),
  };
}

/** A layout relation, as one phrase: `below title (margin 24)`. */
export function describeLayout(spec: LayoutSpec | undefined): string[] {
  if (spec === undefined) return [];
  const lines: string[] = [];
  for (const [key, value] of Object.entries(spec as Record<string, unknown>)) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'object' && !Array.isArray(value)) {
      const rel = value as { to?: string; margin?: number; strength?: string; edge?: string };
      const bits = [
        rel.to === undefined ? '' : ` ${rel.to}`,
        rel.edge === undefined ? '' : ` edge ${rel.edge}`,
        rel.margin === undefined ? '' : ` margin ${rel.margin}`,
        rel.strength === undefined ? '' : ` ${rel.strength}`,
      ].join('');
      lines.push(`${key}${bits}`);
    } else lines.push(`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  }
  return lines;
}

function layoutFacts(state: SceneState, node: NodeState, ir: Composition): string[] {
  const out: string[] = [];
  const spec = ir.nodes[node.id]?.layout;
  const relations = describeLayout(spec);
  if (relations.length > 0) out.push(`layout relations: ${relations.join('; ')}`);
  if (node.layoutSet.length > 0) {
    out.push(`layout set: ${node.layoutSet.map((n) => `${n}=${short(node.props[n])}`).join(', ')}`);
  }
  const report = state.layout;
  if (report !== null) {
    const box = report.boxes[node.id];
    if (box !== undefined) out.push(`layout box: ${fmt(box.x)},${fmt(box.y)} ${fmt(box.width)}x${fmt(box.height)}`);
    const clamped = report.clamped.find((c) => c.node === node.id);
    if (clamped !== undefined) out.push('moved into the safe zone by layout');
    if (report.outside.some((o) => o.node === node.id)) out.push('does not fit in the safe zone');
    for (const o of report.overlaps) {
      if (o.a === node.id || o.b === node.id) out.push(`overlaps ${o.a === node.id ? o.b : o.a} (${fmt(o.area)} px²)`);
    }
    for (const u of report.unsatisfiable.filter((x) => x.node === node.id)) {
      out.push(`relation ${u.relation}${u.target === null ? '' : ` ${u.target}`} could not hold`);
    }
  }
  return out;
}

export type WhyReport = {
  id: string;
  type: string;
  t: number;
  shown: boolean;
  hiddenBy: NodeState['hiddenBy'];
  position: { local: [number, number]; world: [number, number]; box: NodeState['box'] };
  opacity: { own: number; effective: number };
  chain: {
    id: string;
    local: number;
    window: [number, number] | null;
    inWindow: boolean;
    visible: boolean;
    opacity: number;
  }[];
  layout: { relations: string[]; set: string[]; issues: LayoutIssue[]; facts: string[] };
  drawn: number;
  onCanvas: boolean | null;
  errors: Record<string, string>;
};

/** Everything `omni why` says about one node. */
export function whyReport(state: SceneState, id: string, ir: Composition): WhyReport {
  const node = state.nodes[id] as NodeState;
  const chain: WhyReport['chain'] = [];
  for (
    let n: NodeState | undefined = node;
    n !== undefined;
    n = n.parent === null ? undefined : state.nodes[n.parent]
  ) {
    chain.unshift({
      id: n.id,
      local: n.local,
      window: n.window,
      inWindow: n.inWindow,
      visible: n.visible,
      opacity: n.opacity,
    });
  }
  const box = node.box;
  const onCanvas =
    box === null
      ? null
      : box.x < state.width && box.y < state.height && box.x + box.width > 0 && box.y + box.height > 0;
  return {
    id,
    type: node.type,
    t: state.t,
    shown: node.shown,
    hiddenBy: node.hiddenBy,
    position: {
      local: [Number(node.props.x ?? 0), Number(node.props.y ?? 0)],
      world: node.position,
      box,
    },
    opacity: { own: node.opacity, effective: node.effectiveOpacity },
    chain,
    layout: {
      relations: describeLayout(ir.nodes[id]?.layout),
      set: node.layoutSet,
      issues: state.layout?.issues.filter((i) => i.nodeId === id || i.otherId === id) ?? [],
      facts: layoutFacts(state, node, ir),
    },
    drawn: node.ops,
    onCanvas,
    errors: node.errors,
  };
}

/** Why the node is hidden, in a phrase: `outer is outside its window [1, 3) at its local t=0.4`; empty when it is shown. */
export function blocker(report: WhyReport): string {
  const by = report.hiddenBy;
  if (by === null) return '';
  const link = report.chain.find((c) => c.id === by.id);
  if (by.reason === 'window') {
    const w = link?.window;
    return `${by.id} is outside its window${w ? ` [${fmt(w[0])}, ${fmt(w[1])})` : ''} at its local t=${fmt(link?.local ?? 0)}`;
  }
  return by.reason === 'visible' ? `${by.id} has visible=false` : `${by.id} has opacity 0`;
}

/** `omni why` as text: position, layout, visibility and opacity chain, then a one-line verdict. */
export function whyText(report: WhyReport): string {
  const lines = [`${report.id} (${report.type}) at t=${fmt(report.t)} s`];
  const verdict = report.shown
    ? report.drawn > 0
      ? `drawn: ${report.drawn} draw op${report.drawn === 1 ? '' : 's'}${report.onCanvas === false ? ', but outside the canvas' : ''}`
      : 'shown, but it emits no draw ops (a group or an empty node)'
    : `not drawn: ${blocker(report)}`;
  lines.push(verdict);
  const { local, world, box } = report.position;
  lines.push(
    `position: x=${fmt(local[0])} y=${fmt(local[1])} in its parent; origin at (${fmt(world[0])},${fmt(world[1])}) on the canvas${
      box === null ? '' : `; box ${fmt(box.x)},${fmt(box.y)} ${fmt(box.width)}x${fmt(box.height)}`
    }`,
  );
  for (const fact of report.layout.facts) lines.push(`  ${fact}`);
  lines.push(`opacity: ${fmt(report.opacity.own)} own, ${fmt(report.opacity.effective)} with its ancestors`);
  lines.push('chain (root first):');
  for (const link of report.chain) {
    const window =
      link.window === null
        ? 'no window'
        : `window [${fmt(link.window[0])}, ${fmt(link.window[1])}) ${link.inWindow ? 'in' : 'OUT'}`;
    const flags = [link.visible ? 'visible' : 'HIDDEN (visible=false)', `opacity ${fmt(link.opacity)}`, window];
    lines.push(`  ${link.id}: local t=${fmt(link.local)}, ${flags.join(', ')}`);
  }
  for (const [name, error] of Object.entries(report.errors)) lines.push(`error in ${name}: ${error}`);
  return `${lines.join('\n')}\n`;
}
