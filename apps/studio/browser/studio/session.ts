/**
 * The studio canvas's engine: one scene in a player, the clock the timeline reads, the inspector's state at the
 * playhead, and the export. Switching the scene or its theme builds the new player behind the one on screen and swaps
 * when its first frame is drawn, so the canvas never blinks, and the playhead and play state carry over a theme
 * change.
 *
 * Time never goes through the page's state. The timeline reads `player.time` from the player's own clock in an
 * animation frame and writes the playhead straight to the DOM (`watch`); the store holds only what changes rarely
 * (scene, size, playing, markers).
 */
import { createInspector, type Inspector, type SceneState } from '@omni/agent/inspect';
import { createPlayer, type Player } from '@omni/player';
import { createBrowserRenderer, type ExportResult, exportVideo } from '@omni/render/browser';
import { createStore } from '../store.ts';
import { type SceneEntry, sceneById } from './catalog.ts';
import { ensureEngine, hasWebGL2, WASM } from './engine.ts';
import { type LoadedScene, loadScene, SceneProblem } from './load.ts';
import type { Marker } from './markers.ts';

export type Size = { width: number; height: number; fps: number; duration: number; frames: number };

export type StudioState = {
  /** `loading`: nothing on the canvas yet. `ready`: a scene plays (`busy` while another is being prepared). */
  phase: 'loading' | 'ready' | 'failed';
  busy: boolean;
  step: string;
  problem: { title: string; body: string } | null;
  scene: string;
  theme: string | null;
  size: Size | null;
  markers: readonly Marker[];
  playing: boolean;
  loop: boolean;
  /** The node the inspector shows in detail. */
  selected: string | null;
};

export type InspectState = { state: SceneState | null; error: string | null };

export type Tick = (t: number, frame: number) => void;

/** The longest edge of the canvas in pixels: the page shows it smaller, and this keeps drawing cheap. */
const CANVAS_EDGE = 1280;
/** While the scene plays, the inspector's values refresh this often (ms). */
const INSPECT_EVERY = 250;

const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class StudioSession {
  readonly store = createStore<StudioState>({
    phase: 'loading',
    busy: false,
    step: 'Loading the canvas and fonts…',
    problem: null,
    scene: 'gallery',
    theme: null,
    size: null,
    markers: [],
    playing: false,
    loop: true,
    selected: null,
  });
  readonly inspect = createStore<InspectState>({ state: null, error: null });

  #host: HTMLElement | null = null;
  #generation = 0;
  #loaded: LoadedScene | null = null;
  #player: Player | null = null;
  #dispose: (() => void) | null = null;
  #canvas: HTMLCanvasElement | null = null;
  #inspector: Inspector | null = null;
  #inspectTimer: ReturnType<typeof setTimeout> | undefined;
  #lastInspect = 0;
  #raf = 0;
  #off: (() => void)[] = [];
  readonly #watchers = new Set<Tick>();
  #disposed = false;

  /** The element the canvases are put in. */
  mount(host: HTMLElement): void {
    this.#host = host;
  }

  get loaded(): LoadedScene | null {
    return this.#loaded;
  }

  get player(): Player | null {
    return this.#player;
  }

  /** The scene and theme on screen (or being opened), as the store says. */
  get title(): string {
    return this.#loaded?.entry.title ?? sceneById(this.store.get().scene).title;
  }

  // ---------------------------------------------------------------- opening

  /**
   * Open a scene in a theme (null: the scene's own). The first open waits for CanvasKit and the fonts; later ones
   * keep the current canvas until the new one has drawn. `keep` carries the playhead and play state across (a theme
   * change); a new scene starts from its beginning.
   */
  async open(sceneId: string, theme: string | null, keep = false): Promise<void> {
    const entry: SceneEntry = sceneById(sceneId);
    const generation = ++this.#generation;
    const first = this.#player === null;
    this.store.set({
      scene: entry.id,
      theme,
      busy: !first,
      problem: null,
      ...(first ? { phase: 'loading', step: 'Loading the canvas and fonts (about 10 MB, once)…' } : {}),
    });
    try {
      await ensureEngine();
      if (generation !== this.#generation) return;
      this.store.set({ step: `Opening ${entry.title}…` });
      const loaded = await loadScene(entry, theme);
      if (generation !== this.#generation) return;
      await this.#start(loaded, generation, keep);
    } catch (error) {
      if (generation !== this.#generation) return;
      const problem =
        error instanceof SceneProblem
          ? { title: error.title, body: error.message }
          : { title: 'The canvas did not start', body: error instanceof Error ? error.message : String(error) };
      // A scene that fails to open leaves the one on screen playing.
      this.store.set({ busy: false, problem, ...(this.#player === null ? { phase: 'failed' as const } : {}) });
    }
  }

  async #start(loaded: LoadedScene, generation: number, keep: boolean): Promise<void> {
    const host = this.#host;
    if (host === null) throw new Error('The stage is not on the page.');
    const { ir } = loaded;
    const previous = this.#player;
    const at = keep && previous !== null ? previous.time : 0;
    const wasPlaying = keep && previous !== null ? previous.playing : !reducedMotion();
    const loop = this.store.get().loop;

    const k = Math.min(1, CANVAS_EDGE / Math.max(ir.width, ir.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(ir.width * k);
    canvas.height = Math.round(ir.height * k);
    canvas.className = 'stage-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${loaded.entry.title}${loaded.theme === null ? '' : `, ${loaded.theme} theme`}`);
    canvas.dataset.pending = 'true';
    host.appendChild(canvas);

    let made: Awaited<ReturnType<typeof createPlayer>>;
    try {
      made = await createPlayer(ir, canvas, {
        loop,
        renderer: {
          backend: hasWebGL2() ? 'webgl' : 'raster',
          canvasKit: { wasmUrl: WASM },
          assets: { baseUrl: loaded.baseUrl },
        },
      });
    } catch (error) {
      canvas.remove();
      throw error;
    }
    if (generation !== this.#generation) {
      made.dispose();
      canvas.remove();
      return;
    }
    const { player, dispose } = made;
    // The first drawn frame is the moment to swap: the old canvas stays until then.
    const offDraw = player.on('draw', () => {
      offDraw();
      if (generation !== this.#generation) return;
      this.#swap(loaded, player, dispose, canvas);
    });
    if (at > 0) player.seek(Math.min(at, player.duration));
    // Someone who asked for less motion gets a still frame once the scene has settled, not a scene that starts moving.
    else if (!keep && reducedMotion()) player.seek(player.duration * 0.6);
    if (wasPlaying) player.play({ from: Math.min(at, player.duration) });
  }

  #swap(loaded: LoadedScene, player: Player, dispose: () => void, canvas: HTMLCanvasElement): void {
    const old = { player: this.#player, dispose: this.#dispose, canvas: this.#canvas, off: this.#off };
    for (const off of old.off) off();
    this.#loaded = loaded;
    this.#player = player;
    this.#dispose = dispose;
    this.#canvas = canvas;
    this.#inspector = null;
    delete canvas.dataset.pending;
    old.player?.pause();
    old.dispose?.();
    old.canvas?.remove();
    const { target } = player;
    const picked = this.store.get().selected;
    // The node the inspector shows stays selected when the new scene has it (a theme change), else nothing is.
    const keptSelection = picked !== null && loaded.ir.nodes[picked] !== undefined ? picked : null;
    this.#off = [
      player.on('play', () => this.#playState()),
      player.on('pause', () => this.#playState()),
      player.on('ended', () => this.#playState()),
      player.on('seek', () => {
        this.#emit();
        this.#inspectSoon();
      }),
      player.on('draw', () => this.#emit()),
    ];
    this.store.set({
      phase: 'ready',
      busy: false,
      problem: null,
      scene: loaded.entry.id,
      theme: loaded.theme,
      size: {
        width: loaded.ir.width,
        height: loaded.ir.height,
        fps: target.fps.num / target.fps.den,
        duration: target.duration,
        frames: target.frameCount,
      },
      markers: loaded.markers,
      playing: player.playing,
      selected: keptSelection,
    });
    this.#emit();
    this.#kick();
    this.#inspectSoon(0);
  }

  // ---------------------------------------------------------------- transport

  play(): void {
    this.#player?.play();
    this.#kick();
  }

  pause(): void {
    this.#player?.pause();
  }

  toggle(): void {
    if (this.#player?.playing === true) this.pause();
    else this.play();
  }

  /** Jump to a time in seconds. */
  seek(t: number): void {
    this.#player?.seek(t);
  }

  /** Move by whole frames, pausing first (a step is a deliberate look at one frame). */
  step(frames: number): void {
    const p = this.#player;
    if (p === null) return;
    const total = p.target.frameCount;
    const here = p.frameAt(p.time);
    p.pause();
    p.seekFrame(Math.min(total - 1, Math.max(0, here + frames)));
  }

  /** Move by seconds, keeping the play state. */
  skip(seconds: number): void {
    const p = this.#player;
    if (p !== null) p.seek(p.time + seconds);
  }

  scrub(t: number): void {
    this.#player?.scrub(t);
    this.#kick();
  }

  endScrub(): void {
    this.#player?.endScrub();
    this.#kick();
    this.#inspectSoon();
  }

  /** The previous (-1) or next (1) marker from the playhead, or null. */
  jumpMarker(direction: -1 | 1): void {
    const p = this.#player;
    if (p === null) return;
    const t = p.time;
    const markers = this.store.get().markers;
    const eps = 0.5 / (p.target.fps.num / p.target.fps.den);
    const to =
      direction === 1 ? markers.find((m) => m.time > t + eps) : [...markers].reverse().find((m) => m.time < t - eps);
    if (to !== undefined) this.seek(to.time);
  }

  setLoop(loop: boolean): void {
    this.store.set({ loop });
    this.#player?.setLoop(loop);
  }

  select(id: string | null): void {
    this.store.set({ selected: id });
  }

  // ---------------------------------------------------------------- the clock the timeline reads

  /** Call `tick` with the player's time on every animation frame while it plays, and after every change. */
  watch(tick: Tick): () => void {
    this.#watchers.add(tick);
    const p = this.#player;
    if (p !== null) tick(p.time, p.frame);
    return () => this.#watchers.delete(tick);
  }

  #emit(): void {
    const p = this.#player;
    if (p === null) return;
    const t = p.time;
    const frame = p.frameAt(t);
    for (const tick of this.#watchers) tick(t, frame);
  }

  #playState(): void {
    const p = this.#player;
    if (p === null) return;
    this.store.set({ playing: p.playing });
    this.#emit();
    if (p.playing) this.#kick();
    else this.#inspectSoon();
  }

  #kick(): void {
    if (this.#raf === 0 && !this.#disposed) this.#raf = requestAnimationFrame(this.#frame);
  }

  readonly #frame = (): void => {
    this.#raf = 0;
    const p = this.#player;
    if (p === null || this.#disposed) return;
    this.#emit();
    if (p.playing || p.scrubbing) {
      // Wall time is fine here: this paces the inspector's refresh and never reaches a frame's pixels.
      const now = performance.now();
      if (p.playing && now - this.#lastInspect >= INSPECT_EVERY) this.#readInspector();
      this.#kick();
    }
  };

  // ---------------------------------------------------------------- the inspector

  #inspectSoon(delay = 90): void {
    clearTimeout(this.#inspectTimer);
    this.#inspectTimer = setTimeout(() => this.#readInspector(), delay);
  }

  /** The resolved state of every node at the playhead, from the engine's own evaluation. */
  #readInspector(): void {
    const p = this.#player;
    const loaded = this.#loaded;
    if (p === null || loaded === null) return;
    this.#lastInspect = performance.now();
    try {
      this.#inspector ??= createInspector(loaded.ir);
      this.inspect.set({ state: this.#inspector.at(Math.min(p.time, p.duration)), error: null });
    } catch (error) {
      this.inspect.set({ state: null, error: error instanceof Error ? error.message : String(error) });
    }
  }

  // ---------------------------------------------------------------- export

  /**
   * Render the scene to an MP4 in this browser, with the T5 export path: the CPU raster backend (frames equal to
   * Node's) into WebCodecs through Mediabunny. `scale` shrinks the output (1 is the scene's size). The player is
   * paused while it runs, and put back after.
   */
  async exportMp4(options: {
    scale: number;
    onProgress(done: number, total: number): void;
    signal: AbortSignal;
  }): Promise<ExportResult & { title: string }> {
    const loaded = this.#loaded;
    if (loaded === null) throw new Error('There is no scene to export.');
    const resume = this.#player?.playing === true;
    this.#player?.pause();
    const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));
    const renderer = await createBrowserRenderer(loaded.ir, {
      backend: 'raster',
      width: even(loaded.ir.width * options.scale),
      height: even(loaded.ir.height * options.scale),
      canvasKit: { wasmUrl: WASM },
      assets: { baseUrl: loaded.baseUrl },
    });
    try {
      const result = await exportVideo(renderer, { onProgress: options.onProgress, signal: options.signal });
      return { ...result, title: `${loaded.entry.title}${loaded.theme === null ? '' : ` in ${loaded.theme}`}` };
    } finally {
      renderer.dispose();
      if (resume) this.play();
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.#generation++;
    clearTimeout(this.#inspectTimer);
    if (this.#raf !== 0) cancelAnimationFrame(this.#raf);
    for (const off of this.#off) off();
    this.#player?.dispose();
    this.#dispose?.();
    this.#canvas?.remove();
    this.#watchers.clear();
    this.#player = null;
  }
}
