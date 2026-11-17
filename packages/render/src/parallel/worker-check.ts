/**
 * What a render worker must know before it loads its composition: the node
 * types, layout pass and theme resolver the main thread has for it. The main thread lists
 * them with the module that registered each (read from the call stack at
 * registration); a worker missing one fails with OMNI_RENDER_WORKER_MODULE,
 * naming the type and the package that probably registers it, instead of
 * failing on a core error or silently drawing without layout.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_NODE_TYPES, type Composition, defaultRegistry, type NodeTypeRegistry } from '@omni/core';
import { renderError } from '../errors.ts';

/** One thing a worker needs: the module that provides it in the main thread, and the first node that uses it. */
export type WorkerNeed = { origin: string | null; node: string };

export type WorkerExpectations = {
  /** Non-built-in node types the composition uses that the main thread knows. */
  types: Record<string, WorkerNeed>;
  /** Present when the composition has layout input and the main thread has a layout pass. */
  layout?: WorkerNeed;
  /** Present when the composition has a theme and the main thread has a theme resolver. */
  themes?: WorkerNeed;
};

const BUILTINS = new Set(BUILTIN_NODE_TYPES.map((d) => d.type));

/** What workers need for `ir`, from the main thread's registry. */
export function workerExpectations(ir: Composition, registry: NodeTypeRegistry = defaultRegistry): WorkerExpectations {
  const types: Record<string, WorkerNeed> = {};
  let layout: WorkerNeed | undefined;
  for (const id of Object.keys(ir.nodes).sort()) {
    const node = ir.nodes[id];
    if (node === undefined) continue;
    if (node.layout !== undefined && layout === undefined && registry.layoutPass !== undefined) {
      layout = { origin: registry.layoutPassOrigin ?? null, node: id };
    }
    if (BUILTINS.has(node.type) || node.type in types) continue;
    const known = registry.get(node.type);
    if (known !== undefined) types[node.type] = { origin: known.origin ?? null, node: id };
  }
  const themes =
    ir.theme !== undefined && registry.themeResolver !== undefined
      ? { origin: registry.themeResolverOrigin ?? null, node: ir.root }
      : undefined;
  return { types, ...(layout === undefined ? {} : { layout }), ...(themes === undefined ? {} : { themes }) };
}

/** The npm package that holds a module (from the nearest package.json), or the module itself. */
export function packageOf(origin: string | null): string {
  if (origin === null) return 'an unknown module';
  if (!origin.startsWith('file:')) return origin;
  let dir = dirname(fileURLToPath(origin));
  for (;;) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      try {
        const name = (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }).name;
        if (typeof name === 'string') return name;
      } catch {
        // An unreadable manifest names nothing; keep looking up.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return fileURLToPath(origin);
    dir = parent;
  }
}

function missing(what: string, need: WorkerNeed, modules: readonly string[]): never {
  const pkg = packageOf(need.origin);
  const from = need.origin === null || pkg === need.origin ? pkg : `${pkg} (${need.origin})`;
  throw renderError(
    'OMNI_RENDER_WORKER_MODULE',
    `Render workers do not know ${what}, used by node "${need.node}". In the main thread it comes from ${from}, which is not a worker module.`,
    {
      hint: `Make ${need.origin === null ? 'the module that registers it' : pkg} call registerWorkerModule(import.meta.url) from @omni/render where it registers it, render from a module that imports it (moduleSource), or use workers: 1.`,
      details: { what, node: need.node, package: pkg, origin: need.origin, modules },
    },
  );
}

/** In a worker, once the worker modules have loaded: throw if a node type, the layout pass or the theme resolver the main thread has is missing. */
export function checkWorker(
  expected: WorkerExpectations,
  modules: readonly string[],
  registry: NodeTypeRegistry = defaultRegistry,
): void {
  for (const type of Object.keys(expected.types).sort()) {
    if (!registry.has(type)) missing(`node type "${type}"`, expected.types[type] as WorkerNeed, modules);
  }
  if (expected.layout !== undefined && registry.layoutPass === undefined) {
    missing('the layout pass', expected.layout, modules);
  }
  if (expected.themes !== undefined && registry.themeResolver === undefined) {
    missing('the theme resolver', expected.themes, modules);
  }
}
