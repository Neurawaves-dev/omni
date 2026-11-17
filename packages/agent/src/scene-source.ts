/**
 * Loading a scene file for the commands that look at it (check, stills,
 * sheet, inspect, why, scene print): a TypeScript module that exports a
 * composition, or a JSON scene. Problems come back as a list, never thrown.
 */
import { existsSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { type Composition, isOmniError, type Json, OmniError } from '@omni/core';
import { type CompositionSource, loadComposition, moduleSource } from '@omni/render';
import { loadScene, SCENE_MODULE_PATH } from '@omni/scene/node';
import { agentError } from './errors.ts';
import './packs.ts';

export const MODULE_EXTENSIONS = ['.ts', '.mts', '.js', '.mjs'] as const;

export type SceneKind = 'ts' | 'json';

export type LoadedScene = {
  /** The absolute path of the file. */
  path: string;
  kind: SceneKind;
  ir: Composition;
  /** The file's folder: relative asset paths resolve against it. */
  baseDir: string;
  /** How render workers load the same composition. */
  source: CompositionSource;
};

export type SceneLoad =
  | { ok: true; scene: LoadedScene }
  | { ok: false; path: string; kind: SceneKind; errors: OmniError[] };

export type LoadOptions = {
  /** The export to use instead of the default (TS scenes). */
  exportName?: string;
  /** Passed to an exported function (TS scenes). */
  params?: Json;
};

/** The kind of scene a file is, by extension. Throws OMNI_AGENT_BAD_SOURCE for anything else. */
export function sceneKind(file: string): SceneKind {
  const ext = extname(file).toLowerCase();
  if (ext === '.json') return 'json';
  if ((MODULE_EXTENSIONS as readonly string[]).includes(ext)) return 'ts';
  throw agentError(
    'OMNI_AGENT_BAD_SOURCE',
    `${file} is not a scene: expected a ${MODULE_EXTENSIONS.join(', ')} or .json file.`,
  );
}

/** The errors inside an OmniError that lists several in `details.issues`, else the error itself. */
export function flattenIssues(error: OmniError): OmniError[] {
  const issues = error.details?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return [error];
  return issues.map((issue) => {
    const i = issue as { code?: string; message?: string; hint?: string; path?: string };
    return new OmniError(i.code ?? error.code, i.message ?? error.message, {
      ...(i.hint === undefined ? {} : { hint: i.hint }),
      ...(i.path === undefined ? {} : { path: i.path }),
    });
  });
}

/** A scene module that threw while loading reports the real error, not the import wrapper around it. */
function unwrap(error: unknown): OmniError[] {
  if (isOmniError(error)) {
    if (isOmniError(error.cause)) return flattenIssues(error.cause);
    return flattenIssues(error);
  }
  return [agentError('OMNI_AGENT_INTERNAL', (error as Error)?.message ?? String(error))];
}

/** Load a scene file. Never throws for problems in the scene: they come back in `errors`. */
export async function loadSceneFile(file: string, cwd: string, options: LoadOptions = {}): Promise<SceneLoad> {
  const kind = sceneKind(file);
  const path = resolve(cwd, file);
  if (!existsSync(path)) {
    return {
      ok: false,
      path,
      kind,
      errors: [agentError('OMNI_AGENT_BAD_SOURCE', `The scene file ${file} does not exist.`)],
    };
  }
  const baseDir = dirname(path);
  if (kind === 'json') {
    const result = await loadScene(path);
    if (!result.ok) return { ok: false, path, kind, errors: result.errors };
    return {
      ok: true,
      scene: { path, kind, ir: result.ir, baseDir, source: moduleSource(SCENE_MODULE_PATH, { scene: path }) },
    };
  }
  const source = moduleSource(path, options.params ?? {}, options.exportName);
  try {
    return { ok: true, scene: { path, kind, ir: await loadComposition(source), baseDir, source } };
  } catch (error) {
    return { ok: false, path, kind, errors: unwrap(error) };
  }
}

/** Load a scene file or throw its first problem (with all of them in `details.issues`). */
export async function requireScene(file: string, cwd: string, options: LoadOptions = {}): Promise<LoadedScene> {
  const loaded = await loadSceneFile(file, cwd, options);
  if (loaded.ok) return loaded.scene;
  const [first] = loaded.errors;
  throw new OmniError((first as OmniError).code, (first as OmniError).message, {
    hint: (first as OmniError).hint,
    ...((first as OmniError).path === undefined ? {} : { path: (first as OmniError).path as string }),
    details: { issues: loaded.errors.map((e) => e.toJSON()) },
  });
}
