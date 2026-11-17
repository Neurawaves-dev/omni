/**
 * CSS custom properties for a theme, for the studio UI (T23) and any page
 * that wants to match a composition's look. Names are `--omni-<group>-<name>`.
 */
import fontManifest from '@omni/text/fonts/manifest.json' with { type: 'json' };
import { oklchCss } from './oklch.ts';
import { typeStyles } from './tokens.ts';
import { COLOR_ROLES, type FamilyRole, type Theme } from './types.ts';

const ROLES = new Map(
  (fontManifest as { families: { family: string; role: string }[] }).families.map((f) => [f.family, f.role]),
);

const GENERIC: Record<string, string> = { serif: 'serif', mono: 'monospace', handwritten: 'cursive', math: 'serif' };

/** A CSS font-family value: the family, then the generic family its role calls for. */
export function cssFontStack(family: string): string {
  return `"${family}", ${GENERIC[ROLES.get(family) ?? 'sans'] ?? 'system-ui, sans-serif'}`;
}

const px = (n: number): string => `${n}px`;

/** The theme as CSS custom properties: colors (sRGB, and OKLCH as `-oklch`), font stacks, type sizes, radii, strokes, durations. */
export function toCssVariables(theme: Theme): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const role of COLOR_ROLES) {
    vars[`--omni-color-${role}`] = theme.colors[role].srgb;
    vars[`--omni-color-${role}-oklch`] = oklchCss(theme.colors[role].oklch);
  }
  for (const role of Object.keys(theme.type.families) as FamilyRole[]) {
    vars[`--omni-font-${role}`] = cssFontStack(theme.type.families[role]);
  }
  for (const [name, style] of Object.entries(typeStyles(theme))) {
    vars[`--omni-type-${name}-size`] = px(style.size);
    vars[`--omni-type-${name}-weight`] = String(style.weight);
    vars[`--omni-type-${name}-line-height`] = String(style.lineHeight);
    vars[`--omni-type-${name}-tracking`] = `${style.tracking ?? 0}em`;
  }
  for (const [k, v] of Object.entries(theme.shape.radius)) vars[`--omni-radius-${k}`] = px(v);
  for (const [k, v] of Object.entries(theme.shape.stroke)) vars[`--omni-stroke-${k}`] = px(v);
  for (const [k, v] of Object.entries(theme.motion.duration)) vars[`--omni-duration-${k}`] = `${v}s`;
  vars['--omni-stagger'] = `${theme.motion.stagger}s`;
  return vars;
}

/** The same variables as a CSS rule, for `<style>` or a stylesheet. */
export function toCssText(theme: Theme, selector = ':root'): string {
  const body = Object.entries(toCssVariables(theme))
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n');
  return `${selector} {\n${body}\n  color-scheme: ${theme.mode};\n}\n`;
}
