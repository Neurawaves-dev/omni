/** `omni stills`: PNG key frames of a scene at the times you name. */
import { dirname, join, resolve } from 'node:path';
import type { OmniError } from '@omni/core';
import { createFrameRenderer, frameHash, loadCanvasKit } from '@omni/render';
import { AGENT_ERRORS, agentError } from '../errors.ts';
import { encodePng, rgbaImage, shown, writeFileDeep } from '../frames.ts';
import { defineCommand, UsageError } from '../framework/types.ts';
import { type LoadedScene, requireScene } from '../scene-source.ts';
import { readStoryboard } from '../storyboard/read.ts';
import { EXPORT_FLAG } from './inspect.ts';

export type Still = {
  /** The time asked for, and the frame drawn: the last frame starting at or before it. */
  t: number;
  frame: number;
  path: string;
  width: number;
  height: number;
  bytes: number;
  /** SHA-256 of the frame's RGBA pixels at full size (the same hash `omni render --hashes` prints). */
  hash: string;
};

/** Read a comma-separated list of seconds. Throws OMNI_AGENT_BAD_TIME. */
export function parseTimes(list: readonly string[], what = '--at'): number[] {
  if (list.length === 0) throw agentError('OMNI_AGENT_BAD_TIME', `${what} needs at least one time in seconds.`);
  return list.map((raw) => {
    const t = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(t) || t < 0) {
      throw agentError('OMNI_AGENT_BAD_TIME', `${what}: "${raw}" is not a time in seconds (0 or more).`);
    }
    return t;
  });
}

/** Draw the frames at `times` into `dir` as PNG files named `<scene id>-<frame>.png`. */
export async function renderStills(
  scene: LoadedScene,
  times: readonly number[],
  dir: string,
  options: { width?: number; name?: string } = {},
): Promise<Still[]> {
  const ck = await loadCanvasKit();
  const renderer = await createFrameRenderer(scene.ir, { assets: { baseDir: scene.baseDir } });
  try {
    const stills: Still[] = [];
    for (const t of times) {
      if (t > renderer.duration + 1e-9) {
        throw agentError('OMNI_AGENT_BAD_TIME', `Time ${t} s is after the end of the scene (${renderer.duration} s).`);
      }
      const frame = renderer.frameAt(t);
      const rgba = renderer.render(frame);
      const hash = frameHash(rgba);
      const image = rgbaImage(ck, rgba, renderer.width, renderer.height);
      const png = encodePng(ck, image, options.width);
      image.delete();
      const path = join(dir, `${options.name ?? scene.ir.id}-${String(frame).padStart(5, '0')}.png`);
      await writeFileDeep(path, png);
      const scale = options.width === undefined ? 1 : Math.min(1, options.width / renderer.width);
      stills.push({
        t,
        frame,
        path,
        width: Math.round(renderer.width * scale),
        height: Math.round(renderer.height * scale),
        bytes: png.byteLength,
        hash,
      });
    }
    return stills;
  } finally {
    renderer.dispose();
  }
}

export type StoryboardStill = Still & { id: string; scene: string };

export type StoryboardStills = {
  storyboard: string;
  stills: StoryboardStill[];
  /** Scenes with no `scene` module: nothing to draw yet. */
  skipped: { id: string; reason: string }[];
  /** Scenes whose module would not load or draw. */
  failed: { id: string; scene: string; error: { code: string; message: string; hint: string } }[];
};

/** One key frame per storyboard scene that names a scene module, at `keyAt` or half its duration. */
export async function renderStoryboardStills(
  file: string,
  cwd: string,
  dir: string,
  options: { width?: number } = {},
): Promise<StoryboardStills> {
  const { path, storyboard } = readStoryboard(file, cwd);
  const folder = dirname(path);
  const result: StoryboardStills = { storyboard: path, stills: [], skipped: [], failed: [] };
  for (const entry of storyboard.scenes) {
    if (entry.scene === undefined) {
      result.skipped.push({ id: entry.id, reason: 'names no scene module (add "scene": "path/to/scene.ts")' });
      continue;
    }
    try {
      const scene = await requireScene(entry.scene, folder);
      const seconds = (scene.ir.durationFrames * scene.ir.fps.den) / scene.ir.fps.num;
      const t = Math.min(entry.keyAt ?? entry.duration / 2, seconds);
      const [still] = await renderStills(scene, [t], dir, { name: entry.id, ...options });
      result.stills.push({ ...(still as Still), id: entry.id, scene: entry.scene });
    } catch (error) {
      const e = error as OmniError;
      const code = typeof e.code === 'string' ? e.code : 'OMNI_AGENT_INTERNAL';
      result.failed.push({
        id: entry.id,
        scene: entry.scene,
        error: { code, message: e.message, hint: e.hint ?? AGENT_ERRORS.OMNI_AGENT_INTERNAL.hint },
      });
    }
  }
  return result;
}

export const stillsCommand = defineCommand({
  name: 'stills',
  summary: 'Draw PNG key frames of a scene at the given times, or one per storyboard scene.',
  usage:
    'omni stills <scene> --at <t,...> [-o <dir>] [--width <px>] | omni stills --storyboard <storyboard.json> [--json]',
  details:
    'Writes <dir>/<scene id>-<frame>.png for each time, from the same drawing code as a render. Look at the files, or compare their hashes between runs.\nWith --storyboard it draws one key frame for every storyboard scene that names a scene module (`scene`), at its `keyAt` or half its duration, as <dir>/<storyboard scene id>-<frame>.png. Scenes with no module are listed as skipped; a module that fails is listed with its error and the exit code is 1.',
  args: [{ name: 'scene', description: 'A scene module (.ts) or a JSON scene (.json).', optional: true }],
  flags: {
    at: { type: 'list', value: 't,t,...', description: 'Times in seconds, separated by commas (with a scene).' },
    storyboard: {
      type: 'string',
      value: 'file',
      description: 'Draw a key frame of every scene of this storyboard that names a scene module.',
    },
    output: {
      type: 'string',
      short: 'o',
      value: 'dir',
      default: 'out/stills',
      description: 'Folder for the PNG files.',
    },
    width: {
      type: 'int',
      min: 16,
      value: 'px',
      description: 'Scale the PNGs down to this width (default: full size).',
    },
    export: EXPORT_FLAG,
  },
  examples: [
    'omni stills scene.ts --at 0,1.5,3',
    'omni stills scene.json --at 2 --width 640 -o out/look',
    'omni stills --storyboard storyboard.json --width 640',
  ],
  run: async ({ args, flags, io, print }) => {
    const dir = resolve(io.cwd, flags.output);
    const width = flags.width === undefined ? {} : { width: flags.width };
    if (flags.storyboard !== undefined) {
      if (args.length > 0 || flags.at !== undefined) {
        throw new UsageError('Give --storyboard alone, or a scene with --at, not both.', 'stills');
      }
      const result = await renderStoryboardStills(flags.storyboard, io.cwd, dir, width);
      const lines = [
        ...result.stills.map(
          (s) =>
            `${shown(io.cwd, s.path)}  ${s.id}: t=${s.t} s, frame ${s.frame}, ${s.width}x${s.height}, hash ${s.hash.slice(0, 12)}`,
        ),
        ...result.skipped.map((s) => `skipped ${s.id}: ${s.reason}`),
        ...result.failed.map((f) => `failed ${f.id} (${f.scene}): error ${f.error.code}: ${f.error.message}`),
      ];
      print(result, `${lines.join('\n')}\n`);
      return result.failed.length === 0 ? 0 : 1;
    }
    if (args.length === 0) throw new UsageError('Missing <scene>, or give --storyboard <file>.', 'stills');
    if (flags.at === undefined) throw new UsageError('Missing --at <t,t,...>.', 'stills');
    const times = parseTimes(flags.at);
    const scene = await requireScene(
      args[0] as string,
      io.cwd,
      flags.export === undefined ? {} : { exportName: flags.export },
    );
    const stills = await renderStills(scene, times, dir, width);
    const text = stills
      .map(
        (s) =>
          `${shown(io.cwd, s.path)}  t=${s.t} s, frame ${s.frame}, ${s.width}x${s.height}, hash ${s.hash.slice(0, 12)}`,
      )
      .join('\n');
    print({ stills }, `${text}\n`);
    return 0;
  },
});
