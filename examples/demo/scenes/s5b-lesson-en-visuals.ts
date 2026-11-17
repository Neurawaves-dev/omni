/**
 * s5b-lesson-en-visuals: the tutor teaches the area of a triangle and the board draws itself. The chips are the
 * cues the page logged during this call, each placed at the moment it fired (data/footage.json).
 */

import { cueLabel, footageScene, LESSON_BOXES, LESSON_VIEWS } from '../footage-scene.ts';
import { clipOf } from '../kit.ts';

const en = LESSON_BOXES.en;
const FROM = 7.9;
const cues = (clipOf('hosted-en').cues ?? []).filter((c) => c.at >= FROM && c.at < 20.3);
const at = (verb: string, arg: string) => {
  const c = cues.find((x) => x.verb === verb && x.args[0] === arg);
  if (c === undefined) throw new Error(`The English lesson logged no cue ${verb} ${arg}.`);
  return c;
};
const tri = at('write', 'tri');
const base = at('show', 'base');
const height = at('write', 'height');

export default await footageScene({
  unitId: 's5b-lesson-en-visuals',
  clip: 'hosted-en',
  segments: [{ from: FROM, to: 20.3, sceneStart: 0 }],
  kicker: 'LIVE LESSON · ENGLISH',
  headline: 'Each visual lands on its word',
  // Close on the board and its cue strip: every cue of this stretch lands there.
  camera: [{ at: 0, view: LESSON_VIEWS.en.board }],
  marks: [
    { at: tri.at - FROM, label: cueLabel(tri), tone: 'accent', ring: en.board, ringEnd: tri.at - FROM + 2.2 },
    {
      at: base.at - FROM,
      label: `${base.args[0]} + ${height.args[0]} · at the step end`,
      tone: 'plain',
      ring: en.cues,
      ringEnd: base.at - FROM + 2.4,
    },
  ],
});
