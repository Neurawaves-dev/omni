/**
 * The content key of a composition for the chunk cache: everything that can
 * change a frame, not only the IR. That is the IR itself (expression source
 * included); the content of every file it points to; the theme a bare
 * `theme: { id }` stands for; the scene's own source files when a TS
 * expression can capture values the IR text does not show; and the engine
 * (the fingerprint of every Omni package, CanvasKit's version, Node's).
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { type Composition, hashIR, hashJson, subtreeHasExpressions } from '@omni/core';
import { findTheme } from '@omni/themes';
import { bytesDigest, fileDigest } from './digest.ts';
import { engineFingerprint } from './fingerprint.ts';

/** Strings in a composition longer than this are text, not paths. */
const MAX_PATH_CHARS = 400;
const MAX_FILES = 500;
const IMPORT_EXTENSIONS = ['', '.ts', '.mts', '.js', '.mjs', '.json', '/index.ts', '/index.js'];

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

function* strings(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const item of value) yield* strings(item);
  else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) yield* strings(item);
}

/** The files a composition points to: its asset table, and any prop string that names an existing file under `baseDir`. */
export function referencedFiles(ir: Composition, baseDir: string): string[] {
  const found = new Set<string>();
  const consider = (text: string): void => {
    if (
      text === '' ||
      text.length > MAX_PATH_CHARS ||
      /[\n\r]|^[a-z][a-z0-9+.-]*:\/\//i.test(text) ||
      text.startsWith('data:')
    )
      return;
    const path = isAbsolute(text) ? text : resolve(baseDir, text);
    if (isFile(path)) found.add(path);
  };
  for (const asset of Object.values(ir.assets)) consider(asset.src);
  for (const node of Object.values(ir.nodes)) for (const text of strings(node.props)) consider(text);
  return [...found].sort();
}

/** `import`, `export ... from`, dynamic `import()` and `require()` of relative files, found by text. */
function relativeImports(source: string): string[] {
  const specs: string[] = [];
  const pattern = /(?:from\s*|import\s*\(?\s*|require\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
  for (let m = pattern.exec(source); m !== null; m = pattern.exec(source)) specs.push(m[1] as string);
  return specs;
}

/**
 * The scene file and the relative files it imports, transitively, hashed. A
 * TS expression is stored as its source text, but the values it captures
 * come from these files, so they are part of the key.
 */
export function sourceClosure(entry: string): { files: number; hash: string } {
  const seen = new Map<string, string>();
  const queue = [resolve(entry)];
  while (queue.length > 0 && seen.size < MAX_FILES) {
    const file = queue.pop() as string;
    if (seen.has(file) || !isFile(file)) continue;
    const text = readFileSync(file, 'utf8');
    seen.set(file, bytesDigest(text));
    if (extname(file) === '.json') continue;
    for (const spec of relativeImports(text)) {
      const base = resolve(dirname(file), spec);
      const target = IMPORT_EXTENSIONS.map((ext) => `${base}${ext}`).find(isFile);
      if (target !== undefined) queue.push(target);
    }
  }
  const root = dirname(resolve(entry));
  const parts = [...seen].map(([file, hash]) => [relative(root, file), hash]).sort();
  return { files: parts.length, hash: hashJson(parts) };
}

export type KeyContext = {
  /** Asset paths in the composition resolve against this folder. */
  baseDir: string;
  /** The scene file the composition came from, when there is one. */
  sceneFile?: string | undefined;
  /** CanvasKit's package version. */
  canvaskit: string;
};

/** The key parts, readable, for `--json` and tests. */
export function compositionKeyParts(ir: Composition, ctx: KeyContext) {
  const files = referencedFiles(ir, ctx.baseDir).map((file) => [relative(ctx.baseDir, file), fileDigest(file)]);
  const theme = ir.theme === undefined ? null : (findTheme(ir.theme.id) ?? null);
  const captures = ctx.sceneFile !== undefined && subtreeHasExpressions(ir, ir.root);
  const engine = engineFingerprint();
  return {
    composition: hashIR(ir),
    files,
    theme,
    source: captures && ctx.sceneFile !== undefined ? sourceClosure(ctx.sceneFile) : null,
    engine: engine.hash,
    canvaskit: ctx.canvaskit,
    runtime: `${process.version} ${process.platform} ${process.arch}`,
  };
}

export function compositionKey(ir: Composition, ctx: KeyContext): string {
  return hashJson(['omni.composition.v1', compositionKeyParts(ir, ctx)]);
}
