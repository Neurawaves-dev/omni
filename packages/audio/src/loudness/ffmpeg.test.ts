/**
 * Our meter against ffmpeg's ebur128 filter (an independent BS.1770
 * implementation) on three signals: a 1 kHz sine at -20 dBFS, seeded pink
 * noise and a mixed synth track. Integrated loudness must agree within
 * 0.5 LU and true peak within 0.3 dB.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { db, pinkNoise, sine } from '../../test/helpers.ts';
import { synthTrack } from '../../test/signals.ts';
import type { AudioData } from '../buffer.ts';
import { encodeWav } from '../wav.ts';
import { measureLoudness } from './meter.ts';

const OUT = fileURLToPath(new URL('../../../../out/test-audio/ffmpeg/', import.meta.url));
mkdirSync(OUT, { recursive: true });
afterAll(() => rmSync(OUT, { recursive: true, force: true }));

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** ffmpeg's integrated loudness (LUFS) and true peak (dBTP), from the filter's frame metadata (3 decimals). */
function ffmpegLoudness(file: string): { integrated: number; truePeak: number; range: number } {
  const text = execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      file,
      '-af',
      'ebur128=peak=true:metadata=1,ametadata=mode=print:file=-',
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 },
  );
  const last = (key: string): number => {
    const matches = [...text.matchAll(new RegExp(`lavfi\\.r128\\.${key}=(-?[0-9.]+)`, 'g'))];
    const value = matches[matches.length - 1]?.[1];
    if (value === undefined) throw new Error(`ffmpeg printed no lavfi.r128.${key}`);
    return Number(value);
  };
  return { integrated: last('I'), truePeak: db(last('true_peak')), range: last('LRA') };
}

const SIGNALS: [string, () => AudioData][] = [
  ['1 kHz sine at -20 dBFS', () => sine({ dbfs: -20, seconds: 10 })],
  ['seeded pink noise', () => pinkNoise({ seed: 7, seconds: 10, gainDb: -6 })],
  ['mixed synth track', () => synthTrack()],
];

describe.skipIf(!hasFfmpeg())('loudness agrees with ffmpeg ebur128', () => {
  for (const [name, make] of SIGNALS) {
    it(`${name}: integrated within 0.5 LU, true peak within 0.3 dB`, () => {
      const data = make();
      const file = join(OUT, `${name.replace(/[^a-z0-9]+/gi, '-')}.wav`);
      writeFileSync(file, encodeWav(data, { format: 'f32' }));
      const ours = measureLoudness(data);
      const theirs = ffmpegLoudness(file);
      console.log(
        `${name}: ours I ${ours.integrated.toFixed(3)} LUFS, TP ${ours.truePeak.toFixed(3)} dBTP, LRA ${ours.range.toFixed(2)}; ` +
          `ffmpeg I ${theirs.integrated.toFixed(3)} LUFS, TP ${theirs.truePeak.toFixed(3)} dBTP, LRA ${theirs.range.toFixed(2)}`,
      );
      expect(Math.abs(ours.integrated - theirs.integrated)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(ours.truePeak - theirs.truePeak)).toBeLessThanOrEqual(0.3);
    });
  }
});
