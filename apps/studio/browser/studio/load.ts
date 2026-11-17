/**
 * Opening a scene: fetch a JSON scene and compile it (with the theme the person picked written into it), or build
 * the gallery scene in code. What comes back is the composition, where its relative files (the image a scene names)
 * are fetched from, and the anchors the timeline marks.
 */
import type { Composition } from '@omni/core';
import { compileScene } from '@omni/scene';
import { findTheme } from '@omni/themes';
import type { SceneEntry } from './catalog.ts';
import { ensureEngine, ensureFonts, themeFamilies } from './engine.ts';
import { type Marker, markersOf } from './markers.ts';

export type LoadedScene = {
  entry: SceneEntry;
  ir: Composition;
  /** Where the scene's relative files resolve from. */
  baseUrl: string;
  /** The theme it wears: the one asked for, or the scene's own, or null. */
  theme: string | null;
  markers: Marker[];
};

/** A scene that did not open, in words for the page: what failed, and what to try. */
export class SceneProblem extends Error {
  readonly title: string;
  constructor(title: string, body: string) {
    super(body);
    this.name = 'SceneProblem';
    this.title = title;
  }
}

const cache = new Map<string, unknown>();

async function fetchJson(url: string): Promise<unknown> {
  if (cache.has(url)) return cache.get(url);
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin' });
  } catch {
    throw new SceneProblem('The scene did not load', 'Check your connection and try again.');
  }
  if (!response.ok) throw new SceneProblem('The scene did not load', `The studio answered ${response.status} for it.`);
  const json = (await response.json().catch(() => {
    throw new SceneProblem('The scene did not load', 'The file is not valid JSON.');
  })) as unknown;
  cache.set(url, json);
  return json;
}

/** Build or compile a scene, wearing `themeId` when it is set (a built-in theme id), else its own look. */
export async function loadScene(entry: SceneEntry, themeId: string | null): Promise<LoadedScene> {
  await ensureEngine();
  if (themeId !== null && findTheme(themeId) === undefined) {
    throw new SceneProblem('That theme is not available', `There is no built-in theme called "${themeId}".`);
  }
  if (entry.source.kind === 'gallery') {
    const id = themeId ?? 'clay';
    await ensureFonts(themeFamilies(id));
    // The gallery scene needs the math package (its formula): a chunk of its own, loaded when this scene is opened.
    const { themeScene } = await import('./gallery-scene.ts');
    const ir = themeScene(id);
    return { entry, ir, baseUrl: location.href, theme: id, markers: markersOf(ir) };
  }
  const url = new URL(entry.source.url, location.href);
  const json = (await fetchJson(entry.source.url)) as Record<string, unknown>;
  const source = themeId === null ? json : { ...json, theme: { id: themeId } };
  const result = compileScene(source);
  if (!result.ok) {
    const first = result.errors[0];
    throw new SceneProblem(
      'The scene has a problem',
      first === undefined
        ? 'It did not compile.'
        : `${first.message}${first.path === undefined ? '' : ` (at ${first.path})`}`,
    );
  }
  const theme = result.ir.theme?.id ?? null;
  await ensureFonts(themeFamilies(theme));
  return { entry, ir: result.ir, baseUrl: url.href, theme, markers: markersOf(result.ir) };
}
