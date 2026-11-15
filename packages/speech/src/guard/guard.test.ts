import { describe, expect, it } from 'vitest';
import { assertSpeakable, guardText } from './guard.ts';

const categories = (text: string) => guardText(text).map((i) => i.category);

describe('the spoken-text guard', () => {
  it('passes ordinary narration in English, French and Arabic', () => {
    for (const text of [
      'Every shape starts from a point.',
      'Sex education for adults covers consent.',
      'The children drew a triangle in class.',
      'Les enfants dessinent un triangle.',
      'Le sexe des cellules est une question de biologie.',
      'كل شكل يبدأ من نقطة.',
      'الأطفال يرسمون مثلثا.',
      'Scunthorpe and Essex are places.',
      'Ceci est une tapisserie.',
    ]) {
      expect(guardText(text), text).toEqual([]);
    }
  });

  it('blocks explicit terms and slurs as whole words, through case, accents, diacritics and simple evasions', () => {
    expect(categories('This is PORN.')).toEqual(['explicit']);
    expect(categories('this is p0rn')).toEqual(['explicit']);
    expect(categories('fuuuuck that')).toEqual(['explicit']);
    expect(categories("C'est une sAlOpe.")).toEqual(['explicit']);
    expect(categories('quel enculé')).toEqual(['explicit']);
    expect(categories('quel encule')).toEqual(['explicit']);
    expect(categories('هذا فيلم إباحي')).toEqual(['explicit']);
    expect(categories('هذا فيلم اباحي')).toEqual(['explicit']);
    expect(categories('والإباحية ممنوعة')).toEqual(['explicit']);
    expect(categories('You are a faggot')).toEqual(['hate']);
    expect(categories('sale arabe')).toEqual(['hate']);
  });

  it('blocks sexual words near words for children, in the same sentence', () => {
    expect(categories('a sexy teen photo')).toEqual(['minors']);
    expect(categories('une fillette érotique')).toEqual(['minors']);
    expect(categories('صور طفل عاري')).toEqual(['minors']);
    expect(categories('The child slept. Later, the adults talked about sex.')).toEqual([]);
    expect(categories('child porn')).toContain('explicit');
  });

  it('reports positions and can be extended or relaxed', () => {
    const [issue] = guardText('Hello, p0rn star.');
    expect(issue).toMatchObject({ category: 'explicit', term: 'porn', text: 'p0rn', start: 7, end: 11 });
    expect(guardText('a zorblax', { extra: { explicit: ['zorblax'] } })).toHaveLength(1);
    expect(guardText('dildo', { allow: ['dildo'] })).toEqual([]);
    expect(() => assertSpeakable('so fucking good')).toThrow(/blocked term/);
    try {
      assertSpeakable('so fucking good');
    } catch (error) {
      expect((error as { code: string }).code).toBe('OMNI_SPEECH_BLOCKED_TEXT');
    }
  });
});
