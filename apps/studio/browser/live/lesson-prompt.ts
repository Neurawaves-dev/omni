/**
 * What the hosted platform's own model is told (T21d): the topic, then the lesson plan with the exact words that make
 * each part of the board appear. It is the session's system prompt, so it stays under the 4,000 characters the studio
 * accepts. Loaded with the hosted engine, because it needs `planCard`.
 */
import { type LessonPlan, planCard } from '@omni/live/hosted';
import { PLANS } from './plans.ts';
import type { Lang, Topic } from './topics.ts';

const LANGUAGE: Record<Lang, string> = { en: 'English', ar: 'Arabic' };

/** The plan of a topic. */
export const planOf = (topic: Topic): LessonPlan => PLANS[topic.id] ?? (PLANS.triangle as LessonPlan);

export function lessonPrompt(topic: Topic, lang: Lang): string {
  return [
    `You are a patient tutor giving a live voice lesson. ${topic.teaching}`,
    planCard(planOf(topic), { lang, language: LANGUAGE[lang] }),
  ].join('\n\n');
}
