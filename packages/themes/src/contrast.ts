/**
 * WCAG 2.x contrast checks for a theme and `repairContrast`, which moves
 * OKLCH lightness (and nothing else) until every pair passes.
 *
 * Pairs: every text role on both grounds (bg and surface). Body text (ink and
 * muted, and the caption text) needs 4.5; large text (accents and status
 * colors, and the highlighted caption word) needs 3. A caption box is checked
 * as its opaque role color, so keep its opacity high when bg and surface
 * differ much. Grid lines carry no text and are not checked.
 */
import { OmniError } from '@omni/core';
import { themeError } from './errors.ts';
import { contrastRatio, oklchToHex, relativeLuminance } from './oklch.ts';
import { type ColorRole, TEXT_ROLES, type TextRole, type Theme } from './types.ts';

export const AA_BODY = 4.5;
export const AA_LARGE = 3;

/** A text role on a ground, with the ratio it must reach. */
export type ContrastPair = {
  id: string;
  fg: TextRole;
  bg: 'bg' | 'surface';
  min: number;
  kind: 'body' | 'large';
  /** Where the pair is used, for reports. */
  use: string;
};

export type ContrastResult = ContrastPair & { ratio: number; pass: boolean; fgColor: string; bgColor: string };

export type ContrastReport = { pass: boolean; results: ContrastResult[]; failures: ContrastResult[] };

const BODY_ROLES: readonly TextRole[] = ['ink', 'muted'];

/** Every pair a theme is checked on. */
export function contrastPairs(theme: Theme): ContrastPair[] {
  const pairs: ContrastPair[] = [];
  for (const fg of TEXT_ROLES) {
    for (const bg of ['bg', 'surface'] as const) {
      const body = BODY_ROLES.includes(fg);
      pairs.push({
        id: `${fg}/${bg}`,
        fg,
        bg,
        min: body ? AA_BODY : AA_LARGE,
        kind: body ? 'body' : 'large',
        use: body ? 'body text' : 'large text, labels and marks',
      });
    }
  }
  const ground = theme.caption.background === 'none' ? 'bg' : theme.caption.background;
  pairs.push({
    id: `caption.text/${ground}`,
    fg: theme.caption.color,
    bg: ground,
    min: AA_BODY,
    kind: 'body',
    use: 'caption text',
  });
  pairs.push({
    id: `caption.highlight/${ground}`,
    fg: theme.caption.highlight,
    bg: ground,
    min: AA_LARGE,
    kind: 'large',
    use: 'highlighted caption word',
  });
  return pairs;
}

function measure(theme: Theme, pair: ContrastPair): ContrastResult {
  const fgColor = theme.colors[pair.fg].srgb;
  const bgColor = theme.colors[pair.bg].srgb;
  const ratio = contrastRatio(fgColor, bgColor);
  return { ...pair, ratio, pass: ratio >= pair.min, fgColor, bgColor };
}

/** Check every pair; the report lists all results and the failures. */
export function checkContrast(theme: Theme): ContrastReport {
  const results = contrastPairs(theme).map((pair) => measure(theme, pair));
  const failures = results.filter((r) => !r.pass);
  return { pass: failures.length === 0, results, failures };
}

const show = (r: ContrastResult): string => `${r.id} ${r.ratio.toFixed(2)} (needs ${r.min})`;

/** Throw OMNI_THEME_CONTRAST, with the failing pairs in `details.failures`, unless every pair passes. */
export function assertContrast(theme: Theme): void {
  const report = checkContrast(theme);
  if (report.pass) return;
  throw themeError(
    'OMNI_THEME_CONTRAST',
    `Theme "${theme.id}" fails WCAG AA: ${report.failures.map(show).join('; ')}.`,
    {
      path: 'theme.colors',
      details: { failures: report.failures },
    },
  );
}

/** One lightness change made by repairContrast. */
export type LightnessChange = { role: ColorRole; from: number; to: number };

export type RepairResult = { theme: Theme; changes: LightnessChange[]; report: ContrastReport };

/** Lightness resolution of the final answer, and of the coarse search before it. */
const FINE = 10_000;
const COARSE = 200;

type Ground = { bg: string; surface: string };

function passesAt(
  role: TextRole,
  pairs: readonly ContrastPair[],
  oklch: readonly [number, number, number],
  ground: Ground,
  l: number,
): boolean {
  const fg = oklchToHex(l, oklch[1], oklch[2]);
  return pairs.every((p) => p.fg !== role || contrastRatio(fg, ground[p.bg]) >= p.min);
}

/**
 * The lightness near `oklch[0]` at which `role` passes all its pairs, in steps
 * of 1/10000: the nearest passing point of a coarse grid, moved toward the
 * current lightness by bisection while it still passes. Null when no point of
 * the grid passes.
 */
function nearestPassing(
  role: TextRole,
  pairs: readonly ContrastPair[],
  oklch: readonly [number, number, number],
  ground: Ground,
): number | null {
  const ok = (k: number): boolean => passesAt(role, pairs, oklch, ground, k / FINE);
  const k0 = Math.round(oklch[0] * FINE);
  if (ok(k0)) return k0 / FINE;
  const step = FINE / COARSE;
  let nearest: number | null = null;
  for (let i = 0; i <= COARSE; i++) {
    const k = i * step;
    if (ok(k) && (nearest === null || Math.abs(k - k0) < Math.abs(nearest - k0))) nearest = k;
  }
  if (nearest === null) return null;
  let pass = nearest;
  let fail = k0;
  while (Math.abs(pass - fail) > 1) {
    const mid = Math.floor((pass + fail) / 2);
    if (ok(mid)) pass = mid;
    else fail = mid;
  }
  return pass / FINE;
}

/** Set the surface lightness (nothing else) so its luminance matches the bg's, the most any text role can be asked to satisfy. */
function matchSurfaceToBg(theme: Theme): number {
  const target = relativeLuminance(theme.colors.bg.srgb);
  const [, c, h] = theme.colors.surface.oklch;
  let lo = 0;
  let hi = FINE;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (relativeLuminance(oklchToHex(mid / FINE, c, h)) < target) lo = mid;
    else hi = mid;
  }
  const dLo = Math.abs(relativeLuminance(oklchToHex(lo / FINE, c, h)) - target);
  const dHi = Math.abs(relativeLuminance(oklchToHex(hi / FINE, c, h)) - target);
  return (dLo <= dHi ? lo : hi) / FINE;
}

function withLightness(theme: Theme, role: ColorRole, l: number): Theme {
  const [, c, h] = theme.colors[role].oklch;
  return { ...theme, colors: { ...theme.colors, [role]: { oklch: [l, c, h], srgb: oklchToHex(l, c, h) } } };
}

/**
 * Move OKLCH lightness, and only lightness, until every pair passes. Each text
 * role that fails moves the least that satisfies all its pairs. When one role
 * cannot satisfy both grounds (they are too far apart in luminance), the
 * surface moves to the bg's luminance first, which always leaves a solution.
 * A theme that already passes comes back unchanged.
 */
export function repairContrast(theme: Theme): RepairResult {
  let current = theme;
  const changes: LightnessChange[] = [];
  const move = (role: ColorRole, to: number): void => {
    const from = current.colors[role].oklch[0];
    if (to === from) return;
    current = withLightness(current, role, to);
    changes.push({ role, from, to });
  };
  const ground = (): Ground => ({ bg: current.colors.bg.srgb, surface: current.colors.surface.srgb });
  const pairs = (): ContrastPair[] => contrastPairs(current);
  const failing = (): TextRole[] => {
    const bad = new Set(checkContrast(current).failures.map((f) => f.fg));
    return TEXT_ROLES.filter((r) => bad.has(r));
  };
  if (failing().length === 0) return { theme, changes, report: checkContrast(theme) };
  if (failing().some((role) => nearestPassing(role, pairs(), current.colors[role].oklch, ground()) === null)) {
    move('surface', matchSurfaceToBg(current));
  }
  for (const role of failing()) {
    const to = nearestPassing(role, pairs(), current.colors[role].oklch, ground());
    if (to === null) {
      throw new OmniError('OMNI_THEME_CONTRAST', `No lightness makes ${role} readable on theme "${theme.id}".`, {
        hint: 'Change the bg or surface color.',
      });
    }
    move(role, to);
  }
  return { theme: current, changes, report: checkContrast(current) };
}
