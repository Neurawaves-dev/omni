/**
 * The inspector: the scene tree with its values resolved at the playhead, and the selected node in detail. The values
 * come from `@omni/agent/inspect`, the code `omni inspect` runs, so the studio and the command line never disagree.
 *
 * The tree is one tab stop with arrow keys (the ARIA tree pattern). Long lists show their first twelve children and
 * a row that opens the rest, so a scene with hundreds of dots stays readable and cheap to draw.
 */
import type { NodeState, SceneState } from '@omni/agent/inspect';
import { fmt } from '@omni/agent/inspect';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useStore } from '../store.ts';
import { NodeDetail } from './node-detail.tsx';
import type { StudioSession, StudioState } from './session.ts';

const LIMIT = 12;

type Row = { kind: 'node'; id: string; depth: number } | { kind: 'more'; parent: string; count: number; depth: number };

const keyOf = (row: Row): string => (row.kind === 'node' ? row.id : `more:${row.parent}`);

function visibleRows(state: SceneState, expanded: ReadonlySet<string>, all: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  const walk = (id: string, depth: number): void => {
    const node = state.nodes[id];
    if (node === undefined) return;
    out.push({ kind: 'node', id, depth });
    if (!expanded.has(id)) return;
    const shown = all.has(id) ? node.children : node.children.slice(0, LIMIT);
    for (const child of shown) walk(child, depth + 1);
    if (shown.length < node.children.length) {
      out.push({ kind: 'more', parent: id, count: node.children.length - shown.length, depth: depth + 1 });
    }
  };
  walk(state.root, 0);
  return out;
}

/** The one-line summary of a node in its row: where it is, when it has a size, and why it is hidden. */
function summary(node: NodeState): string {
  const [x, y] = node.position;
  const bits = [`${fmt(x)}, ${fmt(y)}`];
  if (!node.shown) bits.push(node.hiddenBy?.reason === 'window' ? 'outside its window' : 'hidden');
  return bits.join(' · ');
}

type Props = { session: StudioSession; studio: StudioState };

export function Inspector({ session, studio }: Props) {
  const { state, error } = useStore(session.inspect);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState<ReadonlySet<string>>(new Set());
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  const scene = state?.id ?? null;

  // A new scene starts with its root open and nothing else.
  useEffect(() => {
    setExpanded(scene === null || state === null ? new Set() : new Set([state.root]));
    setAll(new Set());
    setFocusKey(null);
  }, [scene]);

  const rows = useMemo(() => (state === null ? [] : visibleRows(state, expanded, all)), [state, expanded, all]);
  const current =
    focusKey !== null && rows.some((r) => keyOf(r) === focusKey) ? focusKey : ((rows[0] && keyOf(rows[0])) ?? null);

  // After a key moves the focus, put the browser's focus on that row.
  useEffect(() => {
    if (!moveFocus.current || current === null) return;
    moveFocus.current = false;
    tree.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(current)}"]`)?.focus();
  });

  const toggle = (id: string, open: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const activate = (row: Row) => {
    if (row.kind === 'more') {
      setAll((prev) => new Set(prev).add(row.parent));
      return;
    }
    session.select(row.id);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (state === null || current === null) return;
    const at = rows.findIndex((r) => keyOf(r) === current);
    const row = rows[at];
    if (row === undefined) return;
    const go = (to: number) => {
      const target = rows[Math.min(rows.length - 1, Math.max(0, to))];
      if (target === undefined) return;
      moveFocus.current = true;
      setFocusKey(keyOf(target));
    };
    const node = row.kind === 'node' ? state.nodes[row.id] : undefined;
    switch (event.key) {
      case 'ArrowDown':
        go(at + 1);
        break;
      case 'ArrowUp':
        go(at - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(rows.length - 1);
        break;
      case 'ArrowRight':
        if (node !== undefined && node.children.length > 0) {
          if (!expanded.has(node.id)) toggle(node.id, true);
          else go(at + 1);
        }
        break;
      case 'ArrowLeft':
        if (node !== undefined && expanded.has(node.id)) toggle(node.id, false);
        else if (node?.parent != null) {
          const parent = rows.findIndex((r) => r.kind === 'node' && r.id === node.parent);
          go(parent);
        } else if (row.kind === 'more') go(rows.findIndex((r) => r.kind === 'node' && r.id === row.parent));
        break;
      case 'Enter':
      case ' ':
        activate(row);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const selected = studio.selected;
  const loaded = session.loaded;

  return (
    <section class="inspector" aria-labelledby="inspector-title">
      <div class="inspector-head">
        <h2 id="inspector-title" class="rail-title">
          Inspector
        </h2>
        <span class="muted small num">{state === null ? '' : `${state.order.length} nodes at ${fmt(state.t)} s`}</span>
      </div>
      {error !== null && (
        <p class="detail-error" role="alert">
          The scene could not be read: {error}
        </p>
      )}
      {state === null && error === null && (
        <p class="muted small" role="status">
          The scene tree appears when the scene has loaded.
        </p>
      )}
      {state !== null && (
        <div
          ref={tree}
          class="tree"
          role="tree"
          aria-label="Scene tree"
          onKeyDown={onKeyDown}
          onFocusIn={(event) => {
            const key = (event.target as HTMLElement).dataset?.key;
            if (key !== undefined) setFocusKey(key);
          }}
        >
          {rows.map((row, i) => {
            const key = keyOf(row);
            const node = row.kind === 'node' ? state.nodes[row.id] : undefined;
            if (row.kind === 'more' || node === undefined) {
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the tree's key handler activates the row
                <div
                  key={key}
                  class="tree-row tree-more"
                  role="treeitem"
                  aria-level={row.depth + 1}
                  aria-selected={false}
                  tabIndex={key === current ? 0 : -1}
                  data-key={key}
                  style={{ '--depth': row.depth }}
                  onClick={() => activate(row)}
                >
                  {row.kind === 'more' ? `Show ${row.count} more` : ''}
                </div>
              );
            }
            const open = expanded.has(node.id);
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the tree's key handler selects the row
              <div
                key={key}
                class="tree-row"
                role="treeitem"
                aria-level={row.depth + 1}
                aria-posinset={i + 1}
                aria-selected={selected === node.id}
                aria-expanded={node.children.length > 0 ? open : undefined}
                tabIndex={key === current ? 0 : -1}
                data-key={key}
                data-hidden={!node.shown}
                style={{ '--depth': row.depth }}
                onClick={() => {
                  setFocusKey(key);
                  activate(row);
                }}
              >
                <span
                  class="tree-twist"
                  data-open={open}
                  data-leaf={node.children.length === 0}
                  aria-hidden="true"
                  onClick={(event) => {
                    if (node.children.length === 0) return;
                    event.stopPropagation();
                    setFocusKey(key);
                    toggle(node.id, !open);
                  }}
                />
                <span class="tree-id">{node.id}</span>
                <span class="tree-type">{node.type}</span>
                <span class="tree-sum num">{summary(node)}</span>
              </div>
            );
          })}
        </div>
      )}
      {state !== null && loaded !== null && selected !== null && state.nodes[selected] !== undefined ? (
        <NodeDetail state={state} ir={loaded.ir} id={selected} />
      ) : (
        state !== null && <p class="muted small detail-empty">Choose a node to see its values at the playhead.</p>
      )}
    </section>
  );
}
