/** JSON scenes in the CLI (T18): `omni scene check scene.json` and the scene side of `omni render scene.json`. */
import { resolve } from 'node:path';
import type { Composition, OmniError } from '@omni/core';
import { type CompositionSource, moduleSource } from '@omni/render';
import { loadScene, SCENE_MODULE_PATH } from '@omni/scene/node';
import { defineCommand } from './framework/types.ts';
import './packs.ts';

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

export const sceneCheckCommand = defineCommand({
  name: 'scene check',
  summary: 'Check a JSON scene: every problem with its path, code and hint, or "ok" with node and anchor counts.',
  usage: 'omni scene check <scene.json> [--json]',
  args: [{ name: 'scene.json', description: 'A JSON scene.' }],
  flags: {},
  examples: ['omni scene check examples/json/shapes.json'],
  /** Exit code 0 when the scene is valid, 1 when not. */
  run: async ({ args, io, json }) => {
    const result = await loadScene(resolve(io.cwd, args[0] as string));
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
  },
});
