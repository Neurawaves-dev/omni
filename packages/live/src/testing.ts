/**
 * Test doubles for live sessions: an audio sink that records what would
 * play, on a fake clock. With fakeTime(), fakeLlm (@omni/llm) and
 * fakeProvider (@omni/speech/core) a whole lesson runs offline and
 * deterministically.
 */
import type { AudioData } from '@omni/audio';
import { Emitter } from './engine/emitter.ts';
import type { AudioSink } from './engine/sink.ts';
import type { FakeTime } from './time.ts';
import type { VadEvents, VadSource } from './vad/types.ts';

export type FakePlay = {
  group: string;
  audio: AudioData;
  start: number;
  /** When it stops: its natural end, or the end of a fade or stop. */
  end: number;
  duration: number;
};

export type FakeFade = { group: string; from: number; to: number };

export type FakeAudioSink = AudioSink & {
  readonly plays: FakePlay[];
  readonly fades: FakeFade[];
  /** The plays sounding at time t (between start and end), with their gain (1, or ramping down in a fade). */
  soundingAt(t: number): { play: FakePlay; gain: number }[];
};

/** A voice-detection source you drive by hand: say() reports a start, then an end with the utterance's audio. */
export type ScriptedVad = VadSource & {
  readonly started: boolean;
  speechStart(at?: number): void;
  speechEnd(audio: AudioData | null, at?: number): void;
};

export function scriptedVad(): ScriptedVad {
  const emitter = new Emitter<VadEvents>();
  let started = false;
  return {
    on: (event, listener) => emitter.on(event, listener),
    start() {
      started = true;
    },
    stop() {
      started = false;
    },
    get started() {
      return started;
    },
    speechStart(at = 0) {
      if (started) emitter.emit('speech-start', { at });
    },
    speechEnd(audio, at = 0) {
      if (started) emitter.emit('speech-end', { at, audio });
    },
  };
}

/** An audio sink on a fake clock. `lead` is the gap between now and the earliest start, as on a real context. */
export function fakeAudioSink(time: FakeTime, options: { lead?: number; sampleRate?: number } = {}): FakeAudioSink {
  const lead = options.lead ?? 0.03;
  const plays: FakePlay[] = [];
  const fades: FakeFade[] = [];
  return {
    clock: time.clock,
    sampleRate: options.sampleRate ?? 48_000,
    plays,
    fades,
    earliest: () => time.now() + lead,
    play(audio, at, opts = {}) {
      const duration = (audio.channels[0]?.length ?? 0) / audio.sampleRate;
      const start = Math.max(at, time.now());
      const p: FakePlay = { group: opts.group ?? 'main', audio, start, end: start + duration, duration };
      plays.push(p);
      return {
        group: p.group,
        start,
        end: p.end,
        stop(when) {
          p.end = Math.min(p.end, Math.max(when ?? time.now(), time.now()));
        },
      };
    },
    fade(group, seconds) {
      const from = time.now();
      const to = from + seconds;
      fades.push({ group, from, to });
      for (const p of plays) if (p.group === group && p.end > from) p.end = Math.min(p.end, Math.max(to, p.start));
      return { group, from, to, stopped: 0 };
    },
    soundingAt(t) {
      return plays
        .filter((p) => p.start <= t && t < p.end)
        .map((p) => {
          const f = fades.find((x) => x.group === p.group && x.from <= t);
          const gain = f === undefined ? 1 : Math.max(0, 1 - (t - f.from) / Math.max(1e-9, f.to - f.from));
          return { play: p, gain };
        });
    },
  };
}
