/**
 * The default voice activity detector: frame energy against a noise floor
 * that it learns, with a minimum speech length before it calls a start and a
 * hangover before it calls an end. No model, no download; good enough to
 * stop the tutor when someone talks over it in a quiet room. Pure and
 * deterministic.
 */
import type { VadDecision, VadDetector } from './types.ts';

export type EnergyVadOptions = {
  /** Default 16000. */
  sampleRate?: number;
  /** Samples per frame. Default 512 (32 ms at 16 kHz). */
  frameSize?: number;
  /** Frames quieter than this (dBFS) are never speech. Default -50. */
  threshold?: number;
  /** Speech must be this many dB above the noise floor. Default 10. */
  margin?: number;
  /** Seconds of speech before a start. Default 0.12. */
  minSpeech?: number;
  /** Seconds of quiet before an end. Default 0.5. */
  hangover?: number;
};

export function energyVad(options: EnergyVadOptions = {}): VadDetector & { readonly floor: number } {
  const sampleRate = options.sampleRate ?? 16_000;
  const frameSize = options.frameSize ?? 512;
  const threshold = options.threshold ?? -50;
  const margin = options.margin ?? 10;
  const frameSeconds = frameSize / sampleRate;
  const minFrames = Math.max(1, Math.round((options.minSpeech ?? 0.12) / frameSeconds));
  const hangFrames = Math.max(1, Math.round((options.hangover ?? 0.5) / frameSeconds));
  let floor = -70;
  let speaking = false;
  let run = 0;
  return {
    id: 'energy',
    frameSize,
    sampleRate,
    get floor() {
      return floor;
    },
    process(frame): VadDecision {
      let sum = 0;
      for (let i = 0; i < frame.length; i++) sum += (frame[i] as number) ** 2;
      const db = 10 * Math.log10(sum / Math.max(1, frame.length) + 1e-12);
      const voiced = db > threshold && db > floor + margin;
      // The floor falls fast to quiet frames and rises slowly, so speech does not pull it up.
      if (!voiced) floor = db < floor ? floor + (db - floor) * 0.5 : floor + (db - floor) * 0.02;
      if (!speaking) {
        run = voiced ? run + 1 : 0;
        if (run >= minFrames) {
          speaking = true;
          run = 0;
          return 'start';
        }
      } else {
        run = voiced ? 0 : run + 1;
        if (run >= hangFrames) {
          speaking = false;
          run = 0;
          return 'end';
        }
      }
      return null;
    },
    reset() {
      floor = -70;
      speaking = false;
      run = 0;
    },
  };
}
