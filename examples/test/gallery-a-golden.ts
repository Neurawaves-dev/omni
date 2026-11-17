/** The examples of gallery batch A (T34a) and the three frames of each whose hashes are committed. */
import { fileURLToPath } from 'node:url';
import type { Composition } from '@omni/core';

export type GalleryExample = {
  name: string;
  width: number;
  height: number;
  /** Duration in seconds, as the scene sets it. */
  seconds: number;
  /** Three frames that catch the piece mid-flight, and its end. */
  frames: [number, number, number];
  /** The cue script is narrated by the fake voice; `assets/narration.*` are committed. */
  narrated: boolean;
  /** `scene.json` is committed beside the scene. */
  json: boolean;
  load: () => Promise<Composition>;
};

export const GALLERY_A: GalleryExample[] = [
  {
    name: 'quadratic',
    width: 1920,
    height: 1080,
    seconds: 39,
    frames: [188, 600, 1050],
    narrated: true,
    json: false,
    load: async () => (await import('../gallery/quadratic/scene.ts')).default,
  },
  {
    name: 'triangle-ar',
    width: 1920,
    height: 1080,
    seconds: 33,
    frames: [270, 540, 960],
    narrated: true,
    json: false,
    load: async () => (await import('../gallery/triangle-ar/scene.ts')).default,
  },
  {
    name: 'kinetic-title',
    width: 1920,
    height: 1080,
    seconds: 16,
    frames: [60, 255, 465],
    narrated: false,
    json: true,
    load: async () => (await import('../gallery/kinetic-title/scene.ts')).default,
  },
  {
    name: 'vertical-short',
    width: 1080,
    height: 1920,
    seconds: 21,
    frames: [135, 330, 585],
    narrated: true,
    json: true,
    load: async () => (await import('../gallery/vertical-short/scene.ts')).default,
  },
];

/** The folder of an example: where its assets resolve from. */
export const galleryDir = (name: string): string => fileURLToPath(new URL(`../gallery/${name}/`, import.meta.url));

/** The golden file of an example in `test/golden/`. */
export const galleryGolden = (name: string): string => `gallery-${name}`;
