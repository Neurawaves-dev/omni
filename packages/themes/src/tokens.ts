/**
 * A theme as the flat token record packs and expressions read (`ctx.theme`,
 * `theme('color.accent')`). Keys are dotted paths; every value is plain JSON.
 * Packs depend on these key names, so docs/agents/themes.md lists them and a
 * test pins them.
 */
import type { Json, ThemeTokens } from '@omni/core';
import { COLOR_ROLES, type FamilyRole, type Theme } from './types.ts';

/** A text style token in the shape @omni/text reads (font, size in px, weight, line height, tracking in em). */
export type TypeStyle = {
  font: string;
  size: number;
  weight: number;
  lineHeight: number;
  tracking?: number;
  italic?: boolean;
};

/** The names of the type tokens a theme defines. They shadow the neutral tokens of the same name in @omni/text. */
export const TYPE_STYLE_NAMES = [
  'display',
  'headline',
  'title',
  'body',
  'caption',
  'label',
  'code',
  'quote',
  'math',
] as const;
export type TypeStyleName = (typeof TYPE_STYLE_NAMES)[number];

const round = (v: number, places = 3): number => Math.round(v * 10 ** places) / 10 ** places;

/** The type tokens of a theme, from its families, scale, weights, tracking and line heights. */
export function typeStyles(theme: Theme): Record<TypeStyleName, TypeStyle> {
  const t = theme.type;
  const fam = (role: FamilyRole): string => t.families[role];
  const title = round((t.lineHeight.display + t.lineHeight.body) / 2);
  return {
    display: {
      font: fam('display'),
      size: t.scale.display,
      weight: t.weights.display,
      lineHeight: t.lineHeight.display,
      tracking: t.tracking.display,
    },
    headline: {
      font: fam('display'),
      size: t.scale.headline,
      weight: t.weights.headline,
      lineHeight: round(t.lineHeight.display + 0.05),
      tracking: t.tracking.headline,
    },
    title: {
      font: fam('display'),
      size: t.scale.title,
      weight: t.weights.title,
      lineHeight: title,
      tracking: t.tracking.title,
    },
    body: {
      font: fam('body'),
      size: t.scale.body,
      weight: t.weights.body,
      lineHeight: t.lineHeight.body,
      tracking: t.tracking.body,
    },
    caption: {
      font: fam('body'),
      size: t.scale.caption,
      weight: t.weights.body,
      lineHeight: round(t.lineHeight.body - 0.1),
      tracking: t.tracking.body,
    },
    label: {
      font: fam(t.labelFamily),
      size: t.scale.label,
      weight: t.weights.strong,
      lineHeight: 1.2,
      tracking: t.tracking.label,
    },
    code: { font: fam('mono'), size: t.scale.code, weight: t.weights.body, lineHeight: 1.45 },
    quote: {
      font: fam(t.quote.family),
      size: Math.round(t.scale.body * 1.3),
      weight: t.weights.body,
      lineHeight: 1.3,
      italic: t.quote.italic,
    },
    math: { font: fam('math'), size: Math.round(t.scale.body * 1.25), weight: 400, lineHeight: 1.3 },
  };
}

const alpha2 = (a: number): string =>
  Math.round(Math.min(1, Math.max(0, a)) * 255)
    .toString(16)
    .padStart(2, '0');

/** The props the `captions` node takes from the theme (see captions in @omni/speech). */
export function captionProps(theme: Theme): Record<string, Json> {
  const c = theme.caption;
  const color = (role: keyof Theme['colors']): string => theme.colors[role].srgb;
  return {
    style: 'caption',
    mode: c.mode,
    font: theme.type.families[c.family],
    size: c.size,
    weight: c.weight,
    fill: color(c.color),
    highlight: color(c.highlight),
    background:
      c.background === 'none' || c.backgroundOpacity === 0
        ? null
        : `${color(c.background)}${alpha2(c.backgroundOpacity)}`,
    padding: [...c.padding],
    radius: c.radius,
    stroke: c.outline > 0 ? color('bg') : null,
    strokeWidth: c.outline,
  };
}

/**
 * The flat tokens of a theme. Keys:
 * `theme.id|name|mode`; `color.<role>` (sRGB hex) and `color.<role>.oklch`;
 * `type.family.<role>`, `type.<style>` (see TYPE_STYLE_NAMES) and `type.styles`;
 * `shape.radius.sm|md|lg|default` (default: lg for the pill corner, else md), `shape.stroke.thin|regular|bold`, `shape.corner|cap|join|dash`;
 * `texture.grain|paper|scanlines`;
 * `motion.easing.<name>`, `motion.spring.<name>`, `motion.duration.<name>`, `motion.stagger|overshoot|camera`;
 * `caption` (the captions node's props) and `sound`.
 */
export function themeTokens(theme: Theme): ThemeTokens {
  const out: Record<string, Json> = {
    'theme.id': theme.id,
    'theme.name': theme.name,
    'theme.mode': theme.mode,
  };
  for (const role of COLOR_ROLES) {
    out[`color.${role}`] = theme.colors[role].srgb;
    out[`color.${role}.oklch`] = [...theme.colors[role].oklch];
  }
  for (const [role, family] of Object.entries(theme.type.families)) out[`type.family.${role}`] = family;
  const styles = typeStyles(theme);
  for (const name of TYPE_STYLE_NAMES) out[`type.${name}`] = styles[name] as unknown as Json;
  out['type.styles'] = styles as unknown as Json;
  for (const [k, v] of Object.entries(theme.shape.radius)) out[`shape.radius.${k}`] = v;
  out['shape.radius.default'] = theme.shape.corner === 'pill' ? theme.shape.radius.lg : theme.shape.radius.md;
  for (const [k, v] of Object.entries(theme.shape.stroke)) out[`shape.stroke.${k}`] = v;
  out['shape.corner'] = theme.shape.corner;
  out['shape.cap'] = theme.shape.corner === 'sharp' ? 'butt' : 'round';
  out['shape.join'] = theme.shape.corner === 'sharp' ? 'miter' : 'round';
  out['shape.dash'] = [...theme.shape.dash];
  for (const [k, v] of Object.entries(theme.texture)) out[`texture.${k}`] = v;
  for (const [k, v] of Object.entries(theme.motion.easing)) out[`motion.easing.${k}`] = v as Json;
  for (const [k, v] of Object.entries(theme.motion.spring)) out[`motion.spring.${k}`] = { ...v };
  for (const [k, v] of Object.entries(theme.motion.duration)) out[`motion.duration.${k}`] = v;
  out['motion.stagger'] = theme.motion.stagger;
  out['motion.overshoot'] = theme.motion.overshoot;
  out['motion.camera'] = theme.motion.camera;
  out.caption = captionProps(theme);
  out.sound = theme.sound as unknown as Json;
  return Object.freeze(out);
}
