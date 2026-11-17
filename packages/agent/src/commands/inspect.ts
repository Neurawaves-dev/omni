/** `omni inspect` and `omni why`: the scene as text, from the engine's own evaluation. */
import { closest } from '@omni/core';
import { agentError } from '../errors.ts';
import { defineCommand, type FlagSpecs } from '../framework/types.ts';
import { inspectJson, inspectText, whyReport, whyText } from '../inspect/format.ts';
import { type SceneState, sceneState } from '../inspect/state.ts';
import { type LoadedScene, requireScene } from '../scene-source.ts';

export const AT_FLAG = {
  type: 'number',
  min: 0,
  default: 0,
  value: 't',
  description: 'Composition time in seconds.',
} as const satisfies FlagSpecs[string];

export const EXPORT_FLAG = {
  type: 'string',
  value: 'name',
  description: 'The named export of a TS scene to use instead of the default.',
} as const satisfies FlagSpecs[string];

/** Throw OMNI_AGENT_BAD_TIME when a time is outside the scene. */
export function checkTime(t: number, duration: number): void {
  if (t > duration + 1e-9) {
    throw agentError('OMNI_AGENT_BAD_TIME', `Time ${t} s is after the end of the scene (${duration} s).`);
  }
}

/** Load a scene file and its resolved state at `t`. */
export async function stateAt(
  file: string,
  cwd: string,
  t: number,
  exportName?: string,
): Promise<{ scene: LoadedScene; state: SceneState }> {
  const scene = await requireScene(file, cwd, exportName === undefined ? {} : { exportName });
  checkTime(t, (scene.ir.durationFrames * scene.ir.fps.den) / scene.ir.fps.num);
  return { scene, state: await sceneState(scene.ir, t) };
}

/** Throw OMNI_AGENT_UNKNOWN_NODE, with the closest id, when the scene has no such node. */
export function requireNode(state: SceneState, id: string): void {
  if (state.nodes[id] !== undefined) return;
  const near = closest(id, state.order);
  throw agentError(
    'OMNI_AGENT_UNKNOWN_NODE',
    `The scene has no node "${id}".${near === undefined ? '' : ` Did you mean "${near}"?`}`,
    {
      details: { ids: state.order },
    },
  );
}

export const inspectCommand = defineCommand({
  name: 'inspect',
  summary: 'Print the scene tree at a time, with every value resolved, as text.',
  usage: 'omni inspect <scene> [--at <t>] [--under <id>] [--depth <n>] [--children <n>] [--json]',
  details:
    'One line per node: id, type, where its origin lands on the canvas, the props it sets, and [hidden: why] when it is not drawn. Values come from the same evaluation a render uses (animation, expressions, time ops, layout). --json has every prop of every node.',
  args: [{ name: 'scene', description: 'A scene module (.ts) or a JSON scene (.json).' }],
  flags: {
    at: AT_FLAG,
    under: { type: 'string', value: 'id', description: 'Show only this node and what is under it.' },
    depth: { type: 'int', min: 0, value: 'n', description: 'Show at most this many levels below the first node.' },
    children: {
      type: 'int',
      min: 0,
      default: 8,
      value: 'n',
      description:
        'Children shown per node; the rest are summarized in one line (0 shows all). --json always has every node.',
    },
    export: EXPORT_FLAG,
  },
  examples: [
    'omni inspect scene.ts --at 1.5',
    'omni inspect scene.ts --under cards --depth 1',
    'omni inspect examples/json/layout.json --json',
  ],
  run: async ({ args, flags, io, print }) => {
    const { state } = await stateAt(args[0] as string, io.cwd, flags.at, flags.export);
    if (flags.under !== undefined) requireNode(state, flags.under);
    print(
      inspectJson(state),
      inspectText(state, {
        ...(flags.under === undefined ? {} : { under: flags.under }),
        ...(flags.depth === undefined ? {} : { depth: flags.depth }),
        children: flags.children,
      }),
    );
    return 0;
  },
});

export const whyCommand = defineCommand({
  name: 'why',
  summary: 'Explain one node at a time: its position, layout relations, visibility and opacity chain.',
  usage: 'omni why <scene> <id> [--at <t>] [--export <name>] [--json]',
  details:
    "Answers \"why is this here, and why can or can't I see it\": the node's place in its parent and on the canvas, the layout relations that set it, and every ancestor's window, visible flag and opacity, root first.",
  args: [
    { name: 'scene', description: 'A scene module (.ts) or a JSON scene (.json).' },
    { name: 'id', description: 'A node id (see `omni inspect`).' },
  ],
  flags: { at: AT_FLAG, export: EXPORT_FLAG },
  examples: ['omni why scene.ts title --at 2'],
  run: async ({ args, flags, io, print }) => {
    const id = args[1] as string;
    const { scene, state } = await stateAt(args[0] as string, io.cwd, flags.at, flags.export);
    if (state.nodes[id] === undefined) {
      const near = closest(id, state.order);
      throw agentError(
        'OMNI_AGENT_UNKNOWN_NODE',
        `The scene has no node "${id}".${near === undefined ? '' : ` Did you mean "${near}"?`}`,
        {
          details: { ids: state.order },
        },
      );
    }
    const report = whyReport(state, id, scene.ir);
    print(report, whyText(report));
    return 0;
  },
});
