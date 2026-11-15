/**
 * Voice detection on live audio in a page: an AudioWorklet taps a source
 * node (the microphone's MediaStreamAudioSourceNode), the samples are
 * resampled to the detector's rate and cut into its frames, and each
 * utterance is collected, with a little audio from before the start, for
 * transcription. The tap's processor is a few lines, loaded from a Blob URL,
 * so nothing extra has to be served.
 */
import type { AudioData } from '@omni/audio';
import { Emitter } from '../engine/emitter.ts';
import { liveError } from '../errors.ts';
import type { VadDetector, VadEvents, VadSource } from './types.ts';

const TAP = 'omni-vad-tap';
const TAP_SOURCE = `class OmniVadTap extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
}
registerProcessor('${TAP}', OmniVadTap);`;

export type MicVadOptions = {
  context: AudioContext;
  /** The audio to watch, for example context.createMediaStreamSource(stream). */
  source: AudioNode;
  detector: VadDetector;
  /** Seconds of audio kept from before a start. Default 0.3. */
  preRoll?: number;
  /** Longest utterance in seconds; longer ones end there. Default 30. */
  maxUtterance?: number;
};

/** A streaming linear resampler, enough for voice detection and transcription. */
export class LinearResampler {
  readonly ratio: number;
  /** Position of the next output sample, in input samples from the start of the next block (may be -1..0). */
  #pos = 0;
  /** The last sample of the previous block (index -1). */
  #prev = 0;
  constructor(from: number, to: number) {
    this.ratio = from / to;
  }
  push(input: Float32Array): Float32Array {
    const n = input.length;
    if (n === 0) return new Float32Array(0);
    const at = (k: number) => (k < 0 ? this.#prev : (input[Math.min(k, n - 1)] as number));
    const out: number[] = [];
    while (this.#pos <= n - 1) {
      const i = Math.floor(this.#pos);
      const f = this.#pos - i;
      out.push(at(i) + (at(i + 1) - at(i)) * f);
      this.#pos += this.ratio;
    }
    this.#pos -= n;
    this.#prev = input[n - 1] as number;
    return Float32Array.from(out);
  }
}

/** Watch a source node with a detector. start() loads the tap; stop() disconnects it. */
export function micVad(options: MicVadOptions): VadSource {
  const { context, source, detector } = options;
  const emitter = new Emitter<VadEvents>();
  const preRoll = Math.round((options.preRoll ?? 0.3) * detector.sampleRate);
  const maxSamples = Math.round((options.maxUtterance ?? 30) * detector.sampleRate);
  let node: AudioWorkletNode | null = null;
  let sink: GainNode | null = null;
  let resampler: LinearResampler | null = null;
  let pending = new Float32Array(0);
  let history: Float32Array[] = [];
  let historyLength = 0;
  let utterance: Float32Array[] | null = null;
  let utteranceLength = 0;
  let busy: Promise<void> = Promise.resolve();

  const finish = () => {
    if (utterance === null) return;
    const audio = new Float32Array(utteranceLength);
    let at = 0;
    for (const part of utterance) {
      audio.set(part, at);
      at += part.length;
    }
    utterance = null;
    utteranceLength = 0;
    const data: AudioData = { sampleRate: detector.sampleRate, channels: [audio] };
    emitter.emit('speech-end', { at: context.currentTime, audio: data });
  };

  const onFrame = async (frame: Float32Array) => {
    // Keep a short history for the pre-roll.
    history.push(frame);
    historyLength += frame.length;
    while (historyLength - (history[0]?.length ?? 0) >= preRoll && history.length > 1) {
      historyLength -= (history.shift() as Float32Array).length;
    }
    if (utterance !== null) {
      utterance.push(frame);
      utteranceLength += frame.length;
    }
    const decision = await detector.process(frame);
    if (decision === 'start' && utterance === null) {
      utterance = [...history];
      utteranceLength = historyLength;
      emitter.emit('speech-start', { at: context.currentTime });
    } else if (decision === 'end' || (utterance !== null && utteranceLength >= maxSamples)) {
      finish();
    }
  };

  return {
    on: (event, listener) => emitter.on(event, listener),
    async start() {
      if (node !== null) return;
      if (typeof AudioWorkletNode !== 'function' || context.audioWorklet === undefined) {
        throw liveError('OMNI_LIVE_VAD', 'This browser has no AudioWorklet.');
      }
      const url = URL.createObjectURL(new Blob([TAP_SOURCE], { type: 'text/javascript' }));
      try {
        await context.audioWorklet.addModule(url);
      } catch (cause) {
        throw liveError('OMNI_LIVE_VAD', 'The voice detection tap could not load.', { cause });
      } finally {
        URL.revokeObjectURL(url);
      }
      resampler = new LinearResampler(context.sampleRate, detector.sampleRate);
      node = new AudioWorkletNode(context, TAP, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      sink = context.createGain();
      sink.gain.value = 0;
      source.connect(node);
      node.connect(sink).connect(context.destination);
      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        const samples = resampler?.push(event.data) ?? new Float32Array(0);
        const joined = new Float32Array(pending.length + samples.length);
        joined.set(pending, 0);
        joined.set(samples, pending.length);
        let at = 0;
        const frames: Float32Array[] = [];
        while (joined.length - at >= detector.frameSize) {
          frames.push(joined.slice(at, at + detector.frameSize));
          at += detector.frameSize;
        }
        pending = joined.slice(at);
        // Frames run one after another, even when the detector is async.
        for (const frame of frames) busy = busy.then(() => onFrame(frame));
      };
    },
    stop() {
      node?.port.close();
      node?.disconnect();
      sink?.disconnect();
      try {
        source.disconnect(node as AudioWorkletNode);
      } catch {
        // Already disconnected.
      }
      node = null;
      sink = null;
      finish();
      detector.reset();
      history = [];
      historyLength = 0;
      pending = new Float32Array(0);
    },
  };
}
