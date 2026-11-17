/**
 * s6b-lesson-ar-end: the base, the height and the formula land on their own Arabic words. A jump cut skips the
 * seconds in between, where the tutor only explains.
 */

import { cueParts, footageScene, LESSON_BOXES, LESSON_VIEWS } from '../footage-scene.ts';
import { clipOf } from '../kit.ts';

const ar = LESSON_BOXES.ar;
const cues = clipOf('hosted-ar').cues ?? [];
const find = (verb: string, arg: string) => {
  const c = cues.find((x) => x.verb === verb && x.args[0] === arg);
  if (c === undefined) throw new Error(`The Arabic lesson logged no cue ${verb} ${arg}.`);
  return c;
};
const base = find('show', 'base');
const height = find('write', 'height');
const formula = find('show', 'formula');
const A = { from: 16.4, to: 20, sceneStart: 0 };
const B = { from: 27.2, to: 40, sceneStart: 3.6 };
const sceneTime = (t: number) => (t < A.to ? t - A.from + A.sceneStart : t - B.from + B.sceneStart);

export default await footageScene({
  unitId: 's6b-lesson-ar-end',
  clip: 'hosted-ar',
  segments: [A, B],
  blendUnder: 0.7,
  kicker: 'LIVE LESSON · ARABIC',
  headline: 'Four visuals, four spoken phrases',
  // Close on the board and its cue strip: all three cues land there.
  camera: [{ at: 0, view: LESSON_VIEWS.ar.board }],
  marks: [
    { at: sceneTime(base.at), label: cueParts(base), tone: 'plain', ring: ar.board, ringEnd: sceneTime(base.at) + 1.8 },
    { at: sceneTime(height.at), label: cueParts(height), tone: 'plain' },
    {
      at: sceneTime(formula.at),
      label: cueParts(formula),
      tone: 'accent',
      ring: ar.board,
      ringEnd: sceneTime(formula.at) + 2.2,
    },
  ],
});
