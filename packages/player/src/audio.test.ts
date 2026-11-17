import { encodeWav } from '@omni/audio';
import { describe, expect, it } from 'vitest';
import {
  type AudioContextLike,
  type AudioParamLike,
  audioPlayback,
  createAudioOutput,
  decodeAudioBytes,
  fetchAudioAssets,
  manualClock,
  Player,
  type PlayerTarget,
} from './index.ts';

type Ramp = { kind: string; value: number; time: number };

/** A fake AudioContext that records what is scheduled. */
function fakeContext(sampleRate = 48_000) {
  const log: string[] = [];
  const params: Ramp[][] = [];
  const ctx = {
    currentTime: 1,
    sampleRate,
    state: 'running',
    destination: { connect: () => undefined, disconnect: () => undefined },
    createBuffer(channels: number, length: number, rate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        duration: length / rate,
        data,
        copyToChannel(src: Float32Array, ch: number) {
          data[ch]?.set(src);
        },
      };
    },
    createBufferSource() {
      const node = {
        buffer: null as unknown,
        connect: () => undefined,
        disconnect: () => undefined,
        start(when = 0, offset = 0, duration = 0) {
          log.push(`start ${when.toFixed(3)} ${offset.toFixed(3)} ${duration.toFixed(3)}`);
        },
        stop(when = 0) {
          log.push(`stop ${when.toFixed(3)}`);
        },
      };
      return node;
    },
    createGain() {
      const ramps: Ramp[] = [];
      params.push(ramps);
      const gain: AudioParamLike = {
        value: 1,
        setValueAtTime(value, time) {
          ramps.push({ kind: 'set', value, time });
        },
        linearRampToValueAtTime(value, time) {
          ramps.push({ kind: 'ramp', value, time });
        },
        cancelScheduledValues(time) {
          ramps.push({ kind: 'cancel', value: 0, time });
        },
      };
      return { gain, connect: () => undefined, disconnect: () => log.push('disconnect') };
    },
  };
  return { ctx: ctx as typeof ctx & AudioContextLike, log, params };
}

const tone = (seconds: number, rate = 48_000) => ({ sampleRate: rate, channels: [new Float32Array(seconds * rate)] });

describe('audio output', () => {
  it('schedules buffers at context times, never in the past', () => {
    const { ctx, log } = fakeContext();
    const out = createAudioOutput(ctx, { lead: 0.05 });
    expect(out.earliest()).toBeCloseTo(1.05);
    const a = out.play(tone(0.5), 2);
    expect([a.start, a.end]).toEqual([2, 2.5]);
    const late = out.play(tone(0.5), 0.2);
    expect(late.start).toBe(1);
    const part = out.play(tone(1), 3, { offset: 0.25, duration: 0.5 });
    expect([part.start, part.end]).toEqual([3, 3.5]);
    expect(log).toEqual(['start 2.000 0.000 0.500', 'start 1.000 0.000 0.500', 'start 3.000 0.250 0.500']);
  });

  it('fades a group to 0 and stops its sources at the end of the ramp, leaving other groups alone', () => {
    const { ctx, log, params } = fakeContext();
    const out = createAudioOutput(ctx);
    out.play(tone(2), 1.5, { group: 'turn-1' });
    out.play(tone(2), 1.5, { group: 'other' });
    ctx.currentTime = 2;
    const fade = out.fade('turn-1', 0.08);
    expect(fade).toEqual({ group: 'turn-1', from: 2, to: 2.08, stopped: 1 });
    // params[0] is the master; params[1] the turn's group.
    expect(params[1]).toEqual([
      { kind: 'cancel', value: 0, time: 2 },
      { kind: 'set', value: 1, time: 2 },
      { kind: 'ramp', value: 0, time: 2.08 },
    ]);
    expect(params[2]).toEqual([]);
    expect(log.filter((l) => l.startsWith('stop'))).toEqual(['stop 2.080']);
    // New audio in a faded group gets a fresh gain node at full level.
    out.play(tone(0.1), 3, { group: 'turn-1' });
    expect(params).toHaveLength(4);
  });

  it('plays a mix in step with a player on the output clock', () => {
    const { ctx, log } = fakeContext();
    const out = createAudioOutput(ctx, { lead: 0.03 });
    const target: PlayerTarget = { duration: 4, fps: { num: 30, den: 1 }, frameCount: 120, drawFrame: () => undefined };
    const frames: (() => void)[] = [];
    const player = new Player(target, {
      clock: manualClock(),
      requestFrame: (cb) => frames.push(() => cb(0)),
      cancelFrame: () => undefined,
    });
    const playback = audioPlayback(player, out, tone(4));
    expect(player.clock).toBe(out.clock);
    playback.play(1.5);
    expect(log.at(-1)).toBe('start 1.030 1.500 2.500');
    expect(playback.playing).toBe(true);
    playback.seek(3);
    expect(log.slice(-2)).toEqual(['stop 1.000', 'start 1.030 3.000 1.000']);
    playback.pause();
    expect(player.playing).toBe(false);
    playback.dispose();
  });
});

describe('audio assets', () => {
  it('decodes WAV with the pure decoder and other formats through the context', async () => {
    const wav = encodeWav(
      { sampleRate: 16_000, channels: [new Float32Array([0, 0.5, -0.5, 0.25])] },
      { format: 'f32' },
    );
    const decoded = await decodeAudioBytes(wav, 'vo');
    expect(decoded.sampleRate).toBe(16_000);
    expect([...(decoded.channels[0] ?? [])]).toEqual([0, 0.5, -0.5, 0.25]);
    await expect(decodeAudioBytes(new Uint8Array([1, 2, 3]), 'mp3')).rejects.toMatchObject({
      code: 'OMNI_PLAYER_AUDIO_DECODE',
    });
    const context = {
      decodeAudioData: async () => ({
        numberOfChannels: 1,
        sampleRate: 8000,
        getChannelData: () => new Float32Array([0.1]),
      }),
    };
    expect((await decodeAudioBytes(new Uint8Array([1, 2, 3]), 'mp3', { context })).sampleRate).toBe(8000);
  });

  it("drops the MP3 priming of what the context decodes, so sample 0 is the voice's time 0", async () => {
    // MPEG-1 layer III, 64 kb/s, 44.1 kHz, mono frames of 208 bytes: an all-zero reserved frame, then speech.
    const frame = (fill: number) => {
      const f = new Uint8Array(208).fill(fill);
      f.set([0xff, 0xfb, 0x50, 0xc4], 0);
      return f;
    };
    const reserved = new Uint8Array([...frame(0), ...frame(7)]);
    const tagged = new Uint8Array([
      ...frame(0).map((b, i) => (i >= 21 && i < 25 ? 'Info'.charCodeAt(i - 21) : b)),
      ...frame(7),
    ]);
    const ramp = (rate: number) => ({
      decodeAudioData: async () => ({
        numberOfChannels: 2,
        sampleRate: rate,
        getChannelData: (c: number) => Float32Array.from({ length: 6000 }, (_, i) => (c === 0 ? i : -i)),
      }),
    });
    const at44 = await decodeAudioBytes(reserved, 'vo', { context: ramp(44_100) });
    expect(at44.channels[0]?.length).toBe(6000 - 2257);
    expect(at44.channels[0]?.[0]).toBe(2257);
    expect(at44.channels[1]?.[0]).toBe(-2257);
    // A context at 48 kHz decodes to 48 kHz: the skip is scaled.
    const at48 = await decodeAudioBytes(reserved, 'vo', { context: ramp(48_000) });
    expect(at48.channels[0]?.[0]).toBe(Math.round((2257 * 48_000) / 44_100));
    // Tagged MP3 (the decoder trims it) and `trimPriming: false` come back as decoded.
    expect((await decodeAudioBytes(tagged, 'vo', { context: ramp(44_100) })).channels[0]?.[0]).toBe(0);
    expect(
      (await decodeAudioBytes(reserved, 'vo', { context: ramp(44_100), trimPriming: false })).channels[0]?.[0],
    ).toBe(0);
    // The same through fetchAudioAssets.
    const assets = await fetchAudioAssets({ assets: { vo: { kind: 'audio', src: 'vo.mp3' } } } as never, {
      baseUrl: 'http://127.0.0.1:1/media/',
      context: ramp(44_100),
      fetch: async () => ({ ok: true, status: 200, arrayBuffer: async () => reserved.slice().buffer }),
    });
    expect(assets.vo?.channels[0]?.[0]).toBe(2257);
  });

  it('fetches every audio asset of a composition relative to a base URL', async () => {
    const wav = encodeWav({ sampleRate: 24_000, channels: [new Float32Array(10)] }, { format: 's16' });
    const urls: string[] = [];
    const ir = {
      assets: {
        vo: { kind: 'audio', src: 'vo.wav' },
        pic: { kind: 'image', src: 'pic.png' },
      },
    } as never;
    const assets = await fetchAudioAssets(ir, {
      baseUrl: 'http://127.0.0.1:1/media/',
      fetch: async (url) => {
        urls.push(url);
        return { ok: true, status: 200, arrayBuffer: async () => wav.slice().buffer };
      },
    });
    expect(urls).toEqual(['http://127.0.0.1:1/media/vo.wav']);
    expect(Object.keys(assets)).toEqual(['vo']);
    expect(assets.vo?.channels[0]?.length).toBe(10);
  });
});
