/**
 * Safe zones: where platform UI (buttons, captions, progress bars) and
 * device crops leave content visible. Each preset is a set of margins as
 * fractions of the frame, so it scales to any size of its aspect ratio.
 * Sources and the dates they were checked are in docs/agents/layout.md.
 */
import { didYouMean, type Rect } from '@omni/core';
import { layoutError } from './errors.ts';

export type SafeZoneAspect = '9:16' | '1:1' | '4:5' | '16:9';

export type SafeZonePreset = {
  id: string;
  aspect: SafeZoneAspect;
  /** Margins as fractions of the frame width (left, right) and height (top, bottom). */
  top: number;
  right: number;
  bottom: number;
  left: number;
  /** Where the numbers come from, and how sure they are. */
  source: string;
  checked: string;
  verified: 'official' | 'measured' | 'unverified';
};

const zone = (
  id: string,
  aspect: SafeZoneAspect,
  [top, right, bottom, left]: [number, number, number, number],
  source: string,
  checked: string,
  verified: SafeZonePreset['verified'],
): SafeZonePreset => ({ id, aspect, top, right, bottom, left, source, checked, verified });

/** EBU R 95 graphics-safe area: 5% in from every edge (90% of the frame). */
const GRAPHICS_SAFE: [number, number, number, number] = [0.05, 0.05, 0.05, 0.05];
const EBU = 'EBU R 95 v1.1 (June 2017) graphics-safe area, tech.ebu.ch/docs/r/r095.pdf';

export const SAFE_ZONES: readonly SafeZonePreset[] = Object.freeze([
  // TikTok In-Feed: 160 top, 440 bottom, 80 each side on 720x1280, and the action buttons widen the
  // right margin to 200 px over the lower 720 px. Omni keeps the wider right margin everywhere (a rectangle).
  zone(
    'tiktok',
    '9:16',
    [240 / 1920, 300 / 1080, 660 / 1920, 120 / 1080],
    'TikTok Ads Manager, In-Feed ad specs (updated June 2026), safe-zone file measured by clear-cortex.com',
    '2026-11-15',
    'measured',
  ),
  zone(
    'reels',
    '9:16',
    [0.14, 0.06, 0.35, 0.06],
    'Meta Ads Guide, Instagram Reels video specs: 14% top, 35% bottom, 6% each side',
    '2026-11-15',
    'official',
  ),
  zone(
    'shorts',
    '9:16',
    [288 / 1920, 192 / 1080, 672 / 1920, 48 / 1080],
    'Google Ads Help 9128498, vertical video safe-zone template, measured by bundle.social and socialync.io',
    '2026-11-15',
    'measured',
  ),
  // The strictest margin of the three on each edge, for one video posted everywhere.
  zone(
    'vertical',
    '9:16',
    [288 / 1920, 300 / 1080, 672 / 1920, 120 / 1080],
    'Each edge the largest of tiktok, reels and shorts',
    '2026-11-15',
    'measured',
  ),
  zone(
    'square',
    '1:1',
    GRAPHICS_SAFE,
    'Meta asks to keep the bottom and side edges of 1:1 feed ads clear, without figures; Omni uses EBU graphics-safe',
    '2026-11-15',
    'unverified',
  ),
  zone(
    'portrait',
    '4:5',
    GRAPHICS_SAFE,
    'Meta asks to keep the bottom and side edges of 4:5 feed ads clear, without figures; Omni uses EBU graphics-safe',
    '2026-11-15',
    'unverified',
  ),
  zone('youtube', '16:9', GRAPHICS_SAFE, `No YouTube overlay figure for 16:9; ${EBU}`, '2026-11-15', 'unverified'),
  zone('linkedin', '16:9', GRAPHICS_SAFE, `No LinkedIn overlay figure for 16:9; ${EBU}`, '2026-11-15', 'unverified'),
  zone('x', '16:9', GRAPHICS_SAFE, `No X overlay figure for 16:9; ${EBU}`, '2026-11-15', 'unverified'),
  zone('landscape', '16:9', GRAPHICS_SAFE, EBU, '2026-11-15', 'official'),
]);

/** The default preset for each aspect ratio. */
export const DEFAULT_SAFE_ZONE: Readonly<Record<SafeZoneAspect, string>> = Object.freeze({
  '9:16': 'vertical',
  '1:1': 'square',
  '4:5': 'portrait',
  '16:9': 'landscape',
});

const ASPECTS: readonly [SafeZoneAspect, number][] = [
  ['9:16', 9 / 16],
  ['1:1', 1],
  ['4:5', 4 / 5],
  ['16:9', 16 / 9],
];

/** The aspect ratio a frame matches within 1%, or null. */
export function aspectOf(width: number, height: number): SafeZoneAspect | null {
  const a = width / height;
  for (const [name, ratio] of ASPECTS) if (Math.abs(a - ratio) / ratio <= 0.01) return name;
  return null;
}

function insetRect([top, right, bottom, left]: readonly number[], width: number, height: number): Rect {
  const x = (left as number) * width;
  const y = (top as number) * height;
  return { x, y, width: width - x - (right as number) * width, height: height - y - (bottom as number) * height };
}

/**
 * The safe-zone rectangle of a frame, in pixels. `zone` is a preset id, a
 * rectangle, or undefined for the default of the frame's aspect ratio
 * (graphics-safe for other ratios). Throws OMNI_LAYOUT_BAD_SAFE_ZONE.
 */
export function safeZone(width: number, height: number, zone?: string | Rect, path = 'layout.safeZone'): Rect {
  if (typeof zone === 'object') {
    const inside =
      zone.x >= 0 && zone.y >= 0 && zone.x + zone.width <= width + 1e-9 && zone.y + zone.height <= height + 1e-9;
    if (!inside) {
      throw layoutError('OMNI_LAYOUT_BAD_SAFE_ZONE', `The safe zone ${JSON.stringify(zone)} leaves the canvas.`, {
        path,
      });
    }
    return { ...zone };
  }
  const aspect = aspectOf(width, height);
  if (zone === undefined) {
    if (aspect === null) return insetRect(GRAPHICS_SAFE, width, height);
    zone = DEFAULT_SAFE_ZONE[aspect];
  }
  const preset = SAFE_ZONES.find((p) => p.id === zone);
  if (preset === undefined) {
    throw layoutError(
      'OMNI_LAYOUT_BAD_SAFE_ZONE',
      `No safe-zone preset "${zone}".${didYouMean(
        zone,
        SAFE_ZONES.map((p) => p.id),
      )}`,
      { path },
    );
  }
  if (aspect !== preset.aspect) {
    throw layoutError(
      'OMNI_LAYOUT_BAD_SAFE_ZONE',
      `Preset "${zone}" is for ${preset.aspect} frames, and this one is ${width}x${height}.`,
      { path, hint: `Use a ${aspect ?? 'matching'} preset, or give { x, y, width, height }.` },
    );
  }
  return insetRect([preset.top, preset.right, preset.bottom, preset.left], width, height);
}
