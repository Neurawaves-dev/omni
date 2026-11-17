import { fakeProvider, type SpeechProvider } from '@omni/speech/core';
import { describe, expect, it } from 'vitest';
import { parseUnits } from '../stream/cue-stream.ts';
import { speakUnit } from './speak.ts';

describe('speakUnit', () => {
  it('sends Arabic numbers as words and times the written tokens, so a cue after a digit lands on its word', async () => {
    const inner = fakeProvider({ audio: 'silent', sampleRate: 16_000 });
    const sent: string[] = [];
    const speech: SpeechProvider = {
      ...inner,
      synthesize: (request) => {
        sent.push(request.text);
        return inner.synthesize(request);
      },
    };
    const units = parseUnits('ثلاث تصنع مثلثا. ٤ {show sq}تصنع مربعا بنسبة ٣٫٥٪.');
    const unit = units[1];
    expect(unit?.words.map((w) => w.text)).toEqual(['٤', 'تصنع', 'مربعا', 'بنسبة', '٣٫٥٪.']);
    const spoken = await speakUnit(unit as NonNullable<typeof unit>, {
      speech,
      lang: 'ar',
      signal: new AbortController().signal,
    });
    expect(sent).toEqual(['أربعة تصنع مربعا بنسبة ثلاثة فاصلة خمسة بالمئة.']);
    expect(spoken.words).toHaveLength(5);
    expect(spoken.words.every((w) => w.source === 'exact')).toBe(true);
    const word = spoken.words[1];
    expect(spoken.timed[0]?.start).toBeCloseTo(word?.start as number, 9);
    // Other languages are sent as written.
    await speakUnit(parseUnits('Two make 4.')[0] as NonNullable<(typeof units)[0]>, {
      speech,
      lang: 'en',
      signal: new AbortController().signal,
    });
    expect(sent[1]).toBe('Two make 4.');
  });
});
