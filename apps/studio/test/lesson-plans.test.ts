/**
 * The lesson plans of the live page (T21d): each topic's plan is valid in English and Arabic, its prompt fits the
 * session's 4,000 characters, a tutor that says the first phrase of each visual in order shows the whole board by its
 * phrases (never by the end of a step), every phrase shows its visual, and the cues run on the topic's own board.
 */
import { BUILTIN_ACTIONS, liveScene, PlanTracker, validatePlan } from '@omni/live/hosted';
import { describe, expect, it } from 'vitest';
import { boardFor } from '../browser/live/boards.ts';
import { lessonPrompt, planOf } from '../browser/live/lesson-prompt.ts';
import { PLANS } from '../browser/live/plans.ts';
import { LANGS, TOPICS } from '../browser/live/topics.ts';
import { formatPrice } from '../browser/money.ts';

const COLORS = {
  bg: '#f6f1e8',
  surface: '#eee7da',
  ink: '#2b241f',
  muted: '#6b5f55',
  accent: '#b4573b',
  accent2: '#3f7a64',
};

const cases = TOPICS.flatMap((topic) => LANGS.map((l) => [topic, l.id] as const));

describe.each(cases)('the plan of %o in %s', (topic, lang) => {
  const plan = planOf(topic);

  it('is valid and has a plan for every topic', () => {
    expect(Object.keys(PLANS).sort()).toEqual(TOPICS.map((t) => t.id).sort());
    expect(() => validatePlan(plan, lang)).not.toThrow();
  });

  it("makes a prompt for the platform's model that fits the session's limit and names the words to say", () => {
    const prompt = lessonPrompt(topic, lang);
    expect(prompt.length).toBeLessThan(3000);
    expect(prompt).toContain(topic.teaching);
    expect(prompt).toContain('goto_step');
    expect(prompt).toContain(`Reply in ${lang === 'ar' ? 'Arabic' : 'English'}`);
    for (const step of plan.steps) {
      for (const visual of step.visuals) expect(prompt, visual.id).toContain(`"${visual.say[lang]?.[0]}"`);
    }
    // The cue card's board ids and verbs belong to Omni's own tutor, not to this one.
    expect(prompt).not.toContain('{show');
  });

  it('shows the whole board by phrases when the tutor says the first phrase of each visual in order', () => {
    const tracker = new PlanTracker(plan, lang);
    const spoken = plan.steps.flatMap((s) =>
      s.visuals.map((v) => `${lang === 'ar' ? 'هنا' : 'Now'} ${v.say[lang]?.[0]} ${lang === 'ar' ? 'جدا' : 'really'} `),
    );
    const fires = [...spoken.flatMap((text, i) => tracker.hear(text, i)), ...tracker.settle()];
    expect(fires.map((f) => f.reason)).toEqual(fires.map(() => 'phrase'));
    expect(fires.map((f) => f.visual.id)).toEqual(plan.steps.flatMap((s) => s.visuals.map((v) => v.id)));
    expect(tracker.finished).toBe(true);
  });

  it('shows a visual for each of its phrases, not only the first', () => {
    for (const [s, step] of plan.steps.entries()) {
      for (const [v, visual] of step.visuals.entries()) {
        for (const phrase of visual.say[lang] ?? []) {
          const tracker = new PlanTracker(plan, lang);
          // Everything before this visual is said first, then this phrase.
          for (const before of plan.steps
            .slice(0, s + 1)
            .flatMap((st, k) => (k < s ? st.visuals : st.visuals.slice(0, v)))) {
            tracker.hear(`${before.say[lang]?.[0]} `, 0);
          }
          const fired = tracker.hear(`${phrase} `, 1).map((f) => f.visual.id);
          expect(fired, `${visual.id}: ${phrase}`).toEqual([visual.id]);
        }
      }
    }
  });

  it("runs its cues on the topic's own board and leaves nothing hidden at the end", () => {
    const scene = liveScene({ base: boardFor(topic.id, COLORS, lang, topic.title[lang]) });
    // A node starts hidden when its opacity or its trimmed length is 0 (the board's own choice).
    const hiddenAtStart = Object.values(scene.ir.nodes)
      .filter((n) => n.props.opacity === 0 || n.props.trimEnd === 0)
      .map((n) => n.id);
    expect(hiddenAtStart.length).toBeGreaterThan(0);
    for (const step of plan.steps) {
      for (const visual of step.visuals) {
        for (const [verb, ...args] of visual.cues) {
          const action = BUILTIN_ACTIONS[verb];
          expect(action, `${visual.id}: no verb ${verb}`).toBeDefined();
          for (const m of action?.run({ scene, at: 1, end: 1, span: false, args }) ?? []) scene.apply(m);
        }
      }
    }
    // Each hidden node is shown by the plan.
    const stillHidden = hiddenAtStart.filter(
      (id) => scene.valueAt(id, 'opacity', 10) === 0 || scene.valueAt(id, 'trimEnd', 10) === 0,
    );
    expect(stillHidden).toEqual([]);
  });
});

describe('the price the page shows', () => {
  it('writes a per-minute price without trailing zeros', () => {
    expect(formatPrice(0.035)).toBe('$0.035');
    expect(formatPrice(0.07)).toBe('$0.07');
    expect(formatPrice(2)).toBe('$2');
    expect(formatPrice(0.1)).toBe('$0.1');
  });
});
