/**
 * What the studio canvas and the theme gallery draw with, loaded when either page opens: CanvasKit, the fonts a
 * scene needs, the node types the JSON scenes use (text, layout containers) and the built-in themes. This is the
 * heavy half of those pages, so they load it on demand, as the live page loads its engines.
 */
import '@omni/layout';
import { loadCanvasKit } from '@omni/render/browser';
import { registerNodeBuilder } from '@omni/scene';
import { FONT_MANIFEST, loadFonts, type TextInput, text, textReady } from '@omni/text/browser';
import { findTheme } from '@omni/themes';

export const WASM = '/canvaskit/canvaskit.wasm';
const FONTS = '/fonts/';

// The `text` type of a JSON scene is built by @omni/text; @omni/scene/node does this for files, this is the page's.
registerNodeBuilder({ type: 'text', build: (input) => text(input as TextInput) });

let ready: Promise<void> | null = null;

/** CanvasKit and the faces every scene may fall back to (Inter and the fallback chain), once. */
export function ensureEngine(): Promise<void> {
  ready ??= (async () => {
    await loadCanvasKit({ wasmUrl: WASM });
    await loadFonts({ baseUrl: FONTS, families: ['Inter', ...FONT_MANIFEST.fallback] });
    await textReady();
  })().catch((error: unknown) => {
    // A failed load is tried again on the next open.
    ready = null;
    throw error;
  });
  return ready;
}

/** The families a theme sets (display, body, mono, math), for loading before a scene wears it. */
export function themeFamilies(themeId: string | null): string[] {
  const theme = themeId === null ? undefined : findTheme(themeId);
  return theme === undefined ? [] : [...new Set(Object.values(theme.type.families))];
}

/** Fetch the faces of these families (the ones already loaded are kept). */
export async function ensureFonts(families: Iterable<string>): Promise<void> {
  await loadFonts({ baseUrl: FONTS, families });
  await textReady();
}

/** WebGL2 draws the canvas; without it the CPU raster backend draws the same frames. */
export const hasWebGL2 = (): boolean => document.createElement('canvas').getContext('webgl2') !== null;
