/**
 * Format presets (R4.4): 16:9, 9:16, 1:1 and 4:5 at common sizes and frame
 * rates. In an id, the number before "p" is the short side: "9:16-1080p30" is
 * 1080x1920 at 30 fps.
 */
import { didYouMean } from '@omni/core';
import { renderError } from './errors.ts';

export type Aspect = '16:9' | '9:16' | '1:1' | '4:5';

export type Preset = {
  id: string;
  aspect: Aspect;
  width: number;
  height: number;
  fps: number;
  label: string;
};

const preset = (aspect: Aspect, width: number, height: number, fps: number, label: string): Preset => ({
  id: `${aspect}-${Math.min(width, height)}p${fps}`,
  aspect,
  width,
  height,
  fps,
  label,
});

export const PRESETS: readonly Preset[] = Object.freeze([
  preset('16:9', 1920, 1080, 30, 'Landscape 1080p, 30 fps'),
  preset('16:9', 1920, 1080, 60, 'Landscape 1080p, 60 fps'),
  preset('16:9', 1920, 1080, 24, 'Landscape 1080p, 24 fps (film)'),
  preset('16:9', 1920, 1080, 25, 'Landscape 1080p, 25 fps'),
  preset('16:9', 1280, 720, 30, 'Landscape 720p, 30 fps'),
  preset('16:9', 2560, 1440, 30, 'Landscape 1440p, 30 fps'),
  preset('16:9', 3840, 2160, 30, 'Landscape 4K, 30 fps'),
  preset('9:16', 1080, 1920, 30, 'Vertical 1080x1920, 30 fps (shorts, reels, stories)'),
  preset('9:16', 1080, 1920, 60, 'Vertical 1080x1920, 60 fps'),
  preset('9:16', 720, 1280, 30, 'Vertical 720x1280, 30 fps'),
  preset('1:1', 1080, 1080, 30, 'Square 1080x1080, 30 fps'),
  preset('1:1', 720, 720, 30, 'Square 720x720, 30 fps'),
  preset('4:5', 1080, 1350, 30, 'Portrait 1080x1350, 30 fps (feeds)'),
]);

export function listPresets(): readonly Preset[] {
  return PRESETS;
}

/** The preset with this id. Throws OMNI_RENDER_BAD_PRESET with the closest id. */
export function getPreset(id: string): Preset {
  const found = PRESETS.find((p) => p.id === id);
  if (found !== undefined) return found;
  throw renderError(
    'OMNI_RENDER_BAD_PRESET',
    `No preset "${id}".${didYouMean(
      id,
      PRESETS.map((p) => p.id),
    )}`,
    {
      details: { presets: PRESETS.map((p) => p.id) },
    },
  );
}

/** True when a width x height canvas has the preset's aspect ratio (within 1%). */
export function fitsPreset(width: number, height: number, p: Preset): boolean {
  const a = width / height;
  const b = p.width / p.height;
  return Math.abs(a - b) / b <= 0.01;
}
