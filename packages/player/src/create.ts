/**
 * A player on a canvas in one call: a browser renderer (WebGL2 by default)
 * drawing into the canvas, driven by a Player.
 */
import type { Composition } from '@omni/core';
import { type BrowserRenderer, type BrowserRendererOptions, createBrowserRenderer } from '@omni/render/browser';
import { Player, type PlayerOptions, type PlayerTarget } from './player.ts';

/** A browser renderer as a player target: frames and times are drawn and shown on its canvas. */
export function rendererTarget(renderer: BrowserRenderer): PlayerTarget {
  return {
    duration: renderer.duration,
    fps: renderer.fps,
    frameCount: renderer.frameCount,
    drawFrame: (frame) => renderer.showFrame(frame),
    drawTime: (t) => renderer.showTime(Math.min(t, renderer.duration)),
  };
}

export type CanvasPlayer = { player: Player; renderer: BrowserRenderer; dispose(): void };

/** Render a composition into a canvas and play it. dispose() stops the player and frees the renderer. */
export async function createPlayer(
  ir: Composition,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  options: PlayerOptions & { renderer?: Omit<BrowserRendererOptions, 'canvas'> } = {},
): Promise<CanvasPlayer> {
  const { renderer: rendererOptions, ...playerOptions } = options;
  const renderer = await createBrowserRenderer(ir, { ...rendererOptions, canvas });
  let player: Player;
  try {
    player = new Player(rendererTarget(renderer), playerOptions);
  } catch (error) {
    renderer.dispose();
    throw error;
  }
  return {
    player,
    renderer,
    dispose() {
      player.dispose();
      renderer.dispose();
    },
  };
}
