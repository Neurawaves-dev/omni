/**
 * What the studio canvas shows: a scene, and the theme it wears. The Themes page sets the theme ("Use this theme")
 * and the studio page reads it, so this small store lives in the main bundle. It is the scene's own look, not the
 * page's: the theme menu in the top bar changes the chrome, this changes the composition on the canvas.
 */

import { createStore } from './store.ts';
import { SCENES, sceneById } from './studio/catalog.ts';
import { THEMES } from './theme.ts';

const KEY = 'omni.studio';

export type Choice = {
  scene: string;
  /** A built-in theme id, or null for the scene's own. */
  theme: string | null;
};

function saved(): Choice {
  const first = SCENES[0]?.id ?? 'gallery';
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Choice> | null;
    const scene = typeof raw?.scene === 'string' ? sceneById(raw.scene).id : first;
    const theme =
      typeof raw?.theme === 'string' && THEMES.some((t) => t.id === raw.theme && t.id !== 'clay-night')
        ? raw.theme
        : sceneById(scene).theme;
    return { scene, theme };
  } catch {
    return { scene: first, theme: sceneById(first).theme };
  }
}

export const choiceStore = createStore<Choice>(saved());

/** Change the scene, the theme or both, and remember it. Opening another scene starts it in its own theme. */
export function choose(next: { scene?: string; theme?: string | null }): void {
  const current = choiceStore.get();
  const scene = next.scene === undefined ? current.scene : sceneById(next.scene).id;
  const theme =
    next.theme !== undefined ? next.theme : next.scene !== undefined ? sceneById(scene).theme : current.theme;
  choiceStore.set({ scene, theme });
  try {
    localStorage.setItem(KEY, JSON.stringify({ scene, theme }));
  } catch {
    // Storage can be off; the choice then lasts for this visit.
  }
}
