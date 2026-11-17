/**
 * The microphone for a lesson: permission, a level for the meter, and push to
 * talk. Holding the button records what is said; letting go ends the
 * utterance, which the Omni engine transcribes through the voice proxy (a
 * `VadSource` whose "voice detection" is the person's thumb). Echo from the
 * speakers is why this is not hands-free. The tap that reads the microphone is
 * a file the Worker serves (`/ptt-tap.js`), so the page's script policy needs no
 * blob: URLs.
 */
import type { AudioData } from '@omni/audio';
import { Emitter, LinearResampler, type VadEvents, type VadSource } from '@omni/live';

export type MicStatus = 'idle' | 'asking' | 'ready' | 'blocked' | 'missing' | 'unsupported';

export type Mic = {
  /** What the Omni engine listens to (`omniEngine({ vad })`). */
  readonly source: VadSource;
  status(): MicStatus;
  /** Ask for the microphone. Never throws: the answer is the status. */
  request(): Promise<MicStatus>;
  /** Start recording an utterance; false when there is no microphone to record. */
  press(): boolean;
  /** Stop recording; the utterance goes to the engine a moment later (the tail of the last word). */
  release(): void;
  close(): void;
};

type Handlers = {
  onStatus(status: MicStatus): void;
  /** 0 to 1, about 15 times a second while the microphone is on. */
  onLevel(level: number): void;
};

/** The sample rate speech recognition is given. */
const RATE = 16_000;
/** Utterances shorter than this are taps, not speech. */
const MIN_SECONDS = 0.3;
/** Seconds kept after letting go, so the end of the last word is not cut. */
const TAIL_MS = 180;

export function createMic(ctx: AudioContext, handlers: Handlers): Mic {
  const events = new Emitter<VadEvents>();
  let status: MicStatus = 'idle';
  let stream: MediaStream | null = null;
  let node: AudioWorkletNode | null = null;
  let resampler: LinearResampler | null = null;
  let chunks: Float32Array[] | null = null;
  let length = 0;
  let level = 0;
  let lastLevel = 0;

  const setStatus = (next: MicStatus) => {
    status = next;
    handlers.onStatus(next);
  };

  const finish = () => {
    const parts = chunks;
    chunks = null;
    if (parts === null) return;
    const samples = new Float32Array(length);
    let at = 0;
    for (const part of parts) {
      samples.set(part, at);
      at += part.length;
    }
    length = 0;
    const audio: AudioData | null =
      samples.length / RATE >= MIN_SECONDS ? { sampleRate: RATE, channels: [samples] } : null;
    events.emit('speech-end', { at: ctx.currentTime, audio });
  };

  const onBlock = (block: Float32Array) => {
    let sum = 0;
    for (const v of block) sum += v * v;
    const rms = Math.sqrt(sum / Math.max(1, block.length));
    // Quick to rise, slow to fall (about a tenth of a second to halve), so the meter reads like a voice.
    level = Math.max(Math.min(1, rms * 6), level * 0.985);
    const now = performance.now();
    if (now - lastLevel >= 66) {
      lastLevel = now;
      handlers.onLevel(level);
    }
    if (chunks !== null && resampler !== null) {
      const out = resampler.push(block);
      chunks.push(out);
      length += out.length;
    }
  };

  async function attach(media: MediaStream): Promise<void> {
    if (ctx.audioWorklet === undefined) throw new Error('This browser has no AudioWorklet.');
    await ctx.audioWorklet.addModule('/ptt-tap.js');
    const input = ctx.createMediaStreamSource(media);
    node = new AudioWorkletNode(ctx, 'omni-ptt-tap', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    const mute = ctx.createGain();
    mute.gain.value = 0;
    input.connect(node);
    node.connect(mute).connect(ctx.destination);
    node.port.onmessage = (event: MessageEvent<Float32Array>) => onBlock(event.data);
  }

  return {
    source: {
      on: (event, listener) => events.on(event, listener),
      start() {},
      stop() {},
    },
    status: () => status,
    async request() {
      if (status === 'ready') return status;
      if (navigator.mediaDevices?.getUserMedia === undefined) {
        setStatus('unsupported');
        return status;
      }
      setStatus('asking');
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        await attach(stream);
        setStatus('ready');
      } catch (error) {
        const name = (error as { name?: string }).name ?? '';
        for (const track of stream?.getTracks() ?? []) track.stop();
        stream = null;
        setStatus(
          name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError'
            ? 'missing'
            : name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError'
              ? 'blocked'
              : 'unsupported',
        );
      }
      return status;
    },
    press() {
      if (status !== 'ready' || node === null || chunks !== null) return false;
      resampler = new LinearResampler(ctx.sampleRate, RATE);
      chunks = [];
      length = 0;
      events.emit('speech-start', { at: ctx.currentTime });
      return true;
    },
    release() {
      if (chunks === null) return;
      setTimeout(finish, TAIL_MS);
    },
    close() {
      node?.port.close();
      node?.disconnect();
      node = null;
      for (const track of stream?.getTracks() ?? []) track.stop();
      stream = null;
      chunks = null;
      events.clear();
    },
  };
}
