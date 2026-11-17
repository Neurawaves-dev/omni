/** `omni stills`: PNG key frames of a scene at the times you name. */
import { join, resolve } from 'node:path';
import { createFrameRenderer, frameHash, loadCanvasKit } from '@omni/render';
import { agentError } from '../errors.ts';
import { encodePng, rgbaImage, shown, writeFileDeep } from '../frames.ts';
import { defineCommand } from '../framework/types.ts';
import { type LoadedScene, requireScene } from '../scene-source.ts';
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
  options: { width?: number } = {},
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
      const path = join(dir, `${scene.ir.id}-${String(frame).padStart(5, '0')}.png`);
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

export const stillsCommand = defineCommand({
  name: 'stills',
  summary: 'Draw PNG key frames of a scene at the given times.',
  usage: 'omni stills <scene> --at <t,...> [-o <dir>] [--width <px>] [--json]',
  details:
    'Writes <dir>/<scene id>-<frame>.png for each time, from the same drawing code as a render. Look at the files, or compare their hashes between runs.',
  args: [{ name: 'scene', description: 'A scene module (.ts) or a JSON scene (.json).' }],
  flags: {
    at: { type: 'list', required: true, value: 't,t,...', description: 'Times in seconds, separated by commas.' },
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
  examples: ['omni stills scene.ts --at 0,1.5,3', 'omni stills scene.json --at 2 --width 640 -o out/look'],
  run: async ({ args, flags, io, print }) => {
    const times = parseTimes(flags.at);
    const scene = await requireScene(
      args[0] as string,
      io.cwd,
      flags.export === undefined ? {} : { exportName: flags.export },
    );
    const dir = resolve(io.cwd, flags.output);
    const stills = await renderStills(scene, times, dir, flags.width === undefined ? {} : { width: flags.width });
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
