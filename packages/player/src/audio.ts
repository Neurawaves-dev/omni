/**
 * Audio output on an AudioContext: buffers scheduled at exact context times,
 * grouped under gain nodes that fade out together (live barge-in fades a
 * turn's group to 0 over 80 ms), and the audio clock of what is heard.
 * audioPlayback() keeps a Player and a composition's mix on one clock.
 *
 * The types below are the parts of the Web Audio API this file uses, so tests
 * can pass a fake context; a real AudioContext satisfies them.
 */
import type { AudioData } from '@omni/audio';
import { type AudioClockOptions, type AudioClockSource, audioContextClock, type Clock } from './clock.ts';
import { playerError } from './errors.ts';
import type { Player } from './player.ts';

export type AudioParamLike = {
  value: number;
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
  cancelScheduledValues(time: number): unknown;
};

export type AudioNodeLike = {
  connect(destination: AudioNodeLike): unknown;
  disconnect(): void;
};

export type GainNodeLike = AudioNodeLike & { readonly gain: AudioParamLike };

export type AudioBufferLike = {
  readonly duration: number;
  copyToChannel(source: Float32Array<ArrayBuffer>, channel: number): void;
};

export type BufferSourceLike = AudioNodeLike & {
  buffer: AudioBufferLike | null;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
};

/** The parts of an AudioContext the output uses. */
export type AudioContextLike = AudioClockSource & {
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): BufferSourceLike;
  createGain(): GainNodeLike;
};

/** A scheduled buffer. Times are context seconds. */
export type PlayHandle = {
  readonly group: string;
  /** When the first sample plays. */
  readonly start: number;
  /** When the last sample has played. */
  readonly end: number;
  /** Stop now, or at a context time. */
  stop(at?: number): void;
};

export type PlayOptions = {
  /** Sources in one group share a gain node and fade together. Default "main". */
  group?: string;
  /** Seconds into the audio to start from. Default 0. */
  offset?: number;
  /** Seconds to play. Default: to the end. */
  duration?: number;
};

export type FadeResult = {
  group: string;
  /** Context time the ramp starts (now) and reaches 0. */
  from: number;
  to: number;
  /** Sources that were stopped (at `to`). */
  stopped: number;
};

export type AudioOutput = {
  readonly context: AudioContextLike;
  readonly sampleRate: number;
  /** The time of the sample being heard (audioContextClock). */
  readonly clock: Clock;
  /** Gain before the destination; groups connect to it. */
  readonly master: GainNodeLike;
  /** The earliest context time a buffer scheduled now can start without being cut: currentTime plus the lead. */
  earliest(): number;
  play(audio: AudioData, at: number, options?: PlayOptions): PlayHandle;
  /** Ramp a group's gain to 0 over `seconds` from now, and stop its sources when it reaches 0. */
  fade(group: string, seconds: number): FadeResult;
  /** The group's gain node (created on first use), for meters and analysers. */
  groupNode(group: string): GainNodeLike;
  /** Stop every source now. */
  stopAll(): void;
  dispose(): void;
};

export type AudioOutputOptions = {
  /** Seconds between now and the earliest start, so the first samples are never cut. Default 0.03. */
  lead?: number;
  /** How the clock reads the context. Default: the output timestamp. */
  clock?: AudioClockOptions;
  /** Where the master gain connects. Default: the context's destination. */
  destination?: AudioNodeLike;
};

type Group = { gain: GainNodeLike; sources: Set<{ node: BufferSourceLike; end: number }>; faded: number | null };

const finite = (name: string, v: number) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw playerError('OMNI_PLAYER_BAD_OPTIONS', `${name} must be a finite number, got ${String(v)}.`);
  }
  return v;
};

/** Audio output on an AudioContext (or anything shaped like one). */
export function createAudioOutput(ctx: AudioContextLike, options: AudioOutputOptions = {}): AudioOutput {
  const lead = finite('lead', options.lead ?? 0.03);
  const master = ctx.createGain();
  master.connect(options.destination ?? ctx.destination);
  const groups = new Map<string, Group>();
  let disposed = false;
  const alive = () => {
    if (disposed) throw playerError('OMNI_PLAYER_DISPOSED', 'This audio output was disposed.');
  };
  const prune = () => {
    const now = ctx.currentTime;
    for (const [id, g] of groups) {
      for (const s of g.sources) if (s.end <= now) g.sources.delete(s);
      if (g.faded !== null && g.faded <= now && g.sources.size === 0) {
        g.gain.disconnect();
        groups.delete(id);
      }
    }
  };
  const groupNode = (id: string): GainNodeLike => {
    let g = groups.get(id);
    if (g === undefined || g.faded !== null) {
      // A faded group stays silent; new audio in that group gets a fresh gain node.
      if (g !== undefined) groups.delete(id);
      const gain = ctx.createGain();
      gain.connect(master);
      g = { gain, sources: new Set(), faded: null };
      groups.set(id, g);
    }
    return g.gain;
  };
  return {
    context: ctx,
    sampleRate: ctx.sampleRate,
    clock: audioContextClock(ctx, options.clock),
    master,
    earliest: () => ctx.currentTime + lead,
    groupNode: (id) => {
      alive();
      return groupNode(id);
    },
    play(audio, at, opts = {}) {
      alive();
      finite('at', at);
      prune();
      const group = opts.group ?? 'main';
      const gain = groupNode(group);
      const g = groups.get(group) as Group;
      const length = audio.channels[0]?.length ?? 0;
      const buffer = ctx.createBuffer(Math.max(1, audio.channels.length), Math.max(1, length), audio.sampleRate);
      audio.channels.forEach((ch, i) => {
        buffer.copyToChannel(ch as Float32Array<ArrayBuffer>, i);
      });
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      const offset = Math.max(0, opts.offset ?? 0);
      const total = length / audio.sampleRate;
      const duration = Math.max(0, Math.min(opts.duration ?? total - offset, total - offset));
      const start = Math.max(at, ctx.currentTime);
      source.start(start, offset, duration);
      const entry = { node: source, end: start + duration };
      g.sources.add(entry);
      return {
        group,
        start,
        end: start + duration,
        stop(when) {
          const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
          try {
            source.stop(t);
          } catch {
            // Already stopped.
          }
          entry.end = Math.min(entry.end, t);
        },
      };
    },
    fade(group, seconds) {
      alive();
      const s = Math.max(0, finite('seconds', seconds));
      const now = ctx.currentTime;
      const g = groups.get(group);
      if (g === undefined) return { group, from: now, to: now, stopped: 0 };
      const param = g.gain.gain;
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(0, now + s);
      let stopped = 0;
      for (const src of g.sources) {
        if (src.end <= now) continue;
        try {
          src.node.stop(now + s);
        } catch {
          // Already stopped.
        }
        src.end = Math.min(src.end, now + s);
        stopped++;
      }
      g.faded = now + s;
      return { group, from: now, to: now + s, stopped };
    },
    stopAll() {
      const now = ctx.currentTime;
      for (const g of groups.values()) {
        for (const src of g.sources) {
          try {
            src.node.stop(now);
          } catch {
            // Already stopped.
          }
        }
        g.sources.clear();
      }
    },
    dispose() {
      if (disposed) return;
      this.stopAll();
      for (const g of groups.values()) g.gain.disconnect();
      groups.clear();
      master.disconnect();
      disposed = true;
    },
  };
}

/** Plays a composition's mix in step with a player. */
export type AudioPlayback = {
  /** Start sound and visuals together from composition time `from` (default: the player's time). */
  play(from?: number): void;
  pause(): void;
  seek(t: number): void;
  readonly playing: boolean;
  dispose(): void;
};

/**
 * Keep a player's visuals and a mix (for example mixComposition(ir).audio
 * from @omni/audio) on the output's clock: both start at the same context
 * time, and seeking restarts the sound at the new position. Playback rate 1
 * only; the player's loop range is not applied to the sound.
 */
export function audioPlayback(player: Player, output: AudioOutput, audio: AudioData): AudioPlayback {
  if (player.clock !== output.clock) player.setClock(output.clock);
  let handle: PlayHandle | null = null;
  let playing = false;
  const group = `playback-${Math.round(output.earliest() * 1e6)}`;
  const stop = () => {
    handle?.stop();
    handle = null;
  };
  const off = player.on('ended', () => {
    playing = false;
    stop();
  });
  const api: AudioPlayback = {
    play(from) {
      if (player.rate !== 1) {
        throw playerError('OMNI_PLAYER_BAD_OPTIONS', `Audio playback needs rate 1, the player has ${player.rate}.`);
      }
      const t = Math.min(player.duration, Math.max(0, from ?? (player.ended ? 0 : player.time)));
      stop();
      const at = output.earliest();
      handle = output.play(audio, at, { group, offset: t });
      player.play({ from: t, at });
      playing = true;
    },
    pause() {
      stop();
      if (player.playing) player.pause();
      playing = false;
    },
    seek(t) {
      if (playing) api.play(t);
      else player.seek(t);
    },
    get playing() {
      return playing;
    },
    dispose() {
      off();
      stop();
      playing = false;
    },
  };
  return api;
}
