/**
 * Recording to a Composition (R15.5). The live scene's IR already holds
 * every change at its session time, so the composition is that IR cut to
 * the session's length, with live values (drivers) turned into keyframes of
 * what was shown, and one voice track: the speech segments as heard, each
 * cut with its barge-in fade. `omni render` renders the result like any
 * other composition. Browser-safe: writing the files is the caller's.
 */
import { type AudioData, audioGraph, bus, clip, resampleChannel } from '@omni/audio';
import { type Composition, type Keyframe, type Node, validateComposition } from '@omni/core';
import type { Recording } from '../engine/omni-engine.ts';
import { liveError } from '../errors.ts';

export type CompileRecordingOptions = {
  /** Composition id. Default: the base scene's id with "-session". */
  id?: string;
  /** Where the voice track will be written, relative to the composition file. Default "voice.wav". */
  voiceSrc?: string;
  /** Seconds kept after the last sound or change. Default 0.5. */
  tail?: number;
  /** Sample rate of the voice track. Default: the first segment's. */
  sampleRate?: number;
};

export type CompiledRecording = {
  composition: Composition;
  /** The voice track for `voiceSrc` (mono), or null when nothing was spoken. */
  voice: AudioData | null;
  duration: number;
};

/** Mix the heard segments into one mono track. */
export function voiceTrack(rec: Recording, duration: number, sampleRate: number): AudioData {
  const out = new Float32Array(Math.max(1, Math.round(duration * sampleRate)));
  for (const seg of rec.segments) {
    const source = seg.audio.channels[0] ?? new Float32Array(0);
    const samples =
      seg.audio.sampleRate === sampleRate ? source : resampleChannel(source, seg.audio.sampleRate, sampleRate);
    const at = Math.round(seg.start * sampleRate);
    const cut = seg.cut === null ? Number.POSITIVE_INFINITY : Math.round(seg.cut * sampleRate) - at;
    const fade = Math.max(1, Math.round(seg.fade * sampleRate));
    for (let i = 0; i < samples.length && at + i < out.length; i++) {
      if (at + i < 0) continue;
      let gain = 1;
      if (i >= cut) gain = Math.max(0, 1 - (i - cut) / fade);
      if (gain <= 0) break;
      out[at + i] = (out[at + i] as number) + (samples[i] as number) * gain;
    }
  }
  return { sampleRate, channels: [out] };
}

/** Compile a recorded session to a Composition with its voice track. */
export function compileRecording(rec: Recording, options: CompileRecordingOptions = {}): CompiledRecording {
  const scene = rec.scene;
  const ir = scene.ir;
  const lastSound = rec.segments.reduce(
    (a, s) =>
      Math.max(a, s.cut === null ? s.start + (s.audio.channels[0]?.length ?? 0) / s.audio.sampleRate : s.cut + s.fade),
    0,
  );
  const lastChange = scene.log.reduce((a, e) => Math.max(a, e.at), 0);
  const duration = Math.max(rec.duration, lastSound, lastChange + 1) + (options.tail ?? 0.5);
  if (!(duration > 0)) throw liveError('OMNI_LIVE_RECORDING', 'The recording is empty.');
  const rate = options.sampleRate ?? rec.segments[0]?.audio.sampleRate ?? 48_000;
  // Driver props become keyframes of the values shown.
  const nodes: Record<string, Node> = {};
  const drivers = scene.drivers;
  for (const [id, node] of Object.entries(ir.nodes)) {
    const props = { ...node.props };
    for (const [name, prop] of Object.entries(props)) {
      if (typeof prop !== 'object' || prop === null || Array.isArray(prop) || prop.kind !== 'driver') continue;
      const samples = drivers[prop.source as string];
      const fallback = prop.default as Keyframe['value'];
      if (samples === undefined || samples.times.length === 0) props[name] = fallback;
      else {
        const frames: Keyframe[] = [{ at: 0, value: fallback }];
        samples.times.forEach((t, i) => {
          if (t <= duration) frames.push({ at: t, value: samples.values[i] as Keyframe['value'], easing: 'hold' });
        });
        props[name] = { kind: 'keyframes', frames };
      }
    }
    nodes[id] = { ...node, props };
  }
  const voiceSrc = options.voiceSrc ?? 'voice.wav';
  const spoken = rec.segments.length > 0;
  const fps = ir.fps;
  const composition: Composition = {
    ...ir,
    id: options.id ?? `${ir.id}-session`,
    durationFrames: Math.max(1, Math.ceil((duration * fps.num) / fps.den)),
    nodes,
    assets: spoken ? { ...ir.assets, voice: { kind: 'audio', src: voiceSrc, duration } } : { ...ir.assets },
    audio: spoken
      ? audioGraph({
          nodes: [clip({ id: 'voice', asset: 'voice', start: 0 }), bus({ id: 'out', inputs: ['voice'] })],
          output: 'out',
        })
      : ir.audio,
  };
  const problems = validateComposition(composition, { registry: scene.registry });
  if (problems.length > 0) {
    throw liveError('OMNI_LIVE_RECORDING', `The recorded composition is invalid: ${problems[0]?.message}`, {
      cause: problems[0],
      details: { problems: problems.map((p) => p.message) },
    });
  }
  return { composition, voice: spoken ? voiceTrack(rec, duration, rate) : null, duration };
}
