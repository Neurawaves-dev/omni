/**
 * The theme switch. The tokens of every theme are in the generated stylesheet;
 * choosing one only sets `data-theme` on <html> (and remembers it). "auto"
 * removes the attribute, so the page follows the system: Clay by day, Clay Night
 * after dark. The canvas and anything else that needs a color reads it back with
 * `themeColors()`, so one source of truth drives the whole page.
 */
import { THEMES } from 'virtual:themes';
import { createStore } from './store.ts';

const KEY = 'omni.theme';

export type ThemeChoice = 'auto' | (typeof THEMES)[number]['id'];

const known = (id: string | null): id is ThemeChoice => id === 'auto' || THEMES.some((t) => t.id === id);

function saved(): ThemeChoice {
  try {
    const id = localStorage.getItem(KEY);
    return known(id) ? id : 'auto';
  } catch {
    return 'auto';
  }
}

export const themeStore = createStore<{ choice: ThemeChoice }>({ choice: saved() });

/** The colors the active theme gives the page, as the hex strings the canvas draws with. */
export type ThemeColors = { bg: string; surface: string; ink: string; muted: string; accent: string; accent2: string };

export function themeColors(): ThemeColors {
  const style = getComputedStyle(document.documentElement);
  const read = (role: string, fallback: string) => style.getPropertyValue(`--omni-color-${role}`).trim() || fallback;
  return {
    bg: read('bg', '#f6f1e8'),
    surface: read('surface', '#eee7da'),
    ink: read('ink', '#2b241f'),
    muted: read('muted', '#6b5f55'),
    accent: read('accent', '#b4573b'),
    accent2: read('accent2', '#3f7a64'),
  };
}

/** Whether the page is drawing a dark theme right now. */
export const isDark = (): boolean => getComputedStyle(document.documentElement).colorScheme.includes('dark');

function paint(): void {
  // The browser's own UI (address bar on phones) follows the page ground.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColors().bg);
}

export function applyTheme(choice: ThemeChoice): void {
  if (choice === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // Storage can be off; the choice then lasts for this visit.
  }
  themeStore.set({ choice });
  paint();
}

/** Called once at start: apply the saved choice, and follow the system while the choice is "auto". */
export function startTheme(): void {
  applyTheme(saved());
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint);
}

/** The name shown for a choice. */
export const themeName = (choice: ThemeChoice): string =>
  choice === 'auto' ? 'Match system' : (THEMES.find((t) => t.id === choice)?.name ?? choice);

export { THEMES };
