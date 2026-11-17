/**
 * The resolved state of a scene at one time, for the command line. Text layout
 * needs the Node font source ready; everything else is resolve.ts, which the
 * studio's browser inspector shares.
 */
import type { Composition } from '@omni/core';
import { textReady } from '@omni/text';
import { resolveSceneState, type SceneState } from './resolve.ts';

export type { NodeState, SceneState } from './resolve.ts';

/** Evaluate the scene at time `t` (seconds) and collect the resolved state of every node. */
export async function sceneState(ir: Composition, t: number): Promise<SceneState> {
  await textReady();
  return resolveSceneState(ir, t);
}
