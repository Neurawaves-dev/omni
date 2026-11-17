/**
 * The lessons the page offers: what the tutor is told, and each topic's words in
 * English and Arabic. Cue ids in `instructions` are the ids on the topic's board
 * (boards.ts), so a model that follows the prompt card touches only what exists.
 * This is plain data: the setup form uses it without loading any drawing code.
 */
export type Lang = 'en' | 'ar';

export const LANGS: readonly { id: Lang; label: string; native: string }[] = [
  { id: 'en', label: 'English', native: 'English' },
  { id: 'ar', label: 'Arabic', native: 'العربية' },
];

/** The canvas, in pixels. */
export const W = 1280;
export const H = 720;

type Words = Record<Lang, string>;

export type Topic = {
  id: string;
  title: Words;
  blurb: Words;
  /** What Omni's own tutor is told (English for both languages: the prompt card adds "Reply in <language>"). */
  instructions: string;
  /** What the hosted platform's own model is told about the topic; the lesson plan (plans.ts) adds the steps and the words. */
  teaching: string;
  /** The viewer's first words, which start the lesson. */
  opening: Words;
};

const OPENING: Words = { en: 'Please begin the lesson.', ar: 'من فضلك ابدأ الدرس.' };

const triangle: Topic = {
  id: 'triangle',
  title: { en: 'Area of a triangle', ar: 'مساحة المثلث' },
  blurb: {
    en: 'See why the area of a triangle is half of its base times its height.',
    ar: 'اكتشف لماذا تساوي مساحة المثلث نصف القاعدة في الارتفاع.',
  },
  instructions:
    'Teach the area of a triangle to a curious 12-year-old, in four or five short sentences per reply. ' +
    'The board has a triangle (tri), its base (base), its height (height) and the formula (formula). Reveal them in that order.',
  teaching: 'Teach the area of a triangle to a curious 12-year-old. Keep each step to two or three short sentences.',
  opening: OPENING,
};

const fractions: Topic = {
  id: 'fractions',
  title: { en: 'Adding fractions', ar: 'جمع الكسور' },
  blurb: {
    en: 'Add one half and one quarter on bars made of equal parts.',
    ar: 'اجمع نصفًا وربعًا على أشرطة مقسّمة إلى أجزاء متساوية.',
  },
  instructions:
    'Teach adding one half and one quarter with bars, in four or five short sentences per reply. ' +
    'The board has three bars of eight equal parts (bar-1, bar-2, bar-3), their fills (fill-1 is one half, fill-2 is one quarter, fill-3 is three quarters), ' +
    'labels (label-1, label-2, label-3) and the signs (plus, equals). Reveal each in order.',
  teaching:
    'Teach adding one half and one quarter on bars made of eight equal parts, to a curious 10-year-old. Keep each step to two or three short sentences.',
  opening: OPENING,
};

const speed: Topic = {
  id: 'speed',
  title: { en: 'Speed, distance and time', ar: 'السرعة والمسافة والزمن' },
  blurb: {
    en: 'Follow a car down a road to see how speed ties distance to time.',
    ar: 'تابع سيارة على الطريق لترى كيف ترتبط السرعة بالمسافة والزمن.',
  },
  instructions:
    'Teach speed, distance and time with a car on a road, in four or five short sentences per reply. ' +
    'The board has a road (road), a car (car) at the start, a finish marker (finish) with its label (finish-label), ' +
    'a distance line (distance) with its label (distance-label), a time label (time-label) and the formula (formula). ' +
    'Drive the car with {move car 1080 400 3}.',
  teaching:
    'Teach speed, distance and time with a car that drives 120 kilometers in two hours, to a curious 12-year-old. Keep each step to two or three short sentences.',
  opening: OPENING,
};

export const TOPICS: readonly Topic[] = [triangle, fractions, speed];
export const topicById = (id: string): Topic => TOPICS.find((t) => t.id === id) ?? triangle;
