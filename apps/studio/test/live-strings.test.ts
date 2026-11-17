/** The live lesson page's words in English and Arabic (audit T36 F08): digits, money, cue names and the Arabic problems. */
import { describe, expect, it } from 'vitest';
import { describe as explain, micProblem } from '../browser/live/problems.ts';
import { clock, cueName, digits, money, words } from '../browser/live/strings.ts';
import type { Budget } from '../browser/session.ts';

const scope = (spentUsd: number, capUsd: number) => ({
  spentUsd,
  capUsd,
  remainingUsd: Math.max(0, capUsd - spentUsd),
});

describe('digits and money', () => {
  it('keeps English as it is and writes Arabic numbers in Arabic-Indic digits', () => {
    expect(digits('1/2 and 3:05', 'en')).toBe('1/2 and 3:05');
    expect(digits('1/2', 'ar')).toBe('١/٢');
    expect(digits('120 كم', 'ar')).toBe('١٢٠ كم');
    expect(digits('0.04 and 1,250.5.', 'ar')).toBe('٠٫٠٤ and ١٬٢٥٠٫٥.');
  });

  it('writes amounts as dollars in Arabic, under a cent included', () => {
    expect(money('$9.97', 'en')).toBe('$9.97');
    expect(money('$9.97', 'ar')).toBe('٩٫٩٧ دولار');
    expect(money('under $0.01', 'ar')).toBe('أقل من ٠٫٠١ دولار');
    expect(money('$0.035 a minute', 'ar')).toBe('٠٫٠٣٥ دولار a minute');
  });

  it('writes the clock in the lesson’s digits', () => {
    expect(clock(125)).toBe('2:05');
    expect(clock(125, 'ar')).toBe('٢:٠٥');
    expect(clock(-3, 'ar')).toBe('٠:٠٠');
  });
});

describe('cue names', () => {
  it('names a cue in words instead of its id', () => {
    expect(cueName({ verb: 'pulse', args: ['bar-1'] }, 'en')).toBe('Highlight bar 1');
    expect(cueName({ verb: 'show', args: ['label-3'] }, 'en')).toBe('Show the label 3/4');
    expect(cueName({ verb: 'pulse', args: ['fill-3'] }, 'ar')).toBe('إبراز ثلاثة الأرباع');
    expect(cueName({ verb: 'show', args: ['label-3'] }, 'ar')).toBe('إظهار التسمية ٣/٤');
    expect(cueName({ verb: 'move', args: ['car', '1080', '400', '3'] }, 'ar')).toBe('تحريك السيارة');
  });

  it('names every part of every board in both languages', () => {
    const ids = ['tri', 'base', 'height', 'formula', 'plus', 'equals', 'road', 'car', 'finish', 'finish-label']
      .concat(['distance', 'distance-label', 'time-label'])
      .concat([1, 2, 3].flatMap((n) => [`bar-${n}`, `fill-${n}`, `label-${n}`]));
    for (const id of ids) {
      expect(cueName({ verb: 'show', args: [id] }, 'ar'), id).not.toMatch(/[a-z]/i);
      expect(cueName({ verb: 'show', args: [id] }, 'en'), id).not.toContain('-');
    }
  });

  it('keeps an id no board has, and a verb it does not know', () => {
    expect(cueName({ verb: 'show', args: ['extra-part'] }, 'en')).toBe('Show extra part');
    expect(cueName({ verb: 'spin', args: [] }, 'ar')).toBe('spin');
  });
});

describe('the page’s words', () => {
  it('has the same keys in both languages, with no English left in the Arabic labels', () => {
    const en = words('en');
    const ar = words('ar');
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(ar.controls.mic).sort()).toEqual(Object.keys(en.controls.mic).sort());
    for (const label of [
      ar.title,
      ar.transcript.title,
      ar.cues.title,
      ar.controls.talk,
      ar.controls.send,
      ar.setup.start,
    ]) {
      expect(label).not.toMatch(/[a-z]/i);
    }
  });

  it('isolates the step number with its colon and counts in Arabic forms', () => {
    expect(words('en').step(2, 3)).toBe('Step 2 of 3:');
    expect(words('ar').step(2, 3)).toBe('الخطوة ٢ من ٣:');
    expect(words('ar').cues.count(0)).toBe('لا شيء بعد');
    expect(words('ar').cues.count(12)).toBe('١٢ حتى الآن');
    expect(words('ar').setup.turns(1)).toBe('استمر جولة واحدة.');
    expect(words('ar').setup.turns(2)).toBe('استمر جولتين.');
    expect(words('ar').setup.turns(4)).toBe('استمر ٤ جولات.');
    expect(words('ar').setup.turns(11)).toBe('استمر ١١ جولة.');
  });
});

describe('problems in Arabic', () => {
  const budget = (over: Partial<Budget> = {}): Budget => ({ studio: scope(1, 50), user: scope(1, 10), ...over });
  const spent = { code: 'OMNI_LIVE_MODEL', details: { status: 402 } };

  it('says whose budget is spent, with the amount in Arabic', () => {
    const p = explain(spent, budget({ user: scope(10, 10) }), 'ar');
    expect(p).toMatchObject({ kind: 'budget', title: 'نفدت الميزانية' });
    expect(p?.body).toBe('نفد حدّك البالغ ١٠٫٠٠ دولار. يستطيع المالك رفعه.');
  });

  it('keeps the same kinds and retries as in English', () => {
    for (const error of [spent, { details: { status: 429 } }, { details: { status: 503 } }, new TypeError('x'), {}]) {
      const en = explain(error, budget(), 'en');
      const ar = explain(error, budget(), 'ar');
      expect(ar?.kind).toBe(en?.kind);
      expect(ar?.retry).toBe(en?.retry);
      expect(ar?.title).not.toMatch(/[a-z]/i);
    }
    expect(micProblem('missing', 'ar')).toMatchObject({ kind: 'mic', title: 'لم يُعثر على ميكروفون' });
    expect(micProblem('missing')).toMatchObject({ kind: 'mic', title: 'No microphone found' });
  });
});
