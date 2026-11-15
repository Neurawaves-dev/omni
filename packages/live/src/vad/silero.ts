/**
 * A Silero voice activity detector on onnxruntime-web. Pass the runtime
 * module (`import * as ort from 'onnxruntime-web'`) and the model, as bytes
 * or a URL your page serves: Omni ships no weights. The adapter speaks the
 * v5 model's interface (input [1, 64 + 512] at 16 kHz with 64 samples of
 * context, state [2, 1, 128], sr int64; output probability and the next
 * state) and turns probabilities into starts and ends with hysteresis.
 */
import { liveError } from '../errors.ts';
import type { VadDecision, VadDetector } from './types.ts';

export type OrtTensorLike = { readonly data: unknown; readonly dims: readonly number[] };

export type OrtSessionLike = {
  run(feeds: Record<string, OrtTensorLike>): Promise<Record<string, OrtTensorLike>>;
  release?(): Promise<void>;
};

/** The parts of onnxruntime-web the adapter uses. */
export type OrtLike = {
  Tensor: new (type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: readonly number[]) => OrtTensorLike;
  InferenceSession: {
    create(model: string | ArrayBuffer | Uint8Array, options?: Record<string, unknown>): Promise<OrtSessionLike>;
  };
};

export type SileroVadOptions = {
  ort: OrtLike;
  /** The ONNX model: bytes, or a URL the runtime fetches. */
  model: string | ArrayBuffer | Uint8Array;
  /** Speech starts above this probability. Default 0.5. */
  threshold?: number;
  /** And ends below this one. Default 0.35. */
  negThreshold?: number;
  /** Seconds above the threshold before a start. Default 0.1. */
  minSpeech?: number;
  /** Seconds below the end threshold before an end. Default 0.5. */
  hangover?: number;
  /** Session options for InferenceSession.create (execution providers, threads). */
  sessionOptions?: Record<string, unknown>;
};

const RATE = 16_000;
const FRAME = 512;
const CONTEXT = 64;

/** Load the model and return a detector. */
export async function sileroVad(
  options: SileroVadOptions,
): Promise<VadDetector & { readonly probability: number; dispose(): Promise<void> }> {
  const { ort } = options;
  let session: OrtSessionLike;
  try {
    session = await ort.InferenceSession.create(options.model, options.sessionOptions ?? {});
  } catch (cause) {
    throw liveError('OMNI_LIVE_VAD', 'The Silero model could not be loaded.', { cause });
  }
  const threshold = options.threshold ?? 0.5;
  const negThreshold = options.negThreshold ?? 0.35;
  const frameSeconds = FRAME / RATE;
  const minFrames = Math.max(1, Math.round((options.minSpeech ?? 0.1) / frameSeconds));
  const hangFrames = Math.max(1, Math.round((options.hangover ?? 0.5) / frameSeconds));
  const sr = new ort.Tensor('int64', BigInt64Array.from([BigInt(RATE)]), []);
  let state = new Float32Array(2 * 128);
  let context = new Float32Array(CONTEXT);
  let speaking = false;
  let run = 0;
  let probability = 0;
  return {
    id: 'silero',
    frameSize: FRAME,
    sampleRate: RATE,
    get probability() {
      return probability;
    },
    async process(frame): Promise<VadDecision> {
      const input = new Float32Array(CONTEXT + FRAME);
      input.set(context, 0);
      input.set(frame.subarray(0, FRAME), CONTEXT);
      context = input.slice(input.length - CONTEXT);
      let out: Record<string, OrtTensorLike>;
      try {
        out = await session.run({
          input: new ort.Tensor('float32', input, [1, input.length]),
          state: new ort.Tensor('float32', state, [2, 1, 128]),
          sr,
        });
      } catch (cause) {
        throw liveError('OMNI_LIVE_VAD', 'The Silero model failed on a frame.', { cause });
      }
      probability = Number((out.output?.data as ArrayLike<number> | undefined)?.[0] ?? 0);
      const next = out.stateN?.data;
      if (next instanceof Float32Array && next.length === state.length) state = next.slice();
      if (!speaking) {
        run = probability >= threshold ? run + 1 : 0;
        if (run >= minFrames) {
          speaking = true;
          run = 0;
          return 'start';
        }
      } else {
        run = probability < negThreshold ? run + 1 : 0;
        if (run >= hangFrames) {
          speaking = false;
          run = 0;
          return 'end';
        }
      }
      return null;
    },
    reset() {
      state = new Float32Array(2 * 128);
      context = new Float32Array(CONTEXT);
      speaking = false;
      run = 0;
      probability = 0;
    },
    async dispose() {
      await session.release?.();
    },
  };
}
