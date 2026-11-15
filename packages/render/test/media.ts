/** Test helpers for encoded media: generated WAV audio, ffprobe and frame decoding. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcess } from '../src/index.ts';

const SCRATCH_ROOT = fileURLToPath(new URL('../../../out/test-render/', import.meta.url));

/** A fresh directory under out/test-render/ (git-ignored), removed by cleanup(). */
export function tempDir(name: string): { dir: string; cleanup: () => void } {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  const dir = mkdtempSync(join(SCRATCH_ROOT, `${name}-`));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** 16-bit mono PCM WAV: a sine tone. */
export function sineWav(seconds: number, rate = 48_000, frequency = 440): Uint8Array {
  const samples = Math.round(seconds * rate);
  const data = samples * 2;
  const buffer = new ArrayBuffer(44 + data);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + data, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, data, true);
  for (let i = 0; i < samples; i++) {
    view.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * frequency * i) / rate) * 12_000), true);
  }
  return new Uint8Array(buffer);
}

export type Probe = {
  streams: {
    codec_type: string;
    codec_name: string;
    codec_tag_string?: string;
    profile?: string;
    pix_fmt?: string;
    width?: number;
    height?: number;
    nb_read_frames?: string;
    color_space?: string;
    color_primaries?: string;
    color_transfer?: string;
    duration?: string;
    sample_rate?: string;
  }[];
  format: { duration?: string; format_name: string };
};

export async function probe(file: string): Promise<Probe> {
  const result = await runProcess('ffprobe', [
    '-v',
    'error',
    '-count_frames',
    '-show_streams',
    '-show_format',
    '-of',
    'json',
    file,
  ]);
  if (result.code !== 0) throw new Error(`ffprobe failed: ${result.stderr}`);
  return JSON.parse(result.stdout.toString('utf8')) as Probe;
}

/** Decode a video to RGBA frames. `decoder` forces a decoder (libvpx-vp9 reads VP9 alpha). */
export async function decodeFrames(
  file: string,
  width: number,
  height: number,
  decoder?: string,
): Promise<Uint8Array[]> {
  const result = await runProcess('ffmpeg', [
    '-v',
    'error',
    ...(decoder === undefined ? [] : ['-c:v', decoder]),
    '-i',
    file,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    'pipe:1',
  ]);
  if (result.code !== 0) throw new Error(`decode failed: ${result.stderr}`);
  const size = width * height * 4;
  const frames: Uint8Array[] = [];
  for (let offset = 0; offset + size <= result.stdout.length; offset += size) {
    frames.push(new Uint8Array(result.stdout.subarray(offset, offset + size)));
  }
  return frames;
}

export async function decodedHashes(file: string, width: number, height: number): Promise<string[]> {
  return streamFrameHashes(file, width * height * 4);
}

/** SHA-256 of every decoded RGBA frame, streamed so long videos never sit in memory. */
export function streamFrameHashes(file: string, frameBytes: number, decoder?: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', [
      '-v',
      'error',
      ...(decoder === undefined ? [] : ['-c:v', decoder]),
      '-i',
      file,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      'pipe:1',
    ]);
    const hashes: string[] = [];
    let hash = createHash('sha256');
    let filled = 0;
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.stdout.on('data', (chunk: Buffer) => {
      let offset = 0;
      while (offset < chunk.length) {
        const take = Math.min(frameBytes - filled, chunk.length - offset);
        hash.update(chunk.subarray(offset, offset + take));
        filled += take;
        offset += take;
        if (filled === frameBytes) {
          hashes.push(hash.digest('hex'));
          hash = createHash('sha256');
          filled = 0;
        }
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(`decode failed: ${stderr}`));
      else if (filled !== 0) reject(new Error(`decoded ${filled} stray bytes after ${hashes.length} frames`));
      else resolve(hashes);
    });
  });
}

/** Frame times (pts in seconds) of the first video stream. */
export async function frameTimes(file: string): Promise<number[]> {
  const result = await runProcess('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'frame=pts_time',
    '-of',
    'csv=p=0',
    file,
  ]);
  return result.stdout
    .toString('utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => Number(line.split(',')[0]));
}
