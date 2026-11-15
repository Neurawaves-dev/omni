/** Golden values of the speech reference scene, English and Arabic: frame hashes plus the BLAKE3 of each float32 mix. */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mixComposition, mixHash } from '@omni/audio';
import { loadAudioAssets } from '@omni/audio/node';
import type { Composition } from '@omni/core';
import { type environment, goldenPath, hashFrames } from './golden.ts';

export const SPINE = fileURLToPath(new URL('../spine/', import.meta.url));

/** Frames that catch each cue: the dot, the line drawing, the triangle's span, the square, the title, the end. */
export const NARRATION_FRAMES = [0, 90, 150, 215, 270, 300, 359];

export type SceneGolden = {
  frames: Record<string, string>;
  audio: { blake3: string; frames: number; integrated: number; truePeak: number };
};

export type NarrationGolden = {
  scene: string;
  recordedWith: ReturnType<typeof environment>;
  en: SceneGolden;
  ar: SceneGolden;
};

/** Mix a scene's audio graph the way `omni render` does. */
export async function mixScene(scene: Composition) {
  const assets = await loadAudioAssets(scene, { baseDir: SPINE });
  return mixComposition(scene, { assets });
}

export async function sceneGolden(scene: Composition): Promise<SceneGolden> {
  const report = await mixScene(scene);
  return {
    frames: await hashFrames(scene, NARRATION_FRAMES, SPINE),
    audio: {
      blake3: mixHash(report.audio),
      frames: report.frames,
      integrated: Math.round((report.loudness?.integrated ?? 0) * 1000) / 1000,
      truePeak: Math.round((report.loudness?.truePeak ?? 0) * 1000) / 1000,
    },
  };
}

export function readNarrationGolden(): NarrationGolden {
  return JSON.parse(readFileSync(goldenPath('spine-narration'), 'utf8')) as NarrationGolden;
}

export function writeNarrationGolden(golden: NarrationGolden): void {
  writeFileSync(goldenPath('spine-narration'), `${JSON.stringify(golden, null, 2)}\n`);
}
