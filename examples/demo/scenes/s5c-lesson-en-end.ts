/**
 * s5c-lesson-en-end: the formula lands on its phrase and the lesson ends with a complete board. The last chip is the
 * lesson's own bill from the studio's ledger, so the real cost of this footage is on screen.
 */

import { cueLabel, footageScene, LESSON_BOXES, LESSON_VIEWS } from '../footage-scene.ts';
import { clipOf } from '../kit.ts';

const en = LESSON_BOXES.en;
const FROM = 20.3;
const clip = clipOf('hosted-en');
const cues = clip.cues ?? [];
const formula = cues.find((c) => c.verb === 'show' && c.args[0] === 'formula');
const end = (clip.steps ?? []).find((s) => s.id === 'end');
if (formula === undefined || end === undefined)
  throw new Error('The English lesson logged no formula cue or end step.');
const usd = (clip.studioLedgerUsd ?? 0).toFixed(3);

export default await footageScene({
  unitId: 's5c-lesson-en-end',
  clip: 'hosted-en',
  segments: [{ from: FROM, to: 40, sceneStart: 0 }],
  kicker: 'LIVE LESSON · ENGLISH',
  headline: 'The board ends complete',
  // The board while the formula lands, then the whole page for the last step.
  camera: [
    { at: 0, view: LESSON_VIEWS.en.board },
    { at: Math.max(formula.at - FROM + 2.6, end.at - FROM - 0.9), view: LESSON_VIEWS.en.page },
  ],
  marks: [
    {
      at: formula.at - FROM,
      label: cueLabel(formula),
      tone: 'accent',
      ring: en.board,
      ringEnd: formula.at - FROM + 2.4,
    },
    { at: end.at - FROM, label: 'Last step: the lesson ends', ring: en.step, ringEnd: end.at - FROM + 2.2 },
    { at: end.at - FROM + 1.4, label: `${Math.round(clip.ranSeconds ?? 0)} s call, USD ${usd}`, tone: 'good' },
  ],
});
