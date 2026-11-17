/**
 * The narration of the speech reference scene: an English cue script, the
 * word map the fake translator uses to re-voice it in Arabic, and the
 * deterministic fake-provider settings both narrations are made with.
 * spine/make-narration.ts writes them to assets/; the scene reads the JSON.
 */
import {
  fakeProvider,
  fakeTranslator,
  type NarrationResult,
  narrate,
  revoice,
  type SpeechProvider,
} from '@omni/speech';

/** Cues sit before the word they fire on; `@end +0.2s` fires 0.2 s after the previous word ends; `~` spans to the next cue. */
export const SCRIPT_EN =
  '{mark intro}Every shape starts from a {show dot}point. Two dots draw a {show line}line. {pause 0.3}Three make a {show tri ~}triangle. 4 make a {show square}square. {show title @end +0.2s}Geometry, word by word.';

/** Word map of the fake translator (exact tokens first, then lower-case words; "" drops a word). */
export const AR_WORDS: Record<string, string> = {
  every: 'كل',
  shape: 'شكل',
  starts: 'يبدأ',
  from: 'من',
  a: '',
  'point.': 'نقطة.',
  two: 'نقطتان',
  dots: '',
  draw: 'ترسمان',
  'line.': 'خطا.',
  three: 'ثلاث',
  make: 'تصنع',
  'triangle.': 'مثلثا.',
  '4': '٤',
  'square.': 'مربعا.',
  geometry: 'الهندسة',
  word: 'كلمة',
  by: '',
  'word.': 'بكلمة.',
};

/** 16 kHz is plenty for formant speech and keeps the committed WAVs small. */
export const NARRATION_RATE = 16_000;
export const NARRATION_SPEED = 1.2;
export const VOICES = { en: 'narrator', ar: 'narrator-ar' } as const;
/**
 * Word starts after a pause snap to the sound (T7c). The fake voice's times are exact, so nothing moves; a real
 * voice's narration made for this scene (T7b) gets its cues on the sound.
 */
export const NARRATION_SNAP = { maxShiftMs: 2000 } as const;

export function narrationProvider(): SpeechProvider & ReturnType<typeof fakeProvider> {
  return fakeProvider({ sampleRate: NARRATION_RATE });
}

/** Both narrations: the English script, and its Arabic re-voicing through the fake translator. */
export async function makeNarrations(
  provider = narrationProvider(),
): Promise<{ en: NarrationResult; ar: NarrationResult; arScript: string }> {
  const en = await narrate(SCRIPT_EN, {
    provider,
    lang: 'en',
    voice: VOICES.en,
    speed: NARRATION_SPEED,
    snapToOnsets: NARRATION_SNAP,
  });
  const ar = await revoice(SCRIPT_EN, {
    provider,
    translator: fakeTranslator(AR_WORDS),
    from: 'en',
    to: 'ar',
    voice: VOICES.ar,
    speed: NARRATION_SPEED,
    snapToOnsets: NARRATION_SNAP,
  });
  return { en, ar: ar.narration, arScript: ar.script };
}
