/**
 * A theme's sound palette as @omni/audio reads it: `sfx('appear', at, { palette: soundPalette(theme) })`.
 */
import type { SoundPalette } from '@omni/audio';
import type { Theme } from './types.ts';

/** The theme's sound entries as an @omni/audio palette. Roles the theme leaves out play the default palette's sounds. */
export function soundPalette(theme: Theme): SoundPalette {
  const sounds: SoundPalette['sounds'] = {};
  for (const [role, entry] of Object.entries(theme.sound.sounds)) {
    sounds[role as keyof typeof sounds] = {
      sound: entry.preset,
      ...(entry.gain === undefined ? {} : { gain: entry.gain }),
      ...(entry.pitch === undefined ? {} : { pitch: entry.pitch }),
    };
  }
  return { id: theme.id, ...(theme.sound.gain === undefined ? {} : { gain: theme.sound.gain }), sounds };
}
