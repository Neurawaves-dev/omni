/**
 * @omni/scene/node: JSON scene files in Node. Importing it installs every
 * node type the engine ships so far (text, layout containers, captions), the
 * text and captions builders, and narration support; loadScene() reads a
 * scene file and the narration files it names, then compiles it.
 */
import '@omni/layout';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Composition, OmniError } from '@omni/core';
import { loadNarration } from '@omni/speech/node';
import { type TextInput, text } from '@omni/text';
import '../speech/index.ts';
import {
  type CompileOptions,
  type CompileResult,
  compileScene,
  parseSceneText,
  registerNodeBuilder,
  sceneError,
} from '../src/index.ts';

registerNodeBuilder({ type: 'text', build: (input) => text(input as TextInput) });

export type LoadedScene = CompileResult & {
  /** The scene file's folder: asset and narration paths are relative to it. */
  baseDir: string;
};

/** Read, parse and compile a scene file, loading the narration files under "narrations". Never throws for scene problems. */
export async function loadScene(file: string, options: Omit<CompileOptions, 'narrations'> = {}): Promise<LoadedScene> {
  const path = resolve(file);
  const baseDir = dirname(path);
  let source: string;
  try {
    source = await readFile(path, 'utf8');
  } catch (cause) {
    return {
      ok: false,
      baseDir,
      errors: [
        sceneError('OMNI_SCENE_NOT_JSON', `Could not read the scene file ${file}: ${(cause as Error).message}`, {
          path: '(file)',
        }),
      ],
    };
  }
  const parsed = parseSceneText(source);
  if (!parsed.ok) return { ...parsed, baseDir };
  const scene = parsed.scene as { narrations?: Record<string, { src?: unknown }> };
  const narrations: Record<string, unknown> = {};
  const errors: OmniError[] = [];
  if (
    scene !== null &&
    typeof scene === 'object' &&
    scene.narrations !== null &&
    typeof scene.narrations === 'object'
  ) {
    for (const [name, spec] of Object.entries(scene.narrations)) {
      if (typeof spec?.src !== 'string') continue;
      try {
        narrations[name] = await loadNarration(resolve(baseDir, spec.src));
      } catch (error) {
        errors.push(
          sceneError(
            'OMNI_SCENE_NARRATION',
            `Could not load narration "${name}" from ${spec.src}: ${(error as Error).message}`,
            {
              path: `narrations.${name}.src`,
              hint: 'Write it with omni voice script.txt -o vo.wav, which saves vo.json next to the WAV.',
            },
          ),
        );
      }
    }
  }
  const result = compileScene(scene, { ...options, narrations });
  if (errors.length === 0) return { ...result, baseDir };
  const rest = result.ok
    ? []
    : result.errors.filter((e) => !(e.code === 'OMNI_SCENE_NARRATION' && /is not loaded/.test(e.message)));
  return { ok: false, baseDir, errors: [...errors, ...rest] };
}

/** Load a scene file or throw its first problem, with every problem in details.issues. */
export async function loadSceneComposition(file: string): Promise<Composition> {
  const result = await loadScene(file);
  if (result.ok) return result.ir;
  const first = result.errors[0] as OmniError;
  const more = result.errors.length - 1;
  throw new OmniError(
    first.code,
    more === 0 ? first.message : `${first.message} (and ${more} more; see details.issues)`,
    {
      ...(first.path === undefined ? {} : { path: first.path }),
      hint: first.hint,
      details: { ...(first.details ?? {}), issues: result.errors.map((e) => e.toJSON()) },
    },
  );
}

/** A scene file is a JSON scene when its name ends in .json. */
export const isSceneFile = (file: string): boolean => file.toLowerCase().endsWith('.json');

/** The module render workers import to load a scene file: its default export takes { scene: path }. */
export const SCENE_MODULE_URL = new URL('./scene-module.ts', import.meta.url).href;
export const SCENE_MODULE_PATH = fileURLToPath(SCENE_MODULE_URL);
