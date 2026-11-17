/**
 * s4a-studio: the studio runs the same engine in a browser. Real frames of the studio's canvas, captured by one
 * headless browser (examples/demo/capture/studio.ts), play inside a window; rings and chips mark the canvas, the
 * timeline's named moments and the inspector as the voice names them.
 */
import { composition } from '@omni/core';
import '@omni/layout';
import '@omni/themes';
import {
  captionBar,
  chip,
  FPS,
  footageLayers,
  footageWindow,
  ground,
  H,
  holdShots,
  labelled,
  look,
  ring,
  type Shot,
  sideColumn,
  unit,
  W,
  wipe,
} from '../kit.ts';

const u = await unit('s4a-studio');
const L = look('clay');
const CLIP = 'studio-tour';

const tMarkers = u.cueSeconds('markers');
const tInspector = u.cueSeconds('inspector');

/** The canvas and its timeline, closer; then the canvas with the inspector beside it (frame pixels, 16:10). The first
 * view ends in the gap before the inspector, so no cut-off column shows. */
const CANVAS_VIEW = { left: 6, top: 143, width: 816 };
const INSPECTOR_VIEW = { left: 116, top: 128, width: 1048 };

const open = labelled(CLIP, 'open');
const play = labelled(CLIP, 'play');
const marker = labelled(CLIP, 'marker');
const inspect = labelled(CLIP, 'inspect');

const shots: Shot[] = [
  ...holdShots(CLIP, open, { start: 0, hold: 0.5 }),
  ...holdShots(CLIP, play, { start: 0.5, hold: 0.1 }),
  ...holdShots(CLIP, marker, { start: tMarkers, hold: 1.0 }),
  ...holdShots(CLIP, inspect, { start: tInspector, hold: 2.3 }),
];
const footage = footageLayers('studio', CLIP, shots, { blendUnder: 0.25 });

export default composition({
  id: 'demo-s4a-studio',
  width: W,
  height: H,
  fps: FPS,
  duration: u.duration,
  seed: 35,
  theme: { id: 'clay' },
  anchors: u.anchors,
  assets: footage.assets,
  children: [
    ground(L),
    ...footageWindow(L, footage.nodes, 0.1, {
      camera: [
        { at: 0, view: CANVAS_VIEW },
        { at: Math.max(tMarkers + 1.2, tInspector - 0.8), view: INSPECTOR_VIEW },
      ],
      overlay: [
        ring(
          L,
          'ring-canvas',
          { left: 147, top: 151, width: 659, height: 370 },
          u.cue('canvas'),
          tMarkers - 0.2,
          undefined,
          4,
        ),
        ring(
          L,
          'ring-markers',
          { left: 147, top: 533, width: 659, height: 112 },
          u.cue('markers'),
          tInspector - 0.2,
          undefined,
          4,
        ),
        ring(
          L,
          'ring-inspector',
          { left: 826, top: 151, width: 307, height: 614 },
          u.cue('inspector'),
          u.duration - 0.8,
          undefined,
          5,
        ),
      ],
    }),
    sideColumn(L, {
      kicker: 'THE STUDIO',
      headline: 'The same engine, in a browser',
      opens: 0.3,
      chips: [
        chip(L, 'chip-canvas', 'Canvas: the engine’s own frames', u.cue('canvas')),
        chip(L, 'chip-markers', 'Timeline: named moments', u.cue('markers')),
        chip(L, 'chip-inspector', 'Inspector: why a node is there', u.cue('inspector')),
      ],
    }),
    captionBar(u),
    wipe(L.color('accent'), L.easing('enter')),
  ],
});
