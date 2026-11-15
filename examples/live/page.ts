/**
 * The live lesson demo (T21). Offline by default: a scripted model streams
 * the lesson in chunks at a model-like pace, and fake speech (formant audio
 * with exact word timings) voices it, so the page needs no network and no
 * keys. With `real providers` checked, the model goes through the dev
 * server's chat-completions route and speech through its speech route
 * (examples/live/server.ts), both bound to 127.0.0.1.
 *
 * window.omniLive.measure() runs a scripted session for the headless
 * harness (examples/live/run.ts): a lesson, a barge-in mid-word, a late
 * image that holds the narration, and the recording.
 */
import { encodeWav } from '@omni/audio';
import { serialize } from '@omni/core';
import {
  type CueEvent,
  compileRecording,
  createLiveView,
  energyVad,
  type InterruptInfo,
  type LiveState,
  micVad,
  omniEngine,
  speechClient,
  type TurnMetrics,
  type VadSource,
} from '@omni/live';
import { openaiCompatible } from '@omni/llm';
import { createAudioOutput, decodeAudioBytes } from '@omni/player';
import { loadCanvasKit } from '@omni/render/browser';
import { type AudioDecoder, fakeProvider, pureDecoder, type SpeechProvider } from '@omni/speech/core';
import { loadFonts, textReady } from '@omni/text/browser';
import { INSTRUCTIONS, lessonScene, pacedModel } from './lesson.ts';

type Mode = 'fake' | 'real';
type ServerConfig = { llm: { model: string } | null; voice: boolean };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Fake speech that also "hears" the viewer: the mic's utterances become the next canned question. */
function offlineSpeech(): SpeechProvider {
  const voice = fakeProvider({ sampleRate: 24_000 });
  const questions = ['Why does the height have to go straight up?', 'So a longer base means more area?'];
  return { ...voice, transcribe: async () => ({ text: questions.shift() ?? 'Thanks!', words: [] }) };
}

async function serverConfig(): Promise<ServerConfig | null> {
  try {
    const r = await fetch('/config.json');
    return r.ok ? ((await r.json()) as ServerConfig) : null;
  } catch {
    return null;
  }
}

async function session(options: { mode: Mode; assetDelay?: number; vad?: (ctx: AudioContext) => Promise<VadSource> }) {
  const canvas = $<HTMLCanvasElement>('view');
  const ctx = new AudioContext({ sampleRate: 48_000, latencyHint: 'interactive' });
  await ctx.resume();
  const output = createAudioOutput(ctx, { lead: 0.05 });
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  output.master.connect(analyser);
  const scene = lessonScene();
  const view = await createLiveView(canvas, scene, {
    clock: output.clock,
    background: '#0b1026',
    assets: { baseUrl: new URL('/media/', location.href) },
  });
  const loadAsset =
    options.assetDelay === undefined
      ? view.loadAsset
      : async (...args: Parameters<typeof view.loadAsset>) => {
          // A slow network, to show the narration holding at a sentence boundary.
          await sleep((options.assetDelay as number) * 1000);
          return view.loadAsset(...args);
        };
  const config = options.mode === 'real' ? await serverConfig() : null;
  const real = options.mode === 'real' && config?.llm !== null && config?.llm !== undefined && config.voice;
  const decode: AudioDecoder = (bytes, meta) =>
    meta.format === 'wav' || meta.format === 'pcm'
      ? pureDecoder(bytes, meta)
      : decodeAudioBytes(bytes, 'speech', { context: ctx });
  const vad = options.vad === undefined ? undefined : await options.vad(ctx);
  const engine = omniEngine({
    model: real
      ? {
          provider: openaiCompatible({
            baseUrl: new URL('/llm', location.href).href,
            id: 'dev-server',
            prices: 'free',
          }),
          model: config?.llm?.model ?? 'default',
        }
      : { provider: pacedModel(), model: 'scripted' },
    speech: real ? speechClient({ endpoint: '/voice' }) : offlineSpeech(),
    audio: output,
    scene,
    loadAsset,
    decode,
    instructions: INSTRUCTIONS,
    lang: 'en',
    ...(vad === undefined ? {} : { vad }),
  });
  await engine.start();
  view.start(output.clock.now() - engine.time);
  // The live value behind the meter, as a slider would send it.
  const feeder = setInterval(() => {
    const t = engine.time;
    scene.feed('base-length', 140 + 90 * Math.sin(t * 0.9), Math.max(0, t));
  }, 250);
  return {
    ctx,
    output,
    analyser,
    scene,
    view,
    engine,
    real,
    async close() {
      clearInterval(feeder);
      await engine.dispose();
      view.dispose();
      await ctx.close();
    },
  };
}

type Session = Awaited<ReturnType<typeof session>>;

function peak(analyser: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(buf);
  let p = 0;
  for (const v of buf) p = Math.max(p, Math.abs(v));
  return p;
}

let lastComposition: string | null = null;
let lastVoice: Uint8Array | null = null;

const harness = {
  async init() {
    await loadCanvasKit({ wasmUrl: '/canvaskit/canvaskit.wasm' });
    const fonts = await loadFonts({ baseUrl: '/fonts/' });
    await textReady();
    return { userAgent: navigator.userAgent, fonts: fonts.families.length, crossOriginIsolated };
  },

  /**
   * A scripted session on the real AudioContext clock: the lesson, a
   * barge-in mid-word in sentence `interruptAt` (0-based), then two more
   * turns, the first of which shows an image that loads `assetDelay`
   * seconds late. Returns per-turn metrics, every cue event, the fade, and
   * draw errors; keeps the recording for composition() and voice().
   */
  async measure(options: { interruptAt?: number; into?: number; assetDelay?: number } = {}) {
    const s: Session = await session({ mode: 'fake', assetDelay: options.assetDelay ?? 1.5 });
    const { engine, analyser, ctx, view, output } = s;
    const cues: CueEvent[] = [];
    const states: { state: LiveState; at: number }[] = [];
    const draws: number[] = [];
    let started = 0;
    engine.on('cue', (c) => cues.push(c));
    engine.on('state', (e) => {
      states.push({ state: e.state, at: engine.time });
      console.log(`state ${e.state} at ${engine.time.toFixed(3)} (context ${ctx.currentTime.toFixed(3)})`);
    });
    engine.on('error', (e) => console.log(`live error ${e.error.code}: ${e.error.message}`));
    engine.on('transcript', (e) => {
      if (e.role === 'assistant' && !e.final) started++;
    });
    view.player.on('draw', (e) => draws.push(e.t));
    const metrics: TurnMetrics[] = [];
    const buf = new Float32Array(analyser.fftSize);
    // Turn 1, interrupted mid-word.
    const turn1 = engine.sendText('How do I find the area of a triangle?');
    const target = (options.interruptAt ?? 2) + 1;
    for (let i = 0; i < 4000 && started < target; i++) await sleep(5);
    await sleep((options.into ?? 0.5) * 1000);
    for (let i = 0; i < 400 && peak(analyser, buf) < 0.05; i++) await sleep(2);
    const levelBefore = peak(analyser, buf);
    const interruptCtx = ctx.currentTime;
    const interruptWall = performance.now();
    const info: InterruptInfo | null = engine.interrupt();
    let silentCtx: number | null = null;
    let silentWall: number | null = null;
    for (let i = 0; i < 500; i++) {
      if (peak(analyser, buf) < 1e-4) {
        silentCtx = ctx.currentTime;
        silentWall = performance.now();
        break;
      }
      await sleep(1);
    }
    metrics.push(await turn1);
    // Turns 2 and 3: an answer with a late image, then a short one.
    metrics.push(await engine.sendText('Why does the height have to go straight up?'));
    metrics.push(await engine.sendText('So a longer base means more area?'));
    await sleep(600);
    const fired = cues.filter((c) => c.status === 'fired');
    const drawErrors = fired.map((c) => {
      const first = draws.find((t) => t >= c.time);
      return first === undefined ? null : first - c.time;
    });
    const rec = engine.recording();
    const compiled = compileRecording(rec, { voiceSrc: 'voice.wav' });
    lastComposition = serialize(compiled.composition);
    lastVoice = compiled.voice === null ? null : encodeWav(compiled.voice, { format: 's16' });
    const result = {
      metrics,
      cues,
      states,
      interrupt: info,
      fade: {
        rampMs: info === null ? null : (info.silentAt - info.at) * 1000,
        levelBefore,
        silentAfterMsContext: silentCtx === null ? null : (silentCtx - interruptCtx) * 1000,
        silentAfterMsWall: silentWall === null ? null : silentWall - interruptWall,
      },
      drawErrorsMs: drawErrors.map((e) => (e === null ? null : e * 1000)),
      draws: draws.length,
      sessionSeconds: engine.time,
      audio: {
        sampleRate: ctx.sampleRate,
        baseLatency: ctx.baseLatency,
        outputLatency: ctx.outputLatency,
        lead: output.earliest() - ctx.currentTime,
      },
      recording: { duration: compiled.duration, segments: rec.segments.length, log: rec.scene.log.length },
    };
    await s.close();
    return result;
  },

  composition(): string {
    if (lastComposition === null) throw new Error('no recording yet');
    return lastComposition;
  },

  voice(): Uint8Array {
    if (lastVoice === null) throw new Error('no voice yet');
    return lastVoice;
  },
};

(globalThis as { omniLive?: typeof harness }).omniLive = harness;

/** The interactive page. */
async function main() {
  const start = $<HTMLButtonElement>('start');
  const real = $<HTMLInputElement>('real');
  const mic = $<HTMLButtonElement>('mic');
  const stop = $<HTMLButtonElement>('stop');
  const form = $<HTMLFormElement>('ask');
  const input = $<HTMLInputElement>('text');
  const send = form.querySelector('button') as HTMLButtonElement;
  const state = $<HTMLSpanElement>('state');
  const transcript = $<HTMLDivElement>('transcript');
  const metricsLine = $<HTMLDivElement>('metrics');
  const config = await serverConfig();
  real.disabled = config === null || config.llm === null || !config.voice;
  let useMic = false;
  mic.disabled = false;
  mic.onclick = () => {
    useMic = !useMic;
    mic.textContent = useMic ? 'Microphone on' : 'Microphone';
  };
  let s: Session | null = null;
  start.onclick = async () => {
    start.disabled = true;
    mic.disabled = true;
    await harness.init();
    s = await session({
      mode: real.checked ? 'real' : 'fake',
      ...(useMic
        ? {
            vad: async (ctx: AudioContext) => {
              const stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true },
              });
              return micVad({ context: ctx, source: ctx.createMediaStreamSource(stream), detector: energyVad() });
            },
          }
        : {}),
    });
    const lines: string[] = [];
    s.engine.on('state', (e) => {
      state.textContent = e.state;
    });
    s.engine.on('transcript', (e) => {
      if (e.role === 'user') lines.push(`You: ${e.text}`);
      else if (e.final) lines.push(`Tutor: ${e.text}`);
      transcript.textContent = [...lines, ...(e.role === 'assistant' && !e.final ? [`Tutor: ${e.text}`] : [])].join(
        '\n',
      );
    });
    s.engine.on('metrics', (m) => {
      metricsLine.textContent = `turn ${m.turn}: first audio ${m.firstAudio === null ? '-' : `${Math.round(m.firstAudio * 1000)} ms`}, cue error p95 ${m.cues.p95Ms ?? '-'} ms, holds ${m.holds}${m.interrupted ? `, interrupted at word ${m.interruptedAt}` : ''}`;
    });
    s.engine.on('error', (e) => console.warn(e.error.code, e.error.message));
    input.disabled = false;
    send.disabled = false;
    stop.disabled = false;
    void s.engine.sendText('How do I find the area of a triangle?');
  };
  stop.onclick = () => s?.engine.interrupt();
  form.onsubmit = (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (text === '' || s === null) return;
    input.value = '';
    void s.engine.sendText(text);
  };
}

if (!new URLSearchParams(location.search).has('harness')) void main();
document.title = 'omni live ready';
