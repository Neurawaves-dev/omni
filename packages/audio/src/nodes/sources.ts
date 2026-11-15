/** Source processors: clips and voices (decoded audio) and synth nodes (recipes played at times). */
import type { Block } from '../buffer.ts';
import { BLOCK } from '../constants.ts';
import type { ParamFn } from '../graph/params.ts';
import { SynthVoice, type Trigger, triggerEnd } from '../synth/voice.ts';
import { applyGainPan, type BlockTime, type Processor } from './processor.ts';

export type ClipSettings = {
  /** Stereo channels at 48 kHz. */
  left: Float32Array;
  right: Float32Array;
  /** Composition sample where playback starts. */
  start: number;
  /** First asset sample played. */
  offset: number;
  /** Samples played (Infinity loops forever). */
  length: number;
  loop: boolean;
  fadeIn: number;
  fadeOut: number;
  gain: ParamFn;
  pan: ParamFn;
};

export class ClipSource implements Processor {
  readonly latency = 0;
  readonly s: ClipSettings;
  readonly #loopLength: number;

  constructor(settings: ClipSettings) {
    this.s = settings;
    this.#loopLength = Math.max(0, settings.left.length - settings.offset);
  }

  /** Last composition sample (exclusive) this clip can sound at. */
  get end(): number {
    return this.s.start + this.s.length;
  }

  process(time: BlockTime, _input: Block, _side: Block | null, out: Block): void {
    const s = this.s;
    const from = Math.max(0, s.start - time.start);
    const to = Math.min(BLOCK, s.start + s.length - time.start);
    if (from >= BLOCK || to <= 0 || from >= to || this.#loopLength === 0) {
      out.clear();
      return;
    }
    const { l, r } = out;
    l.fill(0);
    r.fill(0);
    const assetLength = s.left.length;
    const loopLength = this.#loopLength;
    const finite = Number.isFinite(s.length);
    for (let i = from; i < to; i++) {
      const pos = time.start + i - s.start;
      const index = s.offset + (s.loop ? pos % loopLength : pos);
      if (index >= assetLength) continue;
      let g = 1;
      if (pos < s.fadeIn) g = pos / s.fadeIn;
      if (finite && s.fadeOut > 0) {
        const left = s.length - pos;
        if (left < s.fadeOut) g *= left / s.fadeOut;
      }
      l[i] = (s.left[index] as number) * g;
      r[i] = (s.right[index] as number) * g;
    }
    out.silent = false;
    applyGainPan(out, s.gain, s.pan, time);
  }
}

export class SynthSource implements Processor {
  readonly latency = 0;
  readonly #triggers: Trigger[];
  readonly #gain: ParamFn;
  readonly #pan: ParamFn;
  readonly #active: SynthVoice[] = [];
  #next = 0;
  /** Last composition sample (exclusive) any trigger sounds at. */
  readonly end: number;

  constructor(triggers: Trigger[], gain: ParamFn, pan: ParamFn) {
    this.#triggers = [...triggers].sort((a, b) => a.start - b.start);
    this.#gain = gain;
    this.#pan = pan;
    let end = 0;
    for (const t of this.#triggers) end = Math.max(end, triggerEnd(t));
    this.end = end;
  }

  process(time: BlockTime, _input: Block, _side: Block | null, out: Block): void {
    const blockEnd = time.start + BLOCK;
    const triggers = this.#triggers;
    while (this.#next < triggers.length && (triggers[this.#next] as Trigger).start < blockEnd) {
      this.#active.push(new SynthVoice(triggers[this.#next] as Trigger));
      this.#next++;
    }
    if (this.#active.length === 0) {
      out.clear();
      return;
    }
    out.l.fill(0);
    out.r.fill(0);
    for (const voice of this.#active) voice.render(out.l, out.r, time.start, BLOCK);
    for (let i = this.#active.length - 1; i >= 0; i--) {
      if ((this.#active[i] as SynthVoice).end <= blockEnd) this.#active.splice(i, 1);
    }
    out.silent = false;
    applyGainPan(out, this.#gain, this.#pan, time);
  }
}
