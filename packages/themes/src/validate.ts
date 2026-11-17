/**
 * Theme validation: one pass that collects every problem with its path, an
 * OMNI_THEME_* code and a fix hint, and builds the checked `Theme` (colors
 * with their sRGB fallbacks, font names in their canonical spelling, the
 * optional sections filled in). Browser-safe.
 */
import { PRESET_NAMES, SOUND_ROLES } from '@omni/audio';
import { compileEasing, didYouMean, type Easing, type OmniError } from '@omni/core';
import fontManifest from '@omni/text/fonts/manifest.json' with { type: 'json' };
import { type ThemeErrorCode, themeError } from './errors.ts';
import { hexToOklch, isHex, normalizeHex, type Oklch, oklabDistance, oklchToHex, parseOklch } from './oklch.ts';
import {
  COLOR_ROLES,
  type ColorRole,
  TEXT_ROLES,
  type Theme,
  type ThemeCaption,
  type ThemeColor,
  type ThemeMotion,
  type ThemeShape,
  type ThemeSound,
  type ThemeSoundEntry,
  type ThemeSpring,
  type ThemeTexture,
  type ThemeType,
} from './types.ts';

export type ThemeValidation = { ok: true; theme: Theme; issues: [] } | { ok: false; theme: null; issues: OmniError[] };

type Obj = Record<string, unknown>;

const FAMILIES = (fontManifest as { families: { family: string; scripts: string[] }[] }).families;
const ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** The caption style a theme gets when it gives none, or part of one. */
export const DEFAULT_CAPTION: Readonly<ThemeCaption> = Object.freeze<ThemeCaption>({
  mode: 'highlight',
  family: 'body',
  size: 54,
  weight: 600,
  color: 'ink',
  highlight: 'accent',
  background: 'surface',
  backgroundOpacity: 0.85,
  padding: [28, 14] as [number, number],
  radius: 16,
});

/** Families a theme may name: every bundled family except the fallback fonts. */
export function themeFontFamilies(): string[] {
  return FAMILIES.filter((f) => f.scripts.includes('Latn') || f.scripts.includes('Zmth')).map((f) => f.family);
}

class Checker {
  readonly issues: OmniError[] = [];

  add(code: ThemeErrorCode, message: string, path: string, hint?: string): void {
    this.issues.push(themeError(code, message, { path, ...(hint === undefined ? {} : { hint }) }));
  }

  object(value: unknown, path: string, keys: readonly string[], optional: readonly string[] = []): Obj | null {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      this.add('OMNI_THEME_INVALID', `${path} must be an object with ${keys.join(', ')}.`, path);
      return null;
    }
    const obj = value as Obj;
    for (const key of Object.keys(obj)) {
      if (!keys.includes(key) && !optional.includes(key)) {
        this.add(
          'OMNI_THEME_INVALID',
          `${path} has no field "${key}".${didYouMean(key, [...keys, ...optional])}`,
          `${path}.${key}`,
        );
      }
    }
    for (const key of keys) {
      if (obj[key] === undefined) this.add('OMNI_THEME_INVALID', `${path}.${key} is missing.`, `${path}.${key}`);
    }
    return obj;
  }

  number(value: unknown, path: string, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      if (value !== undefined)
        this.add('OMNI_THEME_INVALID', `${path} must be a finite number, got ${show(value)}.`, path);
      return min;
    }
    if (value < min || value > max) {
      this.add('OMNI_THEME_INVALID', `${path} must be between ${min} and ${max}, got ${value}.`, path);
    }
    return value;
  }

  oneOf<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
    if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
    if (value !== undefined) {
      this.add(
        'OMNI_THEME_INVALID',
        `${path} must be one of ${allowed.join(', ')}, got ${show(value)}.${typeof value === 'string' ? didYouMean(value, allowed) : ''}`,
        path,
      );
    }
    return allowed[0] as T;
  }

  numbers(value: unknown, path: string, min: number, max: number, length?: number): number[] {
    if (!Array.isArray(value) || (length !== undefined && value.length !== length)) {
      if (value !== undefined) {
        this.add('OMNI_THEME_INVALID', `${path} must be a list of ${length ?? 'some'} numbers.`, path);
      }
      return Array.from({ length: length ?? 0 }, () => min);
    }
    return value.map((v, i) => this.number(v, `${path}[${i}]`, min, max));
  }
}

const show = (v: unknown): string => (typeof v === 'string' ? JSON.stringify(v) : (JSON.stringify(v) ?? String(v)));

function checkColor(c: Checker, value: unknown, path: string): ThemeColor {
  const fallback: ThemeColor = { oklch: [0.5, 0, 0], srgb: '#808080' };
  let oklch: Oklch | null = null;
  let srgb: string | null = null;
  // A hex string is its own source of truth: its OKLCH is derived from it, so the two need no agreement check
  // (a very saturated hex can land outside sRGB after the OKLCH rounding and map to a different fallback).
  let fromHex = false;
  if (typeof value === 'string') {
    if (isHex(value)) {
      srgb = normalizeHex(value);
      oklch = hexToOklch(srgb);
      fromHex = true;
    } else {
      oklch = parseOklch(value);
      if (oklch === null) {
        c.add('OMNI_THEME_BAD_COLOR', `${show(value)} is not "#rrggbb" or "oklch(l c h)".`, path);
        return fallback;
      }
    }
  } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = c.object(value, path, ['oklch'], ['srgb']);
    if (obj === null) return fallback;
    const list = obj.oklch;
    if (!Array.isArray(list) || list.length !== 3 || !list.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      c.add('OMNI_THEME_BAD_COLOR', `${path}.oklch must be [lightness, chroma, hue].`, `${path}.oklch`);
      return fallback;
    }
    oklch = [list[0], list[1], list[2]] as Oklch;
    if (obj.srgb !== undefined) {
      if (typeof obj.srgb !== 'string' || !isHex(obj.srgb)) {
        c.add('OMNI_THEME_BAD_COLOR', `${path}.srgb must be "#rrggbb", got ${show(obj.srgb)}.`, `${path}.srgb`);
      } else srgb = normalizeHex(obj.srgb);
    }
  } else {
    c.add(
      'OMNI_THEME_BAD_COLOR',
      `${path} must be a hex string, an oklch() string or { oklch }, got ${show(value)}.`,
      path,
    );
    return fallback;
  }
  const [l, ch, h] = oklch;
  if (l < 0 || l > 1 || ch < 0 || ch > 0.5) {
    c.add('OMNI_THEME_BAD_COLOR', `oklch lightness must be 0 to 1 and chroma 0 to 0.5, got [${l}, ${ch}, ${h}].`, path);
    return fallback;
  }
  const hue = ((h % 360) + 360) % 360;
  const stored: Oklch = [l, ch, hue];
  const mapped = oklchToHex(l, ch, hue);
  if (srgb === null) srgb = mapped;
  else if (!fromHex && oklabDistance(srgb, mapped) > 0.03) {
    c.add(
      'OMNI_THEME_BAD_COLOR',
      `srgb ${srgb} is not the sRGB of oklch(${l} ${ch} ${hue}) (expected about ${mapped}).`,
      path,
      'Leave `srgb` out so it is computed from the OKLCH value, or fix whichever of the two is wrong.',
    );
  }
  return { oklch: stored, srgb };
}

function checkFamily(c: Checker, value: unknown, path: string, math: boolean): string {
  if (typeof value !== 'string') {
    if (value !== undefined) c.add('OMNI_THEME_UNKNOWN_FONT', `${path} must be a font family name.`, path);
    return 'Inter';
  }
  const found = FAMILIES.find((f) => f.family.toLowerCase() === value.toLowerCase());
  if (found === undefined) {
    c.add(
      'OMNI_THEME_UNKNOWN_FONT',
      `No bundled font "${value}".${didYouMean(
        value,
        FAMILIES.map((f) => f.family),
      )}`,
      path,
    );
    return 'Inter';
  }
  if (!(math ? found.scripts.includes('Zmth') || found.scripts.includes('Latn') : found.scripts.includes('Latn'))) {
    c.add('OMNI_THEME_UNKNOWN_FONT', `"${found.family}" has no Latin letters, so it cannot set English text.`, path);
  }
  return found.family;
}

function checkType(c: Checker, value: unknown, path: string): ThemeType {
  const t =
    c.object(value, path, ['families', 'labelFamily', 'scale', 'weights', 'tracking', 'lineHeight', 'quote']) ?? {};
  const fam = c.object(t.families, `${path}.families`, ['display', 'body', 'mono', 'math']) ?? {};
  const scale =
    c.object(t.scale, `${path}.scale`, ['display', 'headline', 'title', 'body', 'caption', 'label', 'code']) ?? {};
  const weights = c.object(t.weights, `${path}.weights`, ['display', 'headline', 'title', 'body', 'strong']) ?? {};
  const tracking = c.object(t.tracking, `${path}.tracking`, ['display', 'headline', 'title', 'body', 'label']) ?? {};
  const lh = c.object(t.lineHeight, `${path}.lineHeight`, ['display', 'body']) ?? {};
  const quote = c.object(t.quote, `${path}.quote`, ['family', 'italic']) ?? {};
  const size = (k: string): number => c.number(scale[k], `${path}.scale.${k}`, 8, 400);
  const weight = (k: string): number => c.number(weights[k], `${path}.weights.${k}`, 1, 1000);
  const track = (k: string): number => c.number(tracking[k], `${path}.tracking.${k}`, -0.2, 0.5);
  if (quote.italic !== undefined && typeof quote.italic !== 'boolean') {
    c.add('OMNI_THEME_INVALID', `${path}.quote.italic must be true or false.`, `${path}.quote.italic`);
  }
  return {
    families: {
      display: checkFamily(c, fam.display, `${path}.families.display`, false),
      body: checkFamily(c, fam.body, `${path}.families.body`, false),
      mono: checkFamily(c, fam.mono, `${path}.families.mono`, false),
      math: checkFamily(c, fam.math, `${path}.families.math`, true),
    },
    labelFamily: c.oneOf(t.labelFamily, `${path}.labelFamily`, ['body', 'display', 'mono']),
    scale: {
      display: size('display'),
      headline: size('headline'),
      title: size('title'),
      body: size('body'),
      caption: size('caption'),
      label: size('label'),
      code: size('code'),
    },
    weights: {
      display: weight('display'),
      headline: weight('headline'),
      title: weight('title'),
      body: weight('body'),
      strong: weight('strong'),
    },
    tracking: {
      display: track('display'),
      headline: track('headline'),
      title: track('title'),
      body: track('body'),
      label: track('label'),
    },
    lineHeight: {
      display: c.number(lh.display, `${path}.lineHeight.display`, 0.8, 3),
      body: c.number(lh.body, `${path}.lineHeight.body`, 0.8, 3),
    },
    quote: {
      family: c.oneOf(quote.family, `${path}.quote.family`, ['body', 'display']),
      italic: quote.italic === true,
    },
  };
}

function checkShape(c: Checker, value: unknown, path: string): ThemeShape {
  const s = c.object(value, path, ['radius', 'stroke', 'corner'], ['dash']) ?? {};
  const radius = c.object(s.radius, `${path}.radius`, ['sm', 'md', 'lg']) ?? {};
  const stroke = c.object(s.stroke, `${path}.stroke`, ['thin', 'regular', 'bold']) ?? {};
  const r = (k: string): number => c.number(radius[k], `${path}.radius.${k}`, 0, 400);
  const w = (k: string): number => c.number(stroke[k], `${path}.stroke.${k}`, 0, 60);
  return {
    radius: { sm: r('sm'), md: r('md'), lg: r('lg') },
    stroke: { thin: w('thin'), regular: w('regular'), bold: w('bold') },
    corner: c.oneOf(s.corner, `${path}.corner`, ['sharp', 'round', 'pill']),
    dash: s.dash === undefined ? [] : c.numbers(s.dash, `${path}.dash`, 0, 400),
  };
}

function checkTexture(c: Checker, value: unknown, path: string): ThemeTexture {
  if (value === undefined) return { grain: 0, paper: 0, scanlines: 0 };
  const t = c.object(value, path, [], ['grain', 'paper', 'scanlines']) ?? {};
  const n = (k: string): number => (t[k] === undefined ? 0 : c.number(t[k], `${path}.${k}`, 0, 1));
  return { grain: n('grain'), paper: n('paper'), scanlines: n('scanlines') };
}

function checkSpring(c: Checker, value: unknown, path: string): ThemeSpring {
  const s = c.object(value, path, ['stiffness', 'damping', 'mass']) ?? {};
  const stiffness = c.number(s.stiffness, `${path}.stiffness`, 0, 5000);
  const mass = c.number(s.mass, `${path}.mass`, 0, 100);
  if (typeof s.stiffness === 'number' && s.stiffness <= 0) {
    c.add('OMNI_THEME_BAD_MOTION', `${path}.stiffness must be above 0.`, `${path}.stiffness`);
  }
  if (typeof s.mass === 'number' && s.mass <= 0)
    c.add('OMNI_THEME_BAD_MOTION', `${path}.mass must be above 0.`, `${path}.mass`);
  return { stiffness, damping: c.number(s.damping, `${path}.damping`, 0, 1000), mass };
}

function checkEasing(c: Checker, value: unknown, path: string): Easing {
  try {
    compileEasing(value as Easing);
    return value as Easing;
  } catch (error) {
    c.add('OMNI_THEME_BAD_MOTION', `${path}: ${(error as Error).message}`, path);
    return 'linear';
  }
}

function checkMotion(c: Checker, value: unknown, path: string): ThemeMotion {
  const m = c.object(value, path, ['easing', 'spring', 'duration', 'stagger', 'overshoot', 'camera']) ?? {};
  const easing = c.object(m.easing, `${path}.easing`, ['enter', 'exit', 'move', 'emphasis']) ?? {};
  const spring = c.object(m.spring, `${path}.spring`, ['gentle', 'snappy', 'bouncy']) ?? {};
  const duration = c.object(m.duration, `${path}.duration`, ['fast', 'base', 'slow']) ?? {};
  const d = (k: string): number => {
    const v = c.number(duration[k], `${path}.duration.${k}`, 0, 10);
    if (typeof duration[k] === 'number' && duration[k] <= 0) {
      c.add('OMNI_THEME_BAD_MOTION', `${path}.duration.${k} must be above 0 seconds.`, `${path}.duration.${k}`);
    }
    return v;
  };
  const e = (k: string): Easing => checkEasing(c, easing[k], `${path}.easing.${k}`);
  return {
    easing: { enter: e('enter'), exit: e('exit'), move: e('move'), emphasis: e('emphasis') },
    spring: {
      gentle: checkSpring(c, spring.gentle, `${path}.spring.gentle`),
      snappy: checkSpring(c, spring.snappy, `${path}.spring.snappy`),
      bouncy: checkSpring(c, spring.bouncy, `${path}.spring.bouncy`),
    },
    duration: { fast: d('fast'), base: d('base'), slow: d('slow') },
    stagger: c.number(m.stagger, `${path}.stagger`, 0, 2),
    overshoot: c.oneOf(m.overshoot, `${path}.overshoot`, ['none', 'subtle', 'playful']),
    camera: c.oneOf(m.camera, `${path}.camera`, ['locked', 'drift', 'push']),
  };
}

function checkSound(c: Checker, value: unknown, path: string): ThemeSound {
  if (value === undefined) return { sounds: {} };
  const s = c.object(value, path, ['sounds'], ['gain']) ?? {};
  const out: ThemeSound = { sounds: {} };
  if (s.gain !== undefined) out.gain = c.number(s.gain, `${path}.gain`, -60, 24);
  const sounds = s.sounds;
  if (sounds === null || typeof sounds !== 'object' || Array.isArray(sounds)) {
    if (sounds !== undefined)
      c.add('OMNI_THEME_BAD_SOUND', `${path}.sounds must map roles to { preset }.`, `${path}.sounds`);
    return out;
  }
  for (const [role, raw] of Object.entries(sounds as Obj)) {
    const at = `${path}.sounds.${role}`;
    if (!(SOUND_ROLES as readonly string[]).includes(role)) {
      c.add('OMNI_THEME_BAD_SOUND', `Unknown sound role "${role}".${didYouMean(role, SOUND_ROLES)}`, at);
      continue;
    }
    const e = c.object(raw, at, ['preset'], ['gain', 'pitch']);
    if (e === null) continue;
    if (typeof e.preset !== 'string' || !(PRESET_NAMES as readonly string[]).includes(e.preset)) {
      c.add(
        'OMNI_THEME_BAD_SOUND',
        `Unknown preset ${show(e.preset)}.${typeof e.preset === 'string' ? didYouMean(e.preset, PRESET_NAMES) : ''}`,
        `${at}.preset`,
      );
      continue;
    }
    const entry: ThemeSoundEntry = { preset: e.preset as ThemeSoundEntry['preset'] };
    if (e.gain !== undefined) entry.gain = c.number(e.gain, `${at}.gain`, -60, 24);
    if (e.pitch !== undefined) entry.pitch = c.number(e.pitch, `${at}.pitch`, -48, 48);
    out.sounds[role as keyof ThemeSound['sounds']] = entry;
  }
  return out;
}

function checkCaption(c: Checker, value: unknown, path: string): ThemeCaption {
  const d = DEFAULT_CAPTION;
  if (value === undefined) return { ...d, padding: [...d.padding] as [number, number] };
  const k = c.object(value, path, [], Object.keys(d)) ?? {};
  const pick = <T>(key: keyof ThemeCaption, check: (v: unknown) => T, fallback: T): T =>
    k[key] === undefined ? fallback : check(k[key]);
  const padding =
    k.padding === undefined ? d.padding : (c.numbers(k.padding, `${path}.padding`, 0, 400, 2) as [number, number]);
  return {
    mode: pick('mode', (v) => c.oneOf(v, `${path}.mode`, ['plain', 'highlight', 'karaoke']), d.mode),
    family: pick('family', (v) => c.oneOf(v, `${path}.family`, ['body', 'display', 'mono']), d.family),
    size: pick('size', (v) => c.number(v, `${path}.size`, 12, 200), d.size),
    weight: pick('weight', (v) => c.number(v, `${path}.weight`, 1, 1000), d.weight),
    color: pick('color', (v) => c.oneOf(v, `${path}.color`, TEXT_ROLES), d.color),
    highlight: pick('highlight', (v) => c.oneOf(v, `${path}.highlight`, TEXT_ROLES), d.highlight),
    background: pick('background', (v) => c.oneOf(v, `${path}.background`, ['surface', 'bg', 'none']), d.background),
    backgroundOpacity: pick(
      'backgroundOpacity',
      (v) => c.number(v, `${path}.backgroundOpacity`, 0, 1),
      d.backgroundOpacity,
    ),
    padding,
    radius: pick('radius', (v) => c.number(v, `${path}.radius`, 0, 200), d.radius),
  };
}

/** Check a theme and build its stored form. Collects every problem; never throws. */
export function validateTheme(input: unknown): ThemeValidation {
  const c = new Checker();
  const t = c.object(
    input,
    'theme',
    ['id', 'name', 'mode', 'colors', 'type', 'shape', 'motion'],
    ['description', 'texture', 'sound', 'caption'],
  );
  if (t === null) return { ok: false, theme: null, issues: c.issues };
  if (typeof t.id === 'string' && !ID.test(t.id)) {
    c.add('OMNI_THEME_BAD_ID', `Theme id ${show(t.id)} is not lower case letters, digits and hyphens.`, 'theme.id');
  } else if (t.id !== undefined && typeof t.id !== 'string') {
    c.add('OMNI_THEME_BAD_ID', `Theme id must be a string, got ${show(t.id)}.`, 'theme.id');
  }
  if (t.name !== undefined && (typeof t.name !== 'string' || t.name.trim() === '')) {
    c.add('OMNI_THEME_INVALID', 'theme.name must be a non-empty string.', 'theme.name');
  }
  if (t.description !== undefined && typeof t.description !== 'string') {
    c.add('OMNI_THEME_INVALID', 'theme.description must be a string.', 'theme.description');
  }
  const mode = c.oneOf(t.mode, 'theme.mode', ['light', 'dark']);
  const colorsIn = c.object(t.colors, 'theme.colors', COLOR_ROLES) ?? {};
  const colors = {} as Record<ColorRole, ThemeColor>;
  for (const role of COLOR_ROLES) {
    colors[role] =
      colorsIn[role] === undefined
        ? { oklch: [0.5, 0, 0], srgb: '#808080' }
        : checkColor(c, colorsIn[role], `theme.colors.${role}`);
  }
  const theme: Theme = {
    id: String(t.id),
    name: String(t.name),
    description: typeof t.description === 'string' ? t.description : '',
    mode,
    colors,
    type: checkType(c, t.type, 'theme.type'),
    shape: checkShape(c, t.shape, 'theme.shape'),
    texture: checkTexture(c, t.texture, 'theme.texture'),
    motion: checkMotion(c, t.motion, 'theme.motion'),
    sound: checkSound(c, t.sound, 'theme.sound'),
    caption: checkCaption(c, t.caption, 'theme.caption'),
  };
  if (c.issues.length > 0) return { ok: false, theme: null, issues: c.issues };
  return { ok: true, theme, issues: [] };
}
