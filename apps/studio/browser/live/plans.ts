/**
 * The lesson plans of the live page (T21d): for each topic, the steps of the lesson and, in each step, the
 * visuals of its board with the phrases that show them, in English and in Arabic. With the hosted platform's own
 * model the page fires each visual when the paced transcript reaches its phrase, so these are the words the tutor is
 * asked to say. The cue ids are the ids on the topic's board (boards.ts). This is plain data: the setup form can use
 * it without loading any drawing code.
 *
 * Each visual has a word of its own that the model has no reason to say earlier in the lesson, and a plan lists the
 * visuals in the order a lesson says them: a visual waits for the ones before it, and the rest of a step is shown
 * when the model moves on.
 */
import type { LessonPlan } from '@omni/live/hosted';

const triangle: LessonPlan = {
  steps: [
    {
      id: 'shape',
      title: { en: 'A triangle', ar: 'المثلث' },
      visuals: [
        {
          id: 'tri',
          cues: [['write', 'tri']],
          say: { en: ['triangle'], ar: ['مثلث'] },
          note: { en: 'the triangle is drawn', ar: 'يرسم المثلث' },
        },
      ],
    },
    {
      id: 'parts',
      title: { en: 'Base and height', ar: 'القاعدة والارتفاع' },
      visuals: [
        {
          id: 'base',
          cues: [['show', 'base']],
          say: { en: ['base'], ar: ['القاعدة'] },
          note: { en: 'the bottom side lights up', ar: 'يضيء الضلع السفلي' },
        },
        {
          id: 'height',
          cues: [['write', 'height']],
          say: { en: ['height'], ar: ['الارتفاع'] },
          note: { en: 'a dashed line rises from the base', ar: 'يرتفع خط متقطع من القاعدة' },
        },
      ],
    },
    {
      id: 'rule',
      title: { en: 'The area rule', ar: 'قانون المساحة' },
      visuals: [
        {
          id: 'formula',
          cues: [
            ['show', 'formula'],
            ['pulse', 'formula'],
          ],
          say: { en: ['formula', 'half the base times the height'], ar: ['القانون', 'نصف القاعدة في الارتفاع'] },
          note: { en: 'the area rule appears', ar: 'يظهر قانون المساحة' },
        },
      ],
    },
  ],
};

const fractions: LessonPlan = {
  steps: [
    {
      id: 'half',
      title: { en: 'One half', ar: 'النصف' },
      visuals: [
        {
          id: 'bar-1',
          cues: [['pulse', 'bar-1']],
          say: { en: ['equal parts'], ar: ['أجزاء متساوية'] },
          note: { en: 'the first bar pulses', ar: 'ينبض الشريط الأول' },
        },
        {
          id: 'half',
          cues: [
            ['show', 'fill-1'],
            ['show', 'label-1'],
          ],
          say: { en: ['one half'], ar: ['النصف'] },
          note: { en: 'half of the bar fills and is labelled', ar: 'يمتلئ نصف الشريط ويكتب النصف' },
        },
      ],
    },
    {
      id: 'quarter',
      title: { en: 'One quarter', ar: 'الربع' },
      visuals: [
        {
          id: 'plus',
          cues: [['show', 'plus']],
          say: { en: ['plus', 'add'], ar: ['نضيف', 'زائد'] },
          note: { en: 'a plus sign appears', ar: 'تظهر علامة الجمع' },
        },
        {
          id: 'bar-2',
          cues: [['pulse', 'bar-2']],
          say: { en: ['another bar', 'second bar'], ar: ['شريطا آخر', 'الشريط الثاني'] },
          note: { en: 'the second bar pulses', ar: 'ينبض الشريط الثاني' },
        },
        {
          id: 'quarter',
          cues: [
            ['show', 'fill-2'],
            ['show', 'label-2'],
          ],
          say: { en: ['one quarter'], ar: ['الربع'] },
          note: { en: 'a quarter of the bar fills and is labelled', ar: 'يمتلئ ربع الشريط ويكتب الربع' },
        },
      ],
    },
    {
      id: 'together',
      title: { en: 'Together', ar: 'معا' },
      visuals: [
        {
          id: 'equals',
          cues: [['show', 'equals']],
          say: { en: ['together', 'equals'], ar: ['معا', 'يساوي'] },
          note: { en: 'an equals sign appears', ar: 'تظهر علامة التساوي' },
        },
        {
          id: 'three-quarters',
          cues: [
            ['show', 'fill-3'],
            ['show', 'label-3'],
          ],
          say: { en: ['three quarters'], ar: ['ثلاثة أرباع'] },
          note: { en: 'three quarters of the bar fill and are labelled', ar: 'تمتلئ ثلاثة أرباع الشريط وتكتب' },
        },
      ],
    },
  ],
};

const speed: LessonPlan = {
  steps: [
    {
      id: 'trip',
      title: { en: 'The trip', ar: 'الرحلة' },
      visuals: [
        {
          id: 'car',
          cues: [['show', 'car']],
          say: { en: ['car'], ar: ['سيارة'] },
          note: { en: 'a car appears at the start of the road', ar: 'تظهر سيارة عند بداية الطريق' },
        },
        {
          id: 'finish',
          cues: [
            ['show', 'finish'],
            ['show', 'finish-label'],
          ],
          say: { en: ['finish'], ar: ['النهاية'] },
          note: { en: 'the finish marker appears', ar: 'تظهر علامة النهاية' },
        },
      ],
    },
    {
      id: 'numbers',
      title: { en: 'Distance and time', ar: 'المسافة والزمن' },
      visuals: [
        {
          id: 'distance',
          cues: [
            ['write', 'distance'],
            ['show', 'distance-label'],
          ],
          say: { en: ['distance'], ar: ['المسافة'] },
          note: { en: 'a line and "120 km" appear', ar: 'يظهر خط و"120 كم"' },
        },
        {
          id: 'time',
          cues: [['show', 'time-label']],
          say: { en: ['two hours', 'time'], ar: ['ساعتين', 'ساعتان', 'الزمن'] },
          note: { en: '"2 hours" appears', ar: 'تظهر "ساعتان"' },
        },
        {
          id: 'drive',
          cues: [['move', 'car', '1080', '400', '3']],
          say: { en: ['watch the car', 'drives'], ar: ['تتحرك', 'تسير'] },
          note: { en: 'the car drives to the finish', ar: 'تسير السيارة إلى النهاية' },
        },
      ],
    },
    {
      id: 'rule',
      title: { en: 'The speed rule', ar: 'قانون السرعة' },
      visuals: [
        {
          id: 'formula',
          cues: [
            ['show', 'formula'],
            ['pulse', 'formula'],
          ],
          say: { en: ['speed equals', 'divided by'], ar: ['السرعة تساوي', 'مقسومة على'] },
          note: { en: 'the speed rule appears', ar: 'يظهر قانون السرعة' },
        },
      ],
    },
  ],
};

/** The lesson plan of each topic, by topic id. */
export const PLANS: Readonly<Record<string, LessonPlan>> = { triangle, fractions, speed };
