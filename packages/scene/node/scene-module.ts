/**
 * A composition module for render workers: `moduleSource(SCENE_MODULE_URL,
 * { scene: '/abs/scene.json' })` makes every worker load and compile the same
 * scene file, with the expression language, text, layout and captions
 * installed in that worker.
 */
import type { Composition } from '@omni/core';
import { loadSceneComposition } from './index.ts';

export default function sceneModule(params: { scene?: unknown }): Promise<Composition> {
  if (typeof params?.scene !== 'string') throw new TypeError('scene-module needs params { scene: path }');
  return loadSceneComposition(params.scene);
}
