/**
 * Builds what a lesson runs on, and starts the engine the person chose. This is
 * the heavy half of the live page (the engines, the player, CanvasKit's loader,
 * the text engine and the boards), so the page loads it only when "Start lesson"
 * is pressed. The engines are @omni/live's own; this file wires them to the
 * studio's metered model and voice routes, the canvas and the microphone.
 */
import {
  audioContextDecoder,
  createLiveView,
  type LiveEngine,
  type LiveScene,
  liveScene,
  omniEngine,
  speechClient,
} from '@omni/live';
import type { StepInfo } from '@omni/live/hosted';
import { openaiCompatible } from '@omni/llm';
import { createAudioOutput, performanceClock } from '@omni/player';
import { loadCanvasKit } from '@omni/render/browser';
import { FONT_MANIFEST, loadFonts, textReady } from '@omni/text/browser';
import { api, studioFetch } from '../api.ts';
import type { ThemeColors } from '../theme.ts';
import { boardFor } from './boards.ts';
import type { HostedLesson } from './hosted-session.ts';
import { createMic, type Mic, type MicStatus } from './mic.ts';
import { words } from './strings.ts';
import type { Lang, Topic } from './topics.ts';
import { trackWords, type VoiceWord } from './words.ts';

export type OpenOptions = {
  ctx: AudioContext;
  canvas: HTMLCanvasElement;
  topic: Topic;
  lang: Lang;
  engine: 'omni' | 'hosted';
  /** The model the studio serves for Omni's own engine (from /api/config); null when none is set. */
  model: string | null;
  /** Who writes a hosted lesson's replies (from /api/config): the platform's own model, or the studio's chat route. */
  hostedModel: 'platform' | 'custom';
  colors: ThemeColors;
  onProgress(text: string): void;
  onMic(status: MicStatus): void;
  onLevel(level: number): void;
  /** The hosted lesson's session channel went down (false) or came back (true). */
  onConnection(up: boolean): void;
  /** A hosted lesson on the platform's own model moved to another step of its plan. */
  onStep(step: StepInfo): void;
  /** The engine exists but has not started: attach listeners here so no event is missed. */
  onEngine(engine: LiveEngine): void;
};

export type Opened = {
  engine: LiveEngine;
  mic: Mic;
  sessionId: string;
  /** The voice's word times for a sentence that just began (Omni's engine only; null otherwise). */
  take(sentence: string): readonly VoiceWord[] | null;
  /** Set for a hosted lesson: its microphone is the room's. */
  hosted: HostedLesson | null;
  close(): Promise<void>;
};

/**
 * Fonts the canvas needs: Inter for Latin text, Naskh for Arabic titles, and the whole fallback chain, because the
 * text engine loads every face of a chain when it shapes (a label the model adds may use any script or symbol). About
 * 10 MB, once: the browser keeps them.
 */
const CANVAS_FONTS = ['Inter', 'Noto Naskh Arabic', ...FONT_MANIFEST.fallback];
const WASM = '/canvaskit/canvaskit.wasm';

/** WebGL2 draws the canvas; without it the CPU raster backend draws the same frames. */
const webgl2 = (): boolean => document.createElement('canvas').getContext('webgl2') !== null;

export async function openLesson(o: OpenOptions): Promise<Opened> {
  const mic = createMic(o.ctx, { onStatus: o.onMic, onLevel: o.onLevel });
  // The permission prompt appears while the canvas loads.
  void mic.request();

  const progress = words(o.lang).progress;
  o.onProgress(progress.canvas);
  await loadCanvasKit({ wasmUrl: WASM });
  await loadFonts({ baseUrl: '/fonts/', families: CANVAS_FONTS });
  await textReady();
  const scene: LiveScene = liveScene({
    base: boardFor(o.topic.id, o.colors, o.lang, o.topic.title[o.lang]),
    theme: { accent: o.colors.accent, text: o.colors.ink, muted: o.colors.muted, surface: o.colors.surface },
  });
  const view = (clock: { now(): number }) =>
    createLiveView(o.canvas, scene, {
      clock,
      background: o.colors.surface,
      canvasKit: { wasmUrl: WASM },
      backend: webgl2() ? 'webgl' : 'raster',
    });

  o.onProgress(progress.tutor);
  if (o.engine === 'hosted') {
    const clock = performanceClock();
    const live = await view(clock);
    try {
      // Chosen on purpose: this is the only place the hosted engine, and with it the LiveKit client, is downloaded.
      const { joinHosted } = await import('./hosted-session.ts');
      o.onProgress(progress.hosted);
      // The platform's own model gets the lesson plan and the words that show each part of the board; the studio's
      // model (custom mode) gets the cue card with the board's ids instead.
      const platform = o.hostedModel === 'platform';
      const { lessonPrompt, planOf } = platform
        ? await import('./lesson-prompt.ts')
        : { lessonPrompt: null, planOf: null };
      const hosted = await joinHosted({
        title: o.topic.title.en,
        language: o.lang,
        instructions: lessonPrompt === null ? o.topic.instructions : lessonPrompt(o.topic, o.lang),
        ...(planOf === null ? {} : { lesson: { plan: planOf(o.topic), onStep: o.onStep } }),
        scene,
        clock,
        onConnection: o.onConnection,
        onEngine: o.onEngine,
      });
      live.start(clock.now() - hosted.engine.time);
      return {
        engine: hosted.engine,
        mic,
        sessionId: hosted.id,
        take: () => null,
        hosted,
        async close() {
          mic.close();
          await hosted.close().catch(() => undefined);
          live.dispose();
        },
      };
    } catch (error) {
      mic.close();
      live.dispose();
      throw error;
    }
  }

  const output = createAudioOutput(o.ctx, { lead: 0.05 });
  const live = await view(output.clock);
  try {
    const created = await api<{ id: string }>('/api/live/sessions', {
      method: 'POST',
      body: JSON.stringify({ engine: 'omni', title: o.topic.title.en, language: o.lang }),
    });
    // Every call of this lesson names its session, so the server holds it to the lesson's own limit.
    const headers = { 'x-omni-live-session': created.id };
    const tracker = trackWords(speechClient({ endpoint: '/api/voice', fetch: studioFetch, headers }));
    const engine = omniEngine({
      model: {
        provider: openaiCompatible({
          baseUrl: '/api/llm',
          id: 'studio',
          prices: 'free',
          headers,
          fetch: (input, init) => studioFetch(input, init),
        }),
        model: o.model ?? '',
        effort: 'minimal',
      },
      speech: tracker.provider,
      audio: output,
      scene,
      loadAsset: live.loadAsset,
      decode: audioContextDecoder(o.ctx),
      instructions: o.topic.instructions,
      lang: o.lang,
      vad: mic.source,
    });
    o.onEngine(engine);
    await engine.start();
    live.start(output.clock.now() - engine.time);
    return {
      engine,
      mic,
      sessionId: created.id,
      take: (sentence) => tracker.take(sentence),
      hosted: null,
      async close() {
        mic.close();
        await engine.dispose().catch(() => undefined);
        live.dispose();
      },
    };
  } catch (error) {
    mic.close();
    live.dispose();
    throw error;
  }
}
