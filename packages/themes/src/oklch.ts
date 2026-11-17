/**
 * Color math for themes: OKLCH to sRGB with gamut mapping that keeps
 * lightness and hue, hex conversion, WCAG 2.x relative luminance and the
 * contrast ratio. Pure; browser-safe.
 */
import { oklabToSrgb, srgbToOklab } from '@omni/core';

export type Oklch = [number, number, number];

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const EPS = 1e-4;

function inGamut(rgb: readonly [number, number, number]): boolean {
  return rgb.every((v) => v >= -EPS && v <= 1 + EPS);
}

function rawRgb(l: number, c: number, h: number): [number, number, number] {
  const r = (h * Math.PI) / 180;
  return oklabToSrgb(l, c * Math.cos(r), c * Math.sin(r));
}

/**
 * sRGB (0..1) for an OKLCH color. A color outside the sRGB gamut keeps its
 * lightness and hue and loses chroma (bisection), so the result is the most
 * colorful in-gamut color of the same lightness.
 */
export function oklchToRgb(l: number, c: number, h: number): [number, number, number] {
  if (l <= 0) return [0, 0, 0];
  if (l >= 1) return [1, 1, 1];
  let rgb = rawRgb(l, c, h);
  if (!inGamut(rgb)) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 28; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(rawRgb(l, mid, h))) lo = mid;
      else hi = mid;
    }
    rgb = rawRgb(l, lo, h);
  }
  return [clamp01(rgb[0]), clamp01(rgb[1]), clamp01(rgb[2])];
}

const byte = (v: number): number => Math.round(clamp01(v) * 255);
const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

/** "#rrggbb" for sRGB channels in 0..1. */
export function rgbToHex(rgb: readonly [number, number, number]): string {
  return `#${hex2(byte(rgb[0]))}${hex2(byte(rgb[1]))}${hex2(byte(rgb[2]))}`;
}

/** "#rrggbb" for an OKLCH color, gamut-mapped. */
export function oklchToHex(l: number, c: number, h: number): string {
  return rgbToHex(oklchToRgb(l, c, h));
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isHex(value: string): boolean {
  return HEX.test(value);
}

/** sRGB bytes of "#rgb" or "#rrggbb". */
export function hexToBytes(hex: string): [number, number, number] {
  let body = hex.slice(1);
  if (body.length === 3) body = [...body].map((ch) => ch + ch).join('');
  return [
    Number.parseInt(body.slice(0, 2), 16),
    Number.parseInt(body.slice(2, 4), 16),
    Number.parseInt(body.slice(4, 6), 16),
  ];
}

/** Canonical lower case "#rrggbb" from "#rgb" or "#rrggbb". */
export function normalizeHex(hex: string): string {
  return rgbToHex(hexToBytes(hex).map((b) => b / 255) as [number, number, number]);
}

const round = (v: number, places: number): number => Math.round(v * 10 ** places) / 10 ** places;

/** OKLCH of a hex color: lightness and chroma to 4 places, hue to 2. Hue is 0 for grays. */
export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = hexToBytes(hex).map((v) => v / 255) as [number, number, number];
  const [l, a, bb] = srgbToOklab(r, g, b);
  const c = Math.hypot(a, bb);
  const h = c < 1e-4 ? 0 : ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
  return [round(l, 4), c < 1e-4 ? 0 : round(c, 4), round(h, 2)];
}

/** Distance between two colors in OKLab. */
export function oklabDistance(a: string, b: string): number {
  const x = hexToBytes(a).map((v) => v / 255) as [number, number, number];
  const y = hexToBytes(b).map((v) => v / 255) as [number, number, number];
  const p = srgbToOklab(...x);
  const q = srgbToOklab(...y);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** WCAG 2.x relative luminance of a hex color. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToBytes(hex).map((v) => linear(v / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio of two hex colors, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** "oklch(l c h)" CSS text. */
export function oklchCss(value: Oklch): string {
  return `oklch(${round(value[0], 4)} ${round(value[1], 4)} ${round(value[2], 2)})`;
}

/** Parse "oklch(l c h)" with unitless numbers (lightness 0..1, or a percentage), or null. */
export function parseOklch(text: string): Oklch | null {
  const m = /^oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*\)$/i.exec(text.trim());
  if (m === null) return null;
  const l = m[1]?.endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1] ?? '');
  const c = Number.parseFloat(m[2] ?? '');
  const h = Number.parseFloat(m[3] ?? '');
  return [l, c, h].every(Number.isFinite) ? [l, c, h] : null;
}
