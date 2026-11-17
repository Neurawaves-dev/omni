/**
 * s5a-lesson-en-start: a real hosted lesson starts. The footage is the studio's live page in a headless browser on
 * the machine that renders this film, joined to the platform's call through a local adapter (real call, English):
 * topic, language and the hosted tutor are chosen, and the lesson opens.
 */

import { footageScene, LESSON_BOXES, LESSON_VIEWS } from '../footage-scene.ts';
import { clipOf } from '../kit.ts';

const en = LESSON_BOXES.en;
const view = LESSON_VIEWS.en;
const clip = clipOf('hosted-en');
const ran = Math.round(clip.ranSeconds ?? 0);

export default await footageScene({
  unitId: 's5a-lesson-en-start',
  clip: 'hosted-en',
  segments: [{ from: 0, to: 7.9, sceneStart: 0 }],
  kicker: 'LIVE LESSON · ENGLISH',
  headline: 'A real call, started from the studio',
  // The setup form first, then the whole lesson page once it opens.
  camera: [
    { at: 0, view: view.setup },
    { at: 3.4, view: view.page },
  ],
  marks: [
    { at: 1.0, label: 'Topic, language, tutor', ring: en.setup, ringEnd: 3.2 },
    { at: 3.4, label: 'Hosted agent, platform model', tone: 'accent' },
    { at: 5.4, label: `Real call, ${ran} s in all`, tone: 'plain' },
  ],
});
