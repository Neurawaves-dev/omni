/** The engine's fixed format: 48 kHz, processed in blocks of 128 frames (one AudioWorklet render quantum). */
export const SAMPLE_RATE = 48_000;
export const BLOCK = 128;
/** Every mix is stereo. Mono sources play the same signal in both channels. */
export const CHANNELS = 2;

/** Decibels to a linear gain. Values at or below -120 dB are silence. */
export function dbToGain(db: number): number {
  return db <= -120 ? 0 : 10 ** (db / 20);
}

/** A linear gain or amplitude to decibels (-Infinity for 0). */
export function gainToDb(gain: number): number {
  return 20 * Math.log10(gain);
}

/** Seconds to the nearest sample index at 48 kHz. */
export function toSample(seconds: number): number {
  return Math.round(seconds * SAMPLE_RATE);
}

/** The frequency of a MIDI note in Hz (A4 = note 69 = 440 Hz). */
export function midiToHz(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

/** Flush values too small to hear to zero, so recursive filters never run on denormals. */
export function flush(value: number): number {
  return value > 1e-25 || value < -1e-25 ? value : 0;
}
