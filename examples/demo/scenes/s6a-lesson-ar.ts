/**
 * s6a-lesson-ar: the same lesson in Arabic, laid out right to left, with the triangle drawn on the Arabic word for
 * triangle. Real call, real frames.
 */

import { cueParts, footageScene, LESSON_BOXES, LESSON_VIEWS } from '../footage-scene.ts';
import { clipOf } from '../kit.ts';

const ar = LESSON_BOXES.ar;
const FROM = 3;
const cues = clipOf('hosted-ar').cues ?? [];
const tri = cues.find((c) => c.verb === 'write' && c.args[0] === 'tri');
if (tri === undefined) throw new Error('The Arabic lesson logged no cue write tri.');

export default await footageScene({
  unitId: 's6a-lesson-ar',
  clip: 'hosted-ar',
  segments: [{ from: FROM, to: 11.5, sceneStart: 0 }],
  kicker: 'LIVE LESSON · ARABIC',
  headline: 'The same lesson, right to left',
  // The whole page while the voice points out the right-to-left layout, then the board as the triangle is drawn.
  camera: [
    { at: 0, view: LESSON_VIEWS.ar.page },
    { at: Math.max(4.6, tri.at - FROM - 0.8), view: LESSON_VIEWS.ar.board },
  ],
  marks: [
    { at: 1.8, label: 'Arabic, laid out right to left', ring: ar.transcript, ringEnd: 4.4 },
    { at: tri.at - FROM, label: cueParts(tri), tone: 'accent', ring: ar.board, ringEnd: tri.at - FROM + 2.2 },
  ],
});
