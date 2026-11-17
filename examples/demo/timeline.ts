/**
 * The film's clock, in one place: the scenes in order, the least time each needs, and where each one starts. A scene
 * is as long as its narration plus a short lead and tail, or its own minimum when the pictures need more (a typed
 * command, a held shot). The scenes, the audio mix, the captions file and the tests all read it, so nothing is
 * counted by hand twice. Plain Node and JSON only: it loads without CanvasKit.
 */
import { readFileSync } from 'node:fs';

export const FPS = 30;
/** Silence before a scene's voice starts, and after it ends, in seconds. */
export const LEAD = 0.35;
export const TAIL = 0.45;

/** The scenes in film order. `min` is the shortest the pictures allow, in seconds. */
export const UNITS = [
  { id: 's1-problem', min: 12.5 },
  { id: 's2a-code', min: 13.5 },
  { id: 's2b-gallery', min: 9.5 },
  { id: 's3-loop', min: 24.5 },
  { id: 's4a-studio', min: 12.5 },
  { id: 's4b-themes', min: 8.5 },
  { id: 's5a-lesson-en-start', min: 7.9 },
  { id: 's5b-lesson-en-visuals', min: 12.4 },
  { id: 's5c-lesson-en-end', min: 13.7 },
  { id: 's6a-lesson-ar', min: 8.4 },
  { id: 's6b-lesson-ar-end', min: 10.8 },
  { id: 's7-kiro', min: 21 },
  { id: 's8-close', min: 13 },
] as const;

export type UnitId = (typeof UNITS)[number]['id'];

type Narration = { duration: number; words: { text: string; start: number; end: number }[] };
const dataUrl = (path: string): URL => new URL(`./data/${path}`, import.meta.url);

/** A scene's narration data (words, cues, timings), read synchronously from the committed JSON. */
export const narrationData = (id: UnitId): Narration =>
  JSON.parse(readFileSync(dataUrl(`narration/${id}.json`), 'utf8')) as Narration;

const frames = (seconds: number): number => Math.ceil(seconds * FPS - 1e-9) / FPS;

/** The length of a scene, a whole number of frames. */
export function unitDuration(id: UnitId): number {
  const min = UNITS.find((u) => u.id === id)?.min ?? 0;
  return frames(Math.max(min, LEAD + narrationData(id).duration + TAIL));
}

/** Where each scene starts in the film, and the film's length. */
export function schedule(): { starts: Record<UnitId, number>; total: number } {
  const starts = {} as Record<UnitId, number>;
  let at = 0;
  for (const { id } of UNITS) {
    starts[id] = at;
    at += unitDuration(id);
  }
  return { starts, total: at };
}
