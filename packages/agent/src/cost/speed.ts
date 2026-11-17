/**
 * The render speed measured on this machine, for the cost preview: wall
 * milliseconds per frame per megapixel, by worker count, in
 * `<project>/.omni/speed.json`. It is a measurement, not a cache: nothing is
 * read back as output. Short renders are not recorded, because start-up
 * (CanvasKit, ffmpeg) would make the speed look slower than it is.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Speeds } from './estimate.ts';

/** Renders under this many frames are not recorded. */
export const MIN_FRAMES_TO_MEASURE = 60;

export const speedFile = (cwd: string): string => join(cwd, '.omni', 'speed.json');

/** The recorded speeds, or none when the file is missing or unreadable. */
export function readSpeeds(cwd: string): Speeds {
  const file = speedFile(cwd);
  if (!existsSync(file)) return {};
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (value === null || typeof value !== 'object') return {};
    return Object.fromEntries(
      Object.entries(value).filter(([k, v]) => /^\d+$/.test(k) && typeof v === 'number' && Number.isFinite(v) && v > 0),
    ) as Speeds;
  } catch {
    return {};
  }
}

/** Record a finished render's speed for its worker count. */
export async function recordSpeed(
  cwd: string,
  render: { frames: number; width: number; height: number; workers: number; wallMs: number },
): Promise<void> {
  if (render.frames < MIN_FRAMES_TO_MEASURE) return;
  const perMegapixel = render.wallMs / render.frames / ((render.width * render.height) / 1_000_000);
  if (!Number.isFinite(perMegapixel) || perMegapixel <= 0) return;
  const file = speedFile(cwd);
  const next = { ...readSpeeds(cwd), [String(render.workers)]: Math.round(perMegapixel * 10) / 10 };
  await mkdir(join(cwd, '.omni'), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`);
  await rename(tmp, file);
}
