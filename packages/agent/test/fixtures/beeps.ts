import { audioGraph, bus, reverb, synth } from '@omni/audio';
import { at, composition, ellipse, keyframes, rect } from '@omni/core';

/** 1.5 s at 320x180 with an audio graph: a pop on a marker, a chime through a reverb, normalized to -16 LUFS. */
export default composition({
  id: 'beeps',
  width: 320,
  height: 180,
  fps: 30,
  duration: 1.5,
  seed: 4,
  anchors: { hit: { kind: 'marker', ref: 'hit', time: 0.5 } },
  audio: audioGraph({
    nodes: [
      synth({ id: 'pop', recipe: 'pop', start: at('hit') }),
      synth({ id: 'chime', recipe: 'chime', start: 0.8 }),
      reverb({ id: 'room', inputs: ['chime'], decay: 0.8, mix: 0.3 }),
      bus({ id: 'master', inputs: ['pop', 'room'] }),
    ],
    output: 'master',
    master: { normalize: { target: -16 } },
  }),
  children: [
    rect({ x: 160, y: 90, width: 320, height: 180, fill: '#111827' }),
    ellipse({
      x: 160,
      y: 90,
      width: 60,
      height: 60,
      fill: '#38bdf8',
      scale: keyframes([
        [at('hit'), 0.5],
        [at('hit', { offset: 0.1 }), 1.2, 'cubic-out'],
        [at('hit', { offset: 0.4 }), 1],
      ]),
    }),
  ],
});
