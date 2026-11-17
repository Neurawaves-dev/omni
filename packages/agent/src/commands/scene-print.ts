/** `omni scene print`: a TypeScript scene as a JSON scene. */
import { resolve } from 'node:path';
import { printScene, sceneText } from '@omni/scene';
import { writeFileDeep } from '../frames.ts';
import { defineCommand } from '../framework/types.ts';
import { requireScene } from '../scene-source.ts';
import { EXPORT_FLAG } from './inspect.ts';

export const scenePrintCommand = defineCommand({
  name: 'scene print',
  summary: 'Write a TypeScript scene as a JSON scene (it compiles back to the same IR).',
  usage: 'omni scene print <scene.ts> [-o <scene.json>] [--export <name>] [--json]',
  details:
    'Prints the JSON scene on stdout, or writes it with -o. Fails with OMNI_SCENE_UNPRINTABLE, listing every part that JSON cannot hold (a TS function expression, for example).',
  args: [{ name: 'scene.ts', description: 'A scene module that default-exports a composition.' }],
  flags: {
    output: {
      type: 'string',
      short: 'o',
      value: 'file',
      description: 'Write the JSON scene to this file instead of stdout.',
    },
    export: EXPORT_FLAG,
  },
  examples: ['omni scene print examples/spine/shapes.ts -o shapes.json'],
  run: async ({ args, flags, io, json }) => {
    const scene = await requireScene(
      args[0] as string,
      io.cwd,
      flags.export === undefined ? {} : { exportName: flags.export },
    );
    const printed = printScene(scene.ir);
    const text = sceneText(printed);
    if (flags.output !== undefined) {
      const path = resolve(io.cwd, flags.output);
      await writeFileDeep(path, text);
      const nodes = Object.keys(scene.ir.nodes).length;
      io.stdout(
        json
          ? `${JSON.stringify({ ok: true, path, nodes, bytes: text.length }, null, 2)}\n`
          : `Wrote ${flags.output} (${nodes} nodes)\n`,
      );
    } else io.stdout(json ? `${JSON.stringify({ ok: true, scene: printed }, null, 2)}\n` : text);
    return 0;
  },
});
