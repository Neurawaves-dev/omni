/**
 * JSON scenes in the CLI (T18): `omni scene check scene.json` and the scene
 * side of `omni render scene.json`. Kept minimal; T19 owns the full agent
 * surface.
 */
import { resolve } from 'node:path';
import type { Composition, OmniError } from '@omni/core';
import { type CompositionSource, moduleSource } from '@omni/render';
import { loadScene, SCENE_MODULE_PATH } from '@omni/scene/node';
import type { Io } from './cli.ts';

export const SCENE_USAGE = `Scene options:
  omni render <scene.json> -o <file>   render a JSON scene (any render option works)
  omni scene check <scene.json> [--json]
                         print every problem with its path, code and hint, or "ok" with node and anchor counts`;

/** One problem per block: where, code, message and the fix hint. */
export function formatSceneErrors(errors: readonly OmniError[]): string {
  const blocks = errors.map(
    (e) => `error ${e.code} at ${e.path ?? '(scene)'}\n  ${e.message.replace(/\n/g, '\n  ')}\n  hint: ${e.hint}`,
  );
  return `${blocks.join('\n')}\n${errors.length} problem${errors.length === 1 ? '' : 's'}\n`;
}

/** A JSON scene for omni render: the composition and a source render workers can load, or every problem. */
export async function sceneForRender(
  file: string,
): Promise<{ ok: true; ir: Composition; source: CompositionSource } | { ok: false; errors: OmniError[] }> {
  const path = resolve(file);
  const result = await loadScene(path);
  if (!result.ok) return { ok: false, errors: result.errors };
  return { ok: true, ir: result.ir, source: moduleSource(SCENE_MODULE_PATH, { scene: path }) };
}

/** omni scene check <scene.json> [--json]. Exit code 0 when the scene is valid, 1 when not, 2 on usage errors. */
export async function sceneCommand(args: readonly string[], io: Io): Promise<number> {
  const [sub, ...rest] = args;
  const json = rest.includes('--json');
  const files = rest.filter((a) => a !== '--json');
  if (sub !== 'check' || files.length !== 1 || rest.some((a) => a.startsWith('-') && a !== '--json')) {
    io.stderr(`Usage: omni scene check <scene.json> [--json]\n`);
    return 2;
  }
  const result = await loadScene(resolve(io.cwd, files[0] as string));
  if (json) {
    io.stdout(
      `${JSON.stringify(
        result.ok
          ? { ok: true, nodes: result.nodes, anchors: result.anchors }
          : { ok: false, errors: result.errors.map((e) => e.toJSON()) },
        null,
        2,
      )}\n`,
    );
  } else if (result.ok) io.stdout(`ok: ${result.nodes} nodes, ${result.anchors} anchors\n`);
  else io.stdout(formatSceneErrors(result.errors));
  return result.ok ? 0 : 1;
}
