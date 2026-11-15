/**
 * Finding ffmpeg, listing its encoders and running it as an external process.
 * ffmpeg is never linked or bundled: Omni only spawns the binary it finds.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { renderError } from '../errors.ts';

export type FfmpegInfo = {
  /** The command or path used to spawn ffmpeg. */
  path: string;
  /** The ffprobe next to it (or on PATH). */
  ffprobe: string;
  /** For example "n9.0.1" or "8.1". */
  version: string;
  /** Names of every encoder `ffmpeg -encoders` lists. */
  encoders: ReadonlySet<string>;
};

export type RunResult = { code: number | null; stdout: Buffer; stderr: string };

/** Run a process to completion, optionally feeding stdin. Spawn failures reject with OMNI_RENDER_FFMPEG_MISSING. */
export function run(command: string, args: readonly string[], input?: Uint8Array): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (cause) => {
      reject(
        renderError('OMNI_RENDER_FFMPEG_MISSING', `Could not run ${command}: ${(cause as Error).message}`, { cause }),
      );
    });
    child.stdin.on('error', () => {
      // The process may exit before reading all input (a failed trial); its exit code reports that.
    });
    child.on('close', (code) => {
      resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') });
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

/** Parse the encoder names out of `ffmpeg -encoders` output. */
export function parseEncoders(text: string): Set<string> {
  const names = new Set<string>();
  let started = false;
  for (const line of text.split('\n')) {
    if (!started) {
      if (/^\s*-{3,}\s*$/.test(line)) started = true;
      continue;
    }
    const match = /^\s*[VAS][F.][S.][X.][B.][D.]\s+(\S+)/.exec(line);
    if (match !== null) names.add(match[1] as string);
  }
  return names;
}

const cache = new Map<string, Promise<FfmpegInfo>>();

/**
 * Locate ffmpeg: an explicit path, then OMNI_FFMPEG, then `ffmpeg` on PATH.
 * The result (version and encoder list) is cached per path.
 */
export function findFfmpeg(explicit?: string): Promise<FfmpegInfo> {
  const path = explicit ?? process.env.OMNI_FFMPEG ?? 'ffmpeg';
  let found = cache.get(path);
  if (found === undefined) {
    found = probe(path);
    found.catch(() => cache.delete(path));
    cache.set(path, found);
  }
  return found;
}

async function probe(path: string): Promise<FfmpegInfo> {
  const version = await run(path, ['-hide_banner', '-version']);
  if (version.code !== 0) {
    throw renderError('OMNI_RENDER_FFMPEG_MISSING', `${path} -version exited with code ${version.code}.`);
  }
  const head = version.stdout.toString('utf8').split('\n')[0] ?? '';
  const encoders = await run(path, ['-hide_banner', '-encoders']);
  const sibling = path.includes('/') ? join(dirname(path), 'ffprobe') : 'ffprobe';
  return {
    path,
    ffprobe: path.includes('/') && !existsSync(sibling) ? 'ffprobe' : sibling,
    version: /ffmpeg version (\S+)/.exec(head)?.[1] ?? 'unknown',
    encoders: parseEncoders(encoders.stdout.toString('utf8')),
  };
}

/** ffmpeg's peak resident memory from `-benchmark` output, in bytes, or null. */
export function parseMaxRss(stderr: string): number | null {
  const match = /bench: maxrss=(\d+)\s*(KiB|kB|KB)/.exec(stderr);
  return match === null ? null : Number(match[1]) * 1024;
}

/** The error and warning lines of `-loglevel level+info` output, without the info chatter. */
export function ffmpegMessages(stderr: string, max = 20): string {
  const lines = stderr
    .split('\n')
    .filter((line) => /^\[(fatal|error|warning|panic)\]/.test(line) || (!line.startsWith('[') && line.trim() !== ''));
  return lines.slice(-max).join('\n');
}
