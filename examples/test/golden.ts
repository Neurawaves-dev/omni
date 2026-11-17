/** Golden frame hashes for reference scenes: how they are computed and stored. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Composition } from '@omni/core';
import { createFrameRenderer, frameHash } from '@omni/render';

export type Golden = {
  scene: string;
  /** What the hashes were recorded with. Frames are byte-identical only for the same versions and JS engine. */
  recordedWith: { node: string; v8: string; canvaskit: string };
  /** SHA-256 of the unpremultiplied RGBA bytes of each frame, by frame index. */
  frames: Record<string, string>;
};

export const GOLDEN_FRAMES = [0, 75, 150, 299];

/** Frames of spine/type that catch every effect mid-flight: words, the Arabic mask, the mixed line, the fit card, the curve. */
export const TYPE_FRAMES = [0, 45, 75, 130, 165, 239];

/** Frames of spine/layout (both formats): empty, the title revealing, bars growing, captions switching, the end. */
export const LAYOUT_FRAMES = [0, 30, 60, 90, 179];

/**
 * Frames of spine/vector: the morph endpoints (0 and 60, the source paths exactly) and its midpoint, the wipe,
 * the mask reveal with the Lottie clip, the star reveal, the regional LUT sweep, the end.
 */
export const VECTOR_FRAMES = [0, 30, 60, 114, 135, 213, 255, 299];

/**
 * Frames of spine/math: the empty start, the middle of each of the four term morphs (46, 115, 185, 253), the
 * construction building with the tangent setting off (80), the apex sliding and the folium deforming (300), the end.
 */
export const MATH_FRAMES = [0, 46, 80, 115, 185, 253, 300, 359];

/** Frames of spine/themes: the empty start, the title and card entering (30, 60), and the settled still the gallery shows (100). */
export const THEME_FRAMES = [0, 30, 60, 100];

/** The two themes whose gallery scene has golden hashes. */
export const GOLDEN_THEMES = ['clay', 'terminal'] as const;

export function goldenPath(name: string): string {
  return fileURLToPath(new URL(`./golden/${name}.json`, import.meta.url));
}

export function readGolden(name: string): Golden {
  return JSON.parse(readFileSync(goldenPath(name), 'utf8')) as Golden;
}

export function environment(): Golden['recordedWith'] {
  const require = createRequire(import.meta.url);
  const renderPkg = require.resolve('@omni/render/package.json');
  const ck = createRequire(renderPkg)('canvaskit-wasm/package.json') as { version: string };
  return { node: process.version, v8: process.versions.v8, canvaskit: ck.version };
}

/** Hash the given frames of a scene with a fresh renderer, in the given order. */
export async function hashFrames(
  scene: Composition,
  frames: readonly number[],
  baseDir: string,
): Promise<Record<string, string>> {
  const renderer = await createFrameRenderer(scene, { assets: { baseDir } });
  try {
    const out: Record<string, string> = {};
    for (const frame of frames) out[String(frame)] = frameHash(renderer.render(frame));
    return out;
  } finally {
    renderer.dispose();
  }
}

export function writeGolden(name: string, frames: Record<string, string>): void {
  const sorted = Object.fromEntries(Object.entries(frames).sort(([a], [b]) => Number(a) - Number(b)));
  const golden: Golden = { scene: name, recordedWith: environment(), frames: sorted };
  writeFileSync(goldenPath(name), `${JSON.stringify(golden, null, 2)}\n`);
}
