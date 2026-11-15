/**
 * Sound palettes: which sound a composition plays for each kind of moment.
 * A theme (T15) ships a palette that maps roles to presets or recipes, with
 * gain and pitch adjustments; roles it leaves out fall back to the default
 * palette.
 */
import { didYouMean, type OmniError } from '@omni/core';
import { audioError } from '../errors.ts';
import { isPresetName, PRESET_NAMES, PRESETS, type PresetName } from './presets.ts';
import { checkRecipe, type SynthRecipe } from './recipe.ts';

/** The moments a palette covers. */
export const SOUND_ROLES = [
  'transition',
  'swipe',
  'appear',
  'click',
  'tick',
  'build',
  'hit',
  'highlight',
  'typing',
  'success',
  'error',
  'notify',
] as const;

export type SoundRole = (typeof SOUND_ROLES)[number];

export type PaletteSound = {
  /** A preset name, or an inline recipe. */
  sound: PresetName | SynthRecipe;
  /** dB added to the sound. Default 0. */
  gain?: number;
  /** Semitones of transposition. Default 0. */
  pitch?: number;
};

export type SoundPalette = {
  id: string;
  /** dB applied to every sound of the palette. Default 0. */
  gain?: number;
  sounds: Partial<Record<SoundRole, PaletteSound>>;
};

/** The default palette: each role plays the preset of the same character. */
export const DEFAULT_PALETTE: SoundPalette = {
  id: 'default',
  sounds: {
    transition: { sound: 'whoosh' },
    swipe: { sound: 'swoosh' },
    appear: { sound: 'pop' },
    click: { sound: 'click' },
    tick: { sound: 'tick' },
    build: { sound: 'riser' },
    hit: { sound: 'impact' },
    highlight: { sound: 'chime' },
    typing: { sound: 'typing' },
    success: { sound: 'success' },
    error: { sound: 'error' },
    notify: { sound: 'notification' },
  },
};

/** A palette's sound for a role, resolved: the recipe, plus the gain and pitch to play it with. */
export type ResolvedSound = { recipe: SynthRecipe; preset: PresetName | null; gain: number; pitch: number };

/** Check a palette; every problem is added to `issues`. */
export function checkPalette(palette: unknown, issues: OmniError[], path = 'palette'): void {
  const bad = (message: string, at: string) => issues.push(audioError('OMNI_AUDIO_BAD_PALETTE', message, { path: at }));
  if (palette === null || typeof palette !== 'object' || Array.isArray(palette)) {
    bad('A palette must be { id, sounds }.', path);
    return;
  }
  const p = palette as Partial<SoundPalette>;
  if (typeof p.id !== 'string' || p.id.length === 0) bad('id must be a non-empty string.', `${path}.id`);
  if (p.gain !== undefined && (typeof p.gain !== 'number' || !Number.isFinite(p.gain)))
    bad('gain must be a number of dB.', `${path}.gain`);
  if (p.sounds === null || typeof p.sounds !== 'object' || Array.isArray(p.sounds)) {
    bad('sounds must map roles to { sound, gain?, pitch? }.', `${path}.sounds`);
    return;
  }
  for (const [role, entry] of Object.entries(p.sounds)) {
    const at = `${path}.sounds.${role}`;
    if (!(SOUND_ROLES as readonly string[]).includes(role)) {
      bad(`Unknown role "${role}".${didYouMean(role, SOUND_ROLES)}`, at);
      continue;
    }
    if (entry === null || typeof entry !== 'object') {
      bad('An entry must be { sound, gain?, pitch? }.', at);
      continue;
    }
    const sound = (entry as PaletteSound).sound;
    if (typeof sound === 'string') {
      if (!isPresetName(sound)) bad(`Unknown preset "${sound}".${didYouMean(sound, PRESET_NAMES)}`, `${at}.sound`);
    } else {
      checkRecipe(sound, `${at}.sound`, issues);
    }
    for (const key of ['gain', 'pitch'] as const) {
      const v = (entry as PaletteSound)[key];
      if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v)))
        bad(`${key} must be a number.`, `${at}.${key}`);
    }
  }
}

/** The sound a palette plays for a role. Roles the palette leaves out come from the default palette. */
export function paletteSound(role: SoundRole, palette: SoundPalette = DEFAULT_PALETTE): ResolvedSound {
  if (!(SOUND_ROLES as readonly string[]).includes(role)) {
    throw audioError('OMNI_AUDIO_BAD_PALETTE', `Unknown sound role "${role}".${didYouMean(role, SOUND_ROLES)}`);
  }
  const issues: OmniError[] = [];
  checkPalette(palette, issues);
  if (issues[0] !== undefined) throw issues[0];
  const own = palette.sounds[role];
  const entry = own ?? (DEFAULT_PALETTE.sounds[role] as PaletteSound);
  const preset = typeof entry.sound === 'string' ? entry.sound : null;
  const recipe = typeof entry.sound === 'string' ? PRESETS[entry.sound] : entry.sound;
  return {
    recipe,
    preset,
    gain: (palette.gain ?? 0) + (entry.gain ?? 0),
    pitch: entry.pitch ?? 0,
  };
}
