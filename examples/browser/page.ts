/**
 * The browser parity harness page (bundled by examples/browser/parity.ts).
 * It renders the reference scenes with @omni/render's browser backends,
 * exports MP4 through WebCodecs, runs @omni/audio's AudioWorklet processor in
 * an OfflineAudioContext, and plays a scene with @omni/player. The Node side
 * drives it over the DevTools protocol through `window.omniHarness`.
 *
 * Served from 127.0.0.1 only: /canvaskit/ (canvaskit-wasm/bin/full), /fonts/
 * (packages/text/fonts), /spine/ (examples/spine) and /data/ (the sound
 * scene's IR, written by the runner).
 */
import {
  type AudioData,
  decodeWav,
  mixComposition,
  mixHash,
  PROCESSOR_NAME,
  resample,
  SAMPLE_RATE,
  workletOptions,
} from '@omni/audio';
import { type Composition, parse } from '@omni/core';
import { audioContextClock, manualClock, Player, performanceClock, rendererTarget } from '@omni/player';
import {
  type BrowserBackendKind,
  BrowserRasterBackend,
  type BrowserRenderer,
  canvasKitInfo,
  createBrowserRenderer,
  exportVideo,
  frameDigest,
  glRenderer,
  hasWebGL2,
  loadCanvasKit,
  type RasterSurface,
  sha256Hex,
  type WebGLSurface,
} from '@omni/render/browser';
import { loadFonts, textReady } from '@omni/text/browser';
import math from '../spine/math.ts';
import shapes from '../spine/shapes.ts';
import type from '../spine/type.ts';
import { makeVectorScene } from '../spine/vector-scene.ts';

type SceneName = 'shapes' | 'type' | 'sound' | 'vector' | 'math';
/** "canvaskit-sw" is measured only: CanvasKit's own MakeSWCanvasSurface (unpremultiplied memory). */
type HarnessBackend = BrowserBackendKind | 'canvaskit-sw';

/**
 * CanvasKit's stock MakeSWCanvasSurface as a backend, to measure it against
 * the shipped raster backend (premultiplied memory, as in Node).
 */
class StockSoftwareBackend extends BrowserRasterBackend {
  override readonly name: string = 'canvaskit-sw';

  override createSurface(width: number, height: number): RasterSurface {
    const surface = this.ck.MakeSWCanvasSurface(new OffscreenCanvas(width, height));
    if (surface === null) throw new Error('MakeSWCanvasSurface failed');
    return { width, height, surface, pixels: null as never, opaque: false, disposed: false };
  }

  override readPixels(target: RasterSurface, out?: Uint8Array): Uint8Array {
    const { ck } = this;
    const info = {
      width: target.width,
      height: target.height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    };
    const px = target.surface.getCanvas().readPixels(0, 0, info) as Uint8Array;
    const dst = out ?? new Uint8Array(px.length);
    dst.set(px);
    return dst;
  }

  override disposeSurface(target: RasterSurface): void {
    if (target.disposed) return;
    target.disposed = true;
    (target.surface as unknown as { dispose(): void }).dispose();
  }
}

const scenes: Record<string, () => Promise<Composition>> = {
  shapes: async () => shapes,
  type: async () => type,
  sound: async () => parse(await (await fetch('/data/sound.json')).text()),
  // Built here, not parsed: its draw node's paint function cannot travel in the IR.
  vector: async () => {
    const text = async (name: string) => (await fetch(`/spine/assets/${name}`)).text();
    return makeVectorScene({
      svg: await text('vector-logo.svg'),
      lottie: await text('vector-clip.json'),
      cube: await text('vector-grade.cube'),
    });
  },
  math: async () => math,
};

let renderer: BrowserRenderer | null = null;
let lastFrame: Uint8Array | null = null;
let lastExport: Uint8Array | null = null;
let lastAudio: Uint8Array | null = null;

async function scene(name: SceneName): Promise<Composition> {
  const make = scenes[name];
  if (make === undefined) throw new Error(`unknown scene ${name}`);
  return make();
}

async function open(name: SceneName, backend: HarnessBackend, canvas?: HTMLCanvasElement) {
  renderer?.dispose();
  renderer = null;
  renderer = await createBrowserRenderer(await scene(name), {
    backend: backend === 'canvaskit-sw' ? new StockSoftwareBackend(await loadCanvasKit()) : backend,
    assets: { baseUrl: new URL('/spine/', location.href) },
    ...(canvas === undefined ? {} : { canvas }),
  });
  return renderer;
}

const harness = {
  /** Load CanvasKit and every curated font; report what the browser offers. */
  async init() {
    await loadCanvasKit({ wasmUrl: '/canvaskit/canvaskit.wasm' });
    const fonts = await loadFonts({ baseUrl: '/fonts/' });
    await textReady();
    const gl = (() => {
      if (!hasWebGL2()) return null;
      const c = new OffscreenCanvas(1, 1);
      const ctx = c.getContext('webgl2');
      const name = glRenderer(ctx);
      (ctx?.getExtension('WEBGL_lose_context') as { loseContext(): void } | null)?.loseContext();
      return name;
    })();
    return {
      userAgent: navigator.userAgent,
      canvasKit: canvasKitInfo(),
      fonts,
      webgl2: gl,
      webcodecs: typeof VideoEncoder === 'function',
      audioWorklet: typeof AudioWorkletNode === 'function',
      crossOriginIsolated,
    };
  },

  async open(name: SceneName, backend: HarnessBackend) {
    const r = await open(name, backend);
    const surface = r.surface as Partial<WebGLSurface>;
    return {
      width: r.width,
      height: r.height,
      frameCount: r.frameCount,
      backend: r.backend.name,
      gpu: surface.gl === undefined ? null : glRenderer(surface.gl ?? null),
    };
  },

  /** Render one frame; keep its pixels for pixels(); return its SHA-256 and draw time. */
  async frame(index: number) {
    if (renderer === null) throw new Error('open a scene first');
    const t0 = performance.now();
    renderer.drawFrame(index);
    const t1 = performance.now();
    const rgba = renderer.readPixels();
    const t2 = performance.now();
    lastFrame = rgba.slice();
    return { hash: await frameDigest(lastFrame), drawMs: t1 - t0, readMs: t2 - t1 };
  },

  pixels(): Uint8Array {
    if (lastFrame === null) throw new Error('no frame');
    return lastFrame;
  },

  close() {
    renderer?.dispose();
    if (renderer?.backend instanceof StockSoftwareBackend) renderer.backend.dispose();
    renderer = null;
    lastFrame = null;
  },

  /** Export a scene to MP4 (with its audio mix for the sound scene); keep the bytes for exported(). */
  async exportScene(name: SceneName, backend: BrowserBackendKind, withAudio: boolean) {
    const r = await open(name, backend);
    let audio: AudioData | undefined;
    if (withAudio) audio = (await mixInPage(await scene(name))).audio;
    const result = await exportVideo(r, audio === undefined ? {} : { audio });
    lastExport = result.bytes;
    r.dispose();
    renderer = null;
    const { bytes, ...rest } = result;
    return { ...rest, size: bytes.byteLength, sha256: await sha256Hex(bytes) };
  },

  exported(): Uint8Array {
    if (lastExport === null) throw new Error('no export');
    return lastExport;
  },

  /**
   * Run @omni/audio's processor in an OfflineAudioContext at 48 kHz on the
   * sound scene's graph; keep the rendered buffer (planar float32, left then
   * right) for audio(). The master gain comes from an offline mix run here.
   */
  async worklet() {
    const ir = await scene('sound');
    const { assets, report, mixMs } = await mixInPage(ir);
    const frames = report.frames;
    const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: frames, sampleRate: SAMPLE_RATE });
    await ctx.audioWorklet.addModule('/worklet.js');
    const node = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: workletOptions(ir, assets, report),
    });
    const messages: unknown[] = [];
    node.port.onmessage = (event) => messages.push(event.data);
    let processorError: string | null = null;
    node.onprocessorerror = (event) => {
      processorError = (event as ErrorEvent).message || String(event.type);
    };
    node.connect(ctx.destination);
    const t0 = performance.now();
    const rendered = await ctx.startRendering();
    const renderMs = performance.now() - t0;
    const left = rendered.getChannelData(0);
    const right = rendered.getChannelData(1);
    const out = new Uint8Array(frames * 8);
    out.set(new Uint8Array(left.buffer, left.byteOffset, frames * 4), 0);
    out.set(new Uint8Array(right.buffer, right.byteOffset, frames * 4), frames * 4);
    lastAudio = out;
    const live: AudioData = { sampleRate: SAMPLE_RATE, channels: [left.slice(), right.slice()] };
    return {
      frames,
      sampleRate: rendered.sampleRate,
      channels: rendered.numberOfChannels,
      masterGainDb: report.masterGainDb,
      pageMixHash: mixHash(report.audio),
      workletHash: mixHash(live),
      pageMixMs: mixMs,
      renderMs,
      realtime: frames / SAMPLE_RATE / (renderMs / 1000),
      messages,
      processorError,
    };
  },

  audio(): Uint8Array {
    if (lastAudio === null) throw new Error('no audio');
    return lastAudio;
  },

  /**
   * Play the type scene into a visible canvas for `seconds` with @omni/player
   * on the page clock, then on an AudioContext clock; report what was drawn.
   */
  async player(seconds: number) {
    const canvas = document.getElementById('view') as HTMLCanvasElement;
    const r = await open('type', 'webgl', canvas);
    const target = rendererTarget(r);
    const report = async (clockName: string, make: () => { player: Player; stop?: () => Promise<void> }) => {
      const { player, stop } = make();
      const draws: { t: number; frame: number; at: number }[] = [];
      player.on('draw', (e) => draws.push({ ...e, at: performance.now() / 1000 }));
      player.play({ from: 1 });
      const startAt = performance.now() / 1000;
      const clockStart = player.clock.now();
      await new Promise((done) => setTimeout(done, seconds * 1000));
      const t = player.time;
      const clockSeconds = player.clock.now() - clockStart;
      player.pause();
      const elapsed = performance.now() / 1000 - startAt;
      player.dispose();
      await stop?.();
      const gaps = draws.slice(1).map((d, i) => d.frame - (draws[i] as { frame: number }).frame);
      return {
        clock: clockName,
        draws: draws.length,
        firstFrame: draws[0]?.frame ?? null,
        lastFrame: draws.at(-1)?.frame ?? null,
        playedSeconds: t - 1,
        clockSeconds,
        wallSeconds: elapsed,
        skippedFrames: gaps.filter((g) => g > 1).reduce((a, g) => a + g - 1, 0),
        backwards: gaps.filter((g) => g < 0).length,
      };
    };
    const page = await report('performance', () => ({ player: new Player(target, { clock: performanceClock() }) }));
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    const osc = new OscillatorNode(ctx, { frequency: 440 });
    const quiet = new GainNode(ctx, { gain: 0 });
    osc.connect(quiet).connect(ctx.destination);
    osc.start();
    await ctx.resume();
    // How this browser's audio output reports time: [now, currentTime, output contextTime, output performanceTime].
    const sampleStamps = async (n: number, every: number) => {
      const stamps: number[][] = [];
      for (let i = 0; i < n; i++) {
        const s = ctx.getOutputTimestamp();
        stamps.push([
          performance.now() / 1000,
          ctx.currentTime,
          s.contextTime ?? Number.NaN,
          (s.performanceTime ?? 0) / 1000,
        ]);
        await new Promise((done) => setTimeout(done, every));
      }
      return stamps;
    };
    const startup = await sampleStamps(8, 40);
    const audio = await report('audio-context', () => ({
      player: new Player(target, { clock: audioContextClock(ctx) }),
    }));
    const audioCurrent = await report('audio-context currentTime', () => ({
      player: new Player(target, { clock: audioContextClock(ctx, { mode: 'context' }) }),
    }));
    const steady = await sampleStamps(4, 100);
    const latency = { baseLatency: ctx.baseLatency, outputLatency: ctx.outputLatency, startup, steady };
    await ctx.close();
    // A manual clock that never moves: playing draws one frame and time stays put.
    const still = await report('manual', () => ({ player: new Player(target, { clock: manualClock(5) }) }));
    r.dispose();
    renderer = null;
    return { page, audio, audioCurrent, still, latency };
  },
};

/** Fetch the scene's audio assets (checking sha256), resample to 48 kHz and mix the graph here. */
async function mixInPage(ir: Composition) {
  const assets: Record<string, AudioData> = {};
  for (const [id, asset] of Object.entries(ir.assets)) {
    if (asset.kind !== 'audio') continue;
    const bytes = new Uint8Array(
      await (await fetch(new URL(asset.src, new URL('/spine/', location.href)))).arrayBuffer(),
    );
    if (asset.sha256 !== undefined && (await sha256Hex(bytes)) !== asset.sha256) throw new Error(`${id}: sha256`);
    const decoded = decodeWav(bytes, asset.src);
    assets[id] = resample({ sampleRate: decoded.sampleRate, channels: decoded.channels }, SAMPLE_RATE);
  }
  const t0 = performance.now();
  const report = mixComposition(ir, { assets });
  return { assets, report, mixMs: performance.now() - t0, audio: report.audio };
}

(globalThis as { omniHarness?: typeof harness }).omniHarness = harness;
document.title = 'omni harness ready';
