/** `omni sheet`: one PNG with many labeled frames of a video or a scene. */
import { existsSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { createFrameRenderer, findFfmpeg, loadCanvasKit, renderError, runProcess } from '@omni/render';
import { agentError } from '../errors.ts';
import { composeSheet, rgbaImage, type SheetCell, shown, writeFileDeep } from '../frames.ts';
import { defineCommand } from '../framework/types.ts';
import { requireScene } from '../scene-source.ts';
import { sampleFrames } from './check.ts';
import { EXPORT_FLAG } from './inspect.ts';
import { parseTimes } from './stills.ts';

const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.mkv', '.gif'];

export type SheetResult = {
  path: string;
  /** The source: a video or a scene file. */
  source: string;
  kind: 'video' | 'scene';
  cols: number;
  rows: number;
  /** The time of each cell, in reading order. */
  times: number[];
  width: number;
  height: number;
  bytes: number;
};

type CkImage = NonNullable<ReturnType<Awaited<ReturnType<typeof loadCanvasKit>>['MakeImage']>>;

async function sceneCells(
  file: string,
  cwd: string,
  pick: { at: number[] | undefined; count: number },
  exportName: string | undefined,
): Promise<{ cells: SheetCell[]; times: number[] }> {
  const scene = await requireScene(file, cwd, exportName === undefined ? {} : { exportName });
  const ck = await loadCanvasKit();
  const renderer = await createFrameRenderer(scene.ir, { assets: { baseDir: scene.baseDir } });
  try {
    const frames =
      pick.at === undefined
        ? sampleFrames(renderer.frameCount, pick.count)
        : pick.at.map((t) => {
            if (t > renderer.duration + 1e-9) {
              throw agentError(
                'OMNI_AGENT_BAD_TIME',
                `Time ${t} s is after the end of the scene (${renderer.duration} s).`,
              );
            }
            return renderer.frameAt(t);
          });
    const cells: SheetCell[] = [];
    const times: number[] = [];
    for (const frame of frames) {
      const t = renderer.timeOf(frame);
      cells.push({
        image: rgbaImage(ck, renderer.render(frame), renderer.width, renderer.height),
        label: `frame ${frame}  ·  ${t.toFixed(2)} s`,
      });
      times.push(t);
    }
    return { cells, times };
  } finally {
    renderer.dispose();
  }
}

async function videoCells(
  file: string,
  cwd: string,
  pick: { at: number[] | undefined; count: number },
): Promise<{ cells: SheetCell[]; times: number[] }> {
  const path = resolve(cwd, file);
  const ffmpeg = await findFfmpeg();
  const probe = await runProcess(ffmpeg.ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    path,
  ]);
  const duration = Number(probe.stdout.toString('utf8').trim());
  if (probe.code !== 0 || !Number.isFinite(duration) || duration <= 0) {
    throw renderError('OMNI_RENDER_ENCODE_FAILED', `ffprobe could not read the duration of ${file}.`, {
      details: { stderr: probe.stderr },
    });
  }
  const last = Math.max(0, duration - 0.04);
  const n = pick.count;
  const times = pick.at ?? Array.from({ length: n }, (_, i) => (n === 1 ? 0 : Math.min(last, (i * last) / (n - 1))));
  const ck = await loadCanvasKit();
  const cells: SheetCell[] = [];
  for (const t of times) {
    const frame = await runProcess(ffmpeg.path, [
      '-v',
      'error',
      '-ss',
      String(t),
      '-i',
      path,
      '-frames:v',
      '1',
      '-f',
      'image2pipe',
      '-c:v',
      'png',
      'pipe:1',
    ]);
    const image: CkImage | null =
      frame.code === 0 && frame.stdout.length > 0 ? ck.MakeImageFromEncoded(frame.stdout) : null;
    if (image === null) {
      throw renderError('OMNI_RENDER_ENCODE_FAILED', `ffmpeg could not read the frame at ${t} s of ${file}.`, {
        details: { stderr: frame.stderr },
      });
    }
    cells.push({ image, label: `${t.toFixed(2)} s` });
  }
  return { cells, times };
}

export async function makeSheet(
  file: string,
  cwd: string,
  options: { output: string; frames: number; at?: number[]; cols: number; width: number; exportName?: string },
): Promise<SheetResult> {
  const ext = extname(file).toLowerCase();
  const video = VIDEO_EXTENSIONS.includes(ext);
  if (video && !existsSync(resolve(cwd, file))) {
    throw agentError('OMNI_AGENT_BAD_SOURCE', `The file ${file} does not exist.`);
  }
  const pick = { at: options.at, count: options.frames };
  const { cells, times } = video
    ? await videoCells(file, cwd, pick)
    : await sceneCells(file, cwd, pick, options.exportName);
  try {
    const cols = Math.min(options.cols, cells.length);
    const png = await composeSheet(cells, cols, options.width);
    const path = resolve(cwd, options.output);
    await writeFileDeep(path, png);
    const first = cells[0] as SheetCell;
    return {
      path,
      source: file,
      kind: video ? 'video' : 'scene',
      cols,
      rows: Math.ceil(cells.length / cols),
      times,
      width: cols * options.width,
      height:
        Math.ceil(cells.length / cols) *
        (Math.round((options.width * first.image.height()) / first.image.width()) + 34),
      bytes: png.byteLength,
    };
  } finally {
    for (const cell of cells) cell.image.delete();
  }
}

export const sheetCommand = defineCommand({
  name: 'sheet',
  summary: 'Make one PNG of labeled frames from a video or a scene, to look at the whole piece at once.',
  usage: 'omni sheet <video|scene> [-o <file.png>] [--frames <n>] [--at <t,...>] [--cols <n>] [--width <px>] [--json]',
  details:
    'Frames are spread evenly over the piece unless --at names the times. Each cell is labeled with its frame and time. A video needs ffmpeg; a scene is drawn directly.',
  args: [{ name: 'video|scene', description: 'A video (.mp4 .mov .webm .gif) or a scene (.ts .json).' }],
  flags: {
    output: {
      type: 'string',
      short: 'o',
      value: 'file.png',
      default: 'out/sheet.png',
      description: 'The PNG to write.',
    },
    frames: { type: 'int', min: 1, max: 48, default: 9, value: 'n', description: 'How many frames, evenly spaced.' },
    at: { type: 'list', value: 't,t,...', description: 'Times in seconds instead of evenly spaced frames.' },
    cols: { type: 'int', min: 1, default: 3, value: 'n', description: 'Columns in the grid.' },
    width: { type: 'int', min: 64, default: 480, value: 'px', description: 'Width of each cell.' },
    export: EXPORT_FLAG,
  },
  examples: ['omni sheet out/scene.mp4 -o out/sheet.png', 'omni sheet scene.ts --at 0,1,2,3 --cols 2'],
  run: async ({ args, flags, io, print }) => {
    const result = await makeSheet(args[0] as string, io.cwd, {
      output: flags.output,
      frames: flags.frames,
      ...(flags.at === undefined ? {} : { at: parseTimes(flags.at) }),
      cols: flags.cols,
      width: flags.width,
      ...(flags.export === undefined ? {} : { exportName: flags.export }),
    });
    print(
      result,
      `${shown(io.cwd, result.path)}  ${result.times.length} frames in ${result.cols}x${result.rows}, ${result.width}x${result.height}\ntimes: ${result.times.map((t) => `${Math.round(t * 100) / 100}`).join(', ')}\n`,
    );
    return 0;
  },
});
