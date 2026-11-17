/** The lesson plan's keyword cues: phrases in English and Arabic, order, step ends, and the plan card. */
import { describe, expect, it } from 'vitest';
import {
  type LessonPlan,
  type PlanFire,
  PlanTracker,
  phraseTokens,
  planCard,
  primaryLanguage,
  validatePlan,
} from './plan.ts';

/** A triangle lesson: two steps, four visuals, each with phrases in both languages. */
const TRIANGLE: LessonPlan = {
  steps: [
    {
      id: 'shape',
      title: { en: 'The shape', ar: 'الشكل' },
      visuals: [
        {
          id: 'tri',
          cues: [['write', 'tri']],
          say: { en: ['triangle', 'three sides'], ar: ['المثلث', 'ثلاثة أضلاع'] },
          note: { en: 'the triangle is drawn', ar: 'يُرسم المثلث' },
        },
        {
          id: 'base',
          cues: [['show', 'base']],
          say: { en: ['the base', 'bottom side'], ar: ['القاعدة'] },
          note: { en: 'the base is highlighted' },
        },
      ],
    },
    {
      id: 'area',
      title: { en: 'The area', ar: 'المساحة' },
      visuals: [
        { id: 'height', cues: [['show', 'height']], say: { en: ['the height'], ar: ['الارتفاع'] } },
        {
          id: 'formula',
          cues: [
            ['show', 'formula'],
            ['pulse', 'formula'],
          ],
          say: { en: ['half the base times the height', 'half base times height'], ar: ['نصف القاعدة في الارتفاع'] },
        },
      ],
    },
  ],
};

const ids = (fires: PlanFire[]) => fires.map((f) => f.visual.id);

describe('PlanTracker', () => {
  it('fires a visual when its phrase has been spoken, and not before', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    expect(ids(t.hear('Let us look at a ', 1))).toEqual([]);
    expect(ids(t.hear('triangle ', 2))).toEqual(['tri']);
    expect(ids(t.hear('and now the ', 3))).toEqual([]);
    expect(ids(t.hear('base. ', 4))).toEqual(['base']);
    expect(t.step).toBe(0);
    expect(t.remaining).toBe(2);
  });

  it('holds the last word until a space follows it or the transcript pauses', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    expect(ids(t.hear('a triang', 1))).toEqual([]);
    expect(ids(t.hear('le', 2))).toEqual([]);
    // The word is whole only once something follows it.
    expect(ids(t.hear(' and', 3))).toEqual(['tri']);
    const u = new PlanTracker(TRIANGLE, 'en');
    expect(ids(u.hear('a triangle', 1))).toEqual([]);
    const settled = u.settle();
    expect(ids(settled)).toEqual(['tri']);
    // The time of a fire is when its last word finished arriving.
    expect(settled[0]?.time).toBe(1);
  });

  it('dates a phrase by the chunk that finished its last word, not by the chunk that confirmed it', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    t.hear('a triangle ', 9);
    t.hear('look at the base', 10);
    const fires = t.hear(' now', 10.4);
    expect(fires.map((f) => [f.visual.id, f.time])).toEqual([['base', 10]]);
  });

  it('matches phrases of several words, across chunks, ignoring case, punctuation and accents', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    t.hear('The TRIANGLE! ', 1);
    t.hear('Its BÁSE, ', 2);
    expect(t.fired).toEqual(['tri']);
    t.hear('the bas', 3);
    t.hear('e, ', 4);
    expect(t.fired).toEqual(['tri', 'base']);
    t.hear('Now, the height. ', 5);
    expect(t.fired).toEqual(['tri', 'base', 'height']);
    expect(ids(t.hear('So half ', 6))).toEqual([]);
    expect(ids(t.hear('the base times the ', 7))).toEqual([]);
    expect(ids(t.hear('height. ', 8))).toEqual(['formula']);
    expect(t.finished).toBe(true);
  });

  it('shows each visual once, however often its phrase comes back', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    const all = [
      ...t.hear('triangle triangle the base the base triangle ', 1),
      ...t.hear('the height the height ', 2),
      ...t.settle(),
    ];
    expect(ids(all)).toEqual(['tri', 'base', 'height']);
  });

  it('keeps the order of the plan: a visual waits for the ones before it', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    // The base is spoken before the triangle: it is not shown, and the triangle's phrase comes after it.
    expect(ids(t.hear('first the base, then the triangle ', 1))).toEqual(['tri']);
    // The base's phrase was before the triangle's, so it is not heard again until it is repeated.
    expect(ids(t.hear('and again the base ', 2))).toEqual(['base']);
  });

  it('fires several visuals of one chunk in plan order', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    expect(ids(t.hear('a triangle with the base and the height ', 1))).toEqual(['tri', 'base', 'height']);
  });

  it('shows the rest of a step when the lesson moves past it, in order, and moves nothing back', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    t.hear('a triangle ', 1);
    // The base was never said; moving to step 2 shows it.
    const fires = t.goto(1, 5);
    expect(fires.map((f) => [f.visual.id, f.reason, f.step])).toEqual([['base', 'step-end', 0]]);
    expect(t.step).toBe(1);
    expect(t.goto(0, 6)).toEqual([]);
    expect(t.step).toBe(1);
    // Words from before the move do not count for the next step.
    const u = new PlanTracker(TRIANGLE, 'en');
    u.hear('the height ', 1);
    u.goto(1, 2);
    expect(u.fired).toEqual(['tri', 'base']);
    expect(ids(u.hear('and now the height ', 3))).toEqual(['height']);
  });

  it('shows everything left when the lesson ends', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    t.hear('a triangle ', 1);
    expect(ids(t.end(9))).toEqual(['base', 'height', 'formula']);
    expect(t.finished).toBe(true);
    expect(t.end(10)).toEqual([]);
  });

  it('resolves steps by number, id and "end", and refuses others with the list of steps', () => {
    const t = new PlanTracker(TRIANGLE, 'en');
    expect([1, 2, 3, '2', ' END ', 'area', 'Shape'].map((s) => t.resolve(s))).toEqual([0, 1, 2, 1, 2, 1, 0]);
    for (const bad of [0, 4, 1.5, '', 'volume', -1]) {
      expect(() => t.resolve(bad)).toThrow(/goto_step: no step .*steps 1 to 2 \(shape, area\)/);
    }
  });

  it('matches Arabic with diacritics, letter variants, the article, digits and mixed text', () => {
    const t = new PlanTracker(TRIANGLE, 'ar');
    // Diacritics and letter variants are folded, and the article does not matter.
    expect(ids(t.hear('هَذا شَكلٌ جَميلٌ ', 1))).toEqual([]);
    expect(ids(t.hear('هذا هو المُثَلَّثُ ', 2))).toEqual(['tri']);
    expect(ids(t.hear('وهذه قاعِدة ', 3))).toEqual(['base']);
    expect(ids(t.hear('ثم ارتفاعه ', 4))).toEqual([]);
    expect(ids(t.hear('الإرتفاع ', 5))).toEqual(['height']);
    // The last phrase, with its numbers spoken or written, in Arabic-Indic or ASCII digits.
    expect(ids(t.hear('إذن نصف القاعدة في الارتفاع. ', 6))).toEqual(['formula']);
    const digits = new PlanTracker(
      {
        steps: [
          { id: 's', title: { ar: 'س' }, visuals: [{ id: 'v', cues: [['show', 'a']], say: { ar: ['٣ أضلاع'] } }] },
        ],
      },
      'ar',
    );
    expect(ids(digits.hear('للمثلث 3 أضلاع ', 1))).toEqual(['v']);
    const words = new PlanTracker(
      {
        steps: [
          { id: 's', title: { ar: 'س' }, visuals: [{ id: 'v', cues: [['show', 'a']], say: { ar: ['3 أضلاع'] } }] },
        ],
      },
      'ar',
    );
    expect(ids(words.hear('للمثلث ثلاثة أضلاع ', 1))).toEqual(['v']);
    expect(ids(new PlanTracker(TRIANGLE, 'ar-EG').hear('ثلاثة أضلاع ', 1))).toEqual(['tri']);
  });

  it('keeps English plans and Arabic plans apart', () => {
    expect(phraseTokens('The Base!', 'en')).toEqual(['the', 'base']);
    expect(phraseTokens('القَاعِدَة', 'ar')).toEqual(['قاعده']);
    expect(phraseTokens('قاعدة', 'ar')).toEqual(['قاعده']);
    expect(primaryLanguage('ar-EG')).toBe('ar');
    expect(primaryLanguage('EN')).toBe('en');
  });

  it('refuses a plan with no steps, a repeated id, no cue, or no phrase in the language', () => {
    const visual = (id: string, say: Record<string, string[]>, cues: [string, ...string[]][] = [['show', 'a']]) => ({
      id,
      cues,
      say,
    });
    const one = (...visuals: ReturnType<typeof visual>[]): LessonPlan => ({
      steps: [{ id: 's', title: { en: 'S' }, visuals }],
    });
    expect(() => validatePlan({ steps: [] }, 'en')).toThrow(/no steps/);
    expect(() => validatePlan(one(visual('a', { en: ['x'] }), visual('a', { en: ['y'] })), 'en')).toThrow(/repeated/);
    expect(() => validatePlan(one(visual('a', { en: ['x'] }, [])), 'en')).toThrow(/no cue/);
    expect(() => validatePlan(one(visual('a', { en: ['!!!'] })), 'en')).toThrow(/no trigger phrase in "en"/);
    expect(() => validatePlan(one(visual('a', { en: ['x'] })), 'ar')).toThrow(/no trigger phrase in "ar"/);
    expect(() => validatePlan({ steps: [TRIANGLE.steps[0] as never, TRIANGLE.steps[0] as never] }, 'en')).toThrow(
      /repeated/,
    );
    expect(() => new PlanTracker(TRIANGLE, 'fr')).toThrow(/no trigger phrase in "fr"/);
  });
});

describe('planCard', () => {
  it('lists the steps, the words to say and how to move between steps', () => {
    const card = planCard(TRIANGLE, { lang: 'en', language: 'English' });
    expect(card).toContain('Reply in English');
    expect(card).toContain('Step 1: The shape');
    expect(card).toContain('- say "triangle" or "three sides": the triangle is drawn');
    expect(card).toContain('- say "the base" or "bottom side": the base is highlighted');
    expect(card).toContain('Step 2: The area');
    expect(card).toContain('- say "the height"');
    expect(card).toContain('goto_step');
    expect(card).toContain('"end"');
    expect(card).toMatch(/never mention the board/i);
  });

  it('writes the Arabic words, titles and notes for an Arabic lesson', () => {
    const card = planCard(TRIANGLE, { lang: 'ar', language: 'Arabic' });
    expect(card).toContain('Reply in Arabic');
    expect(card).toContain('Step 1: الشكل');
    expect(card).toContain('- say "المثلث" or "ثلاثة أضلاع": يُرسم المثلث');
    expect(card).toContain('- say "القاعدة"');
    expect(card).not.toContain('"triangle"');
  });
});
