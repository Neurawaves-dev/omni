/** Golden values of the sound reference scene: frame hashes plus the BLAKE3 of its float32 mix. */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mixComposition, mixHash } from '@omni/audio';
import { loadAudioAssets } from '@omni/audio/node';
import type { Composition } from '@omni/core';
import { environment, GOLDEN_FRAMES, goldenPath, hashFrames } from './golden.ts';

export const SOUND_SPINE = fileURLToPath(new URL('../spine/', import.meta.url));

export type SoundGolden = {
  scene: string;
  recordedWith: ReturnType<typeof environment>;
  frames: Record<string, string>;
  audio: {
    /** BLAKE3 of the mix as interleaved float32 little-endian samples (L0 R0 L1 R1 ...). */
    blake3: string;
    frames: number;
    sampleRate: number;
    channels: number;
    integrated: number;
    truePeak: number;
  };
};

/** Mix the scene's audio graph the way `omni render` does. */
export async function mixScene(scene: Composition) {
  const assets = await loadAudioAssets(scene, { baseDir: SOUND_SPINE });
  return mixComposition(scene, { assets });
}

export async function soundGolden(scene: Composition): Promise<SoundGolden> {
  const report = await mixScene(scene);
  return {
    scene: scene.id,
    recordedWith: environment(),
    frames: await hashFrames(scene, GOLDEN_FRAMES, SOUND_SPINE),
    audio: {
      blake3: mixHash(report.audio),
      frames: report.frames,
      sampleRate: report.sampleRate,
      channels: report.audio.channels.length,
      integrated: Math.round((report.loudness?.integrated ?? 0) * 1000) / 1000,
      truePeak: Math.round((report.loudness?.truePeak ?? 0) * 1000) / 1000,
    },
  };
}

export function readSoundGolden(): SoundGolden {
  return JSON.parse(readFileSync(goldenPath('spine-sound'), 'utf8')) as SoundGolden;
}

export function writeSoundGolden(golden: SoundGolden): void {
  writeFileSync(goldenPath('spine-sound'), `${JSON.stringify(golden, null, 2)}\n`);
}
