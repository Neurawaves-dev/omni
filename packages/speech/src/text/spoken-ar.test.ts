import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildCaptions } from '../captions/build.ts';
import { fakeProvider } from '../fake/fake-provider.ts';
import { planChunks } from '../narrate/chunks.ts';
import { narrate } from '../narrate/narrate.ts';
import { parseScript } from '../script/parse.ts';
import { planScript } from '../script/plan.ts';
import { normalizeToken } from './normalize.ts';
import { spellArabicNumbers, spokenText } from './spoken-ar.ts';

describe('Arabic numbers written as words', () => {
  it('spells the numbers of the T7b table, in both digit sets, and keeps what is around them', () => {
    const cases: [string, string][] = [
      ['٤', 'أربعة'],
      ['4', 'أربعة'],
      ['مثلثا. ٤ تصنع', 'مثلثا. أربعة تصنع'],
      ['١٩٩٩', 'ألف وتسعمئة وتسعة وتسعون'],
      ['1999', 'ألف وتسعمئة وتسعة وتسعون'],
      ['۱۹۹۹', 'ألف وتسعمئة وتسعة وتسعون'],
      ['3.5%', 'ثلاثة فاصلة خمسة بالمئة'],
      ['٣٫٥٪', 'ثلاثة فاصلة خمسة بالمئة'],
      ['50 %', 'خمسون بالمئة'],
      ['50%', 'خمسون بالمئة'],
      ['(١٠٪)،', '(عشرة بالمئة)،'],
      ['1,250', 'ألف ومئتان وخمسون'],
      ['١٬٢٥٠', 'ألف ومئتان وخمسون'],
      ['$5.99', 'خمسة فاصلة تسعة وتسعون دولار'],
      ['-2', 'سالب اثنان'],
      ['10:30', 'عشرة وثلاثون'],
      ['١٠:٠٠', 'عشرة'],
      ['15/11/2026', 'خمسة عشر نوفمبر ألفان وستة وعشرون'],
      ['١٥/١١/٢٠٢٦', 'خمسة عشر نوفمبر ألفان وستة وعشرون'],
      ['2026-11-15', 'خمسة عشر نوفمبر ألفان وستة وعشرون'],
      ['يوم 1/3/2024.', 'يوم واحد مارس ألفان وأربعة وعشرون.'],
      ['7-3', 'سبعة-ثلاثة'],
      ['ب50%', 'بخمسون بالمئة'],
    ];
    for (const [text, spoken] of cases) expect(spellArabicNumbers(text), text).toBe(spoken);
  });

  it('leaves text it does not handle as written', () => {
    for (const text of [
      'كل شكل يبدأ من نقطة.',
      '',
      '2x',
      '15th',
      'mp3',
      '٣أ',
      '3/4',
      '٣/٤',
      '31/2/2026',
      '15/13/2026',
      '25:00',
      '10:75',
      '10:30:15',
      'hello 12abc',
      '[٣ ثوان] مرحبا',
    ]) {
      expect(spellArabicNumbers(text), text).toBe(text);
    }
    expect(spellArabicNumbers('[٣ ثوان] ٣ ثوان')).toBe('[٣ ثوان] ثلاثة ثوان');
    // Spelling twice changes nothing.
    const once = spellArabicNumbers('في 2024 زاد 50% وفي 15/11/2026');
    expect(spellArabicNumbers(once)).toBe(once);
  });

  it('is applied for Arabic only', () => {
    expect(spokenText('4 and 5', 'en')).toBe('4 and 5');
    expect(spokenText('4 et 5', 'fr')).toBe('4 et 5');
    expect(spokenText('٤ و٥', 'ar')).toBe('أربعة وخمسة');
    expect(spokenText('٤ و٥', 'ar-EG')).toBe('أربعة وخمسة');
    expect(spokenText('٤ و٥')).toBe('٤ و٥');
  });

  it('property: a written token and the text spoken for it normalize to the same parts', () => {
    const digits = fc
      .array(fc.constantFrom(...'0123456789٠١٢٣٤٥٦٧٨٩'.split('')), { minLength: 1, maxLength: 7 })
      .map((d) => d.join(''));
    const number = fc.oneof(
      digits,
      fc.tuple(digits, fc.constantFrom('.', '٫'), digits).map((p) => p.join('')),
      fc
        .tuple(fc.integer({ min: 1, max: 31 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1900, max: 2100 }))
        .map(([d, m, y]) => `${d}/${m}/${y}`),
      fc
        .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
        .map(([h, m]) => `${h}:${String(m).padStart(2, '0')}`),
    );
    const token = fc
      .tuple(
        fc.constantFrom('', '-', '$'),
        number,
        fc.constantFrom('', '%', '٪', ' %'),
        fc.constantFrom('', '.', '،', '؟'),
      )
      .map((p) => p.join(''));
    fc.assert(
      fc.property(token, (t) => {
        const spoken = spokenText(t, 'ar');
        expect(normalizeToken(spoken, 'ar')).toEqual(normalizeToken(t, 'ar'));
        expect(spokenText(spoken, 'ar')).toBe(spoken);
      }),
      { numRuns: 400 },
    );
  });
});

const SCRIPT = 'ثلاث تصنع مثلثا. ٤ {show sq}تصنع مربعا. نمو ٣٫٥٪ في {show yr}2024.';

describe('narrate sends Arabic numbers as words and keeps the written tokens', () => {
  it('sends the spoken text, shows the written text, and resolves every cue on its word', async () => {
    const provider = fakeProvider({ sampleRate: 16_000 });
    const sent: string[] = [];
    const spy = {
      ...provider,
      synthesize: (request: Parameters<typeof provider.synthesize>[0]) => {
        sent.push(request.text);
        return provider.synthesize(request);
      },
    };
    const n = await narrate(SCRIPT, { provider: spy, lang: 'ar' });
    expect(sent).toEqual(['ثلاث تصنع مثلثا. أربعة تصنع مربعا. نمو ثلاثة فاصلة خمسة بالمئة في ألفان وأربعة وعشرون.']);
    expect(n.requests[0]?.text).toBe(sent[0]);
    // The narration's words, its script and its captions keep what was written.
    expect(n.words.map((w) => w.text)).toEqual([
      'ثلاث',
      'تصنع',
      'مثلثا.',
      '٤',
      'تصنع',
      'مربعا.',
      'نمو',
      '٣٫٥٪',
      'في',
      '2024.',
    ]);
    expect(n.script).toBe(SCRIPT);
    const captions = buildCaptions(n.words, { lang: 'ar' });
    expect(captions.map((c) => c.text).join(' ')).toContain('٤');
    expect(captions.map((c) => c.text).join(' ')).toContain('٣٫٥٪');
    // Every spoken word maps back to its written token: all words matched, each timed by its own spoken words.
    expect(n.alignment.ratio).toBe(1);
    expect(n.words.every((w) => w.source === 'exact')).toBe(true);
    const sq = n.cues.find((c) => c.verb === 'show' && c.args[0] === 'sq');
    expect(sq?.ref).toBe('تصنع');
    expect(sq?.start).toBeCloseTo(n.words[4]?.start as number, 9);
    const yr = n.cues.find((c) => c.args[0] === 'yr');
    expect(yr?.ref).toBe('2024.');
    // "٣٫٥٪" spans its five spoken words, "2024." its four.
    const percent = n.words[7];
    const after = n.words[8];
    expect((percent?.end ?? 0) - (percent?.start ?? 0)).toBeGreaterThan(0.5);
    expect(percent?.end).toBeLessThanOrEqual(after?.start as number);
  });

  it('does not change narration in other languages or without numbers', async () => {
    const provider = fakeProvider({ sampleRate: 16_000 });
    const sent: string[] = [];
    const spy = {
      ...provider,
      synthesize: (request: Parameters<typeof provider.synthesize>[0]) => {
        sent.push(request.text);
        return provider.synthesize(request);
      },
    };
    await narrate('Two dots make 4 corners.', { provider: spy, lang: 'en' });
    await narrate('كل شكل يبدأ من نقطة.', { provider: spy, lang: 'ar' });
    expect(sent).toEqual(['Two dots make 4 corners.', 'كل شكل يبدأ من نقطة.']);
  });

  it('counts the spoken length against the provider limit', () => {
    const plan = planScript(parseScript('أنا ٣٠ سنة. ١٩٩٩ كان عاما جيدا.'));
    const written = planChunks(plan, { maxBytes: 60, directions: false });
    const spoken = planChunks(plan, { maxBytes: 60, directions: false, speak: (t) => spokenText(t, 'ar') });
    expect(written).toHaveLength(1);
    expect(spoken.length).toBeGreaterThan(1);
    for (const c of spoken) expect(new TextEncoder().encode(c.text).length).toBeLessThanOrEqual(60);
  });
});
