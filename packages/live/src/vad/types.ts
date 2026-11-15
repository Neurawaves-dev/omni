/**
 * Voice activity detection is pluggable. A detector turns audio frames into
 * speech-start and speech-end decisions (energyVad by default, sileroVad
 * with onnxruntime-web); a source (micVad in a page, or a test double) runs
 * a detector on live audio and reports utterances to the engine, which
 * interrupts on speech-start and transcribes on speech-end.
 */
import type { AudioData } from '@omni/audio';

export type VadDecision = 'start' | 'end' | null;

/** Decides, frame by frame, when speech starts and ends. */
export type VadDetector = {
  readonly id: string;
  /** Samples per frame the detector wants at its sample rate. */
  readonly frameSize: number;
  readonly sampleRate: number;
  /** Process one frame (mono, at `sampleRate`); returns a decision when speech starts or ends. */
  process(frame: Float32Array): VadDecision | Promise<VadDecision>;
  reset(): void;
};

export type VadEvents = {
  /** The viewer started speaking: interrupt now. `at` is in the source clock's seconds. */
  'speech-start': { at: number };
  /** The viewer stopped: the utterance's audio, for transcription. */
  'speech-end': { at: number; audio: AudioData | null };
};

/** Live audio through a detector. */
export type VadSource = {
  on<K extends keyof VadEvents>(event: K, listener: (event: VadEvents[K]) => void): () => void;
  start(): void | Promise<void>;
  stop(): void;
};
