/**
 * The live preview of a theme: the gallery scene in `@omni/player`, looping, on a canvas the card owns. This is the
 * heavy half of the Themes page (the player, CanvasKit's loader, the scene with its formula), so the page loads it when
 * the first preview is asked for.
 */
import { createPlayer, type Player } from '@omni/player';
import { sceneById } from '../studio/catalog.ts';
import { hasWebGL2, WASM } from '../studio/engine.ts';
import { loadScene } from '../studio/load.ts';

export type Preview = {
  readonly player: Player;
  /** The frame the stills are taken from, in seconds: everything has settled and the caption is lit. */
  readonly poster: number;
  dispose(): void;
};

/** Open the gallery scene in a theme on a canvas of 960 x 540 pixels. Rejects if the scene or the canvas cannot start. */
export async function startPreview(canvas: HTMLCanvasElement, themeId: string): Promise<Preview> {
  const loaded = await loadScene(sceneById('gallery'), themeId);
  canvas.width = 960;
  canvas.height = 540;
  const made = await createPlayer(loaded.ir, canvas, {
    loop: true,
    renderer: {
      backend: hasWebGL2() ? 'webgl' : 'raster',
      canvasKit: { wasmUrl: WASM },
      assets: { baseUrl: loaded.baseUrl },
    },
  });
  return { player: made.player, poster: Math.min(made.player.duration, 100 / 30), dispose: made.dispose };
}
