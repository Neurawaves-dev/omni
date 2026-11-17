/**
 * The film's whole sound as one composition with no picture: every scene's narration placed at its start in the film
 * (examples/demo/timeline.ts), a synthesized music bed ducked under the voice, soft transition sounds on the cuts and
 * a chime on the close, normalized to -14 LUFS with a true-peak limiter. `omni render examples/demo/audio.ts -o
 * out/demo/mix.wav` writes the mix; build.ts muxes it under the concatenated scenes.
 */
import { audioGraph, bus, duck, fade as fadeNode, gain, reverb, sfx, synth } from '@omni/audio';
import { type AssetRef, composition } from '@omni/core';
import { voiceClip } from '@omni/speech';
import { loadNarration } from '@omni/speech/node';
import { getTheme, soundPalette } from '@omni/themes';
import { BASS, HAT, notes, PAD, PLUCK } from './music.ts';
import { FPS, LEAD, schedule, UNITS } from './timeline.ts';

const { starts, total } = schedule();
const palette = soundPalette(getTheme('clay'));

const assets: Record<string, AssetRef> = {};
const voices = [] as ReturnType<typeof voiceClip>[];
for (const { id } of UNITS) {
  const n = await loadNarration(new URL(`./data/narration/${id}.json`, import.meta.url));
  assets[`vo-${id}`] = {
    kind: 'audio',
    src: `../../out/demo/narration/${id}.wav`,
    duration: n.duration,
    ...(n.sha256 === undefined ? {} : { sha256: n.sha256 }),
  };
  voices.push(voiceClip(n, { id: `voice-${id}`, asset: `vo-${id}`, start: starts[id] + LEAD }));
}

/** The bed grows: pad and bass from the start, the arpeggio after the problem scene, the hat in the studio. */
const score = notes(total, { arpeggioFrom: starts['s2a-code'], hatFrom: starts['s4a-studio'] });

const cuts = UNITS.slice(1).map(({ id }) =>
  sfx('transition', starts[id] - 0.04, { id: `cut-${id}`, palette, gain: -12 }),
);
const close = sfx('success', starts['s8-close'] + 0.5, { id: 'close-chime', palette, gain: -10 });

export const graph = audioGraph({
  nodes: [
    ...voices,
    bus({ id: 'voices', inputs: voices.map((v) => v.id) }),
    synth({ id: 'pad', recipe: PAD, notes: score.pad }),
    synth({ id: 'pluck', recipe: PLUCK, notes: score.pluck, pan: 0.15 }),
    synth({ id: 'bass', recipe: BASS, notes: score.bass }),
    synth({ id: 'hat', recipe: HAT, notes: score.hat, pan: -0.2, seed: 35 }),
    gain({ id: 'pad-level', inputs: ['pad'], gain: -3 }),
    gain({ id: 'pluck-level', inputs: ['pluck'], gain: -7 }),
    gain({ id: 'bass-level', inputs: ['bass'], gain: -5 }),
    gain({ id: 'hat-level', inputs: ['hat'], gain: -16 }),
    bus({ id: 'bed', inputs: ['pad-level', 'pluck-level', 'bass-level', 'hat-level'], gain: -15 }),
    duck({
      id: 'bed-ducked',
      inputs: ['bed'],
      sidechain: 'voices',
      amount: 9,
      threshold: -45,
      attack: 0.08,
      release: 0.6,
      hold: 0.25,
    }),
    ...cuts,
    close,
    bus({ id: 'effects', inputs: [...cuts.map((c) => c.id), close.id] }),
    gain({ id: 'send', inputs: ['effects'], gain: -10 }),
    reverb({ id: 'room', inputs: ['send'], decay: 1.8, damping: 0.6, mix: 1 }),
    bus({ id: 'mixdown', inputs: ['voices', 'bed-ducked', 'effects', 'room'] }),
    fadeNode({ id: 'master', inputs: ['mixdown'], out: { start: total - 3, duration: 3, curve: 'equal-power' } }),
  ],
  output: 'master',
  master: { normalize: { target: -14 }, limiter: { ceiling: -1.4 } },
});

export default composition({
  id: 'demo-audio',
  width: 1920,
  height: 1080,
  fps: FPS,
  duration: total,
  seed: 35,
  assets,
  audio: graph,
  children: [],
});
