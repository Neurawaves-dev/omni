/**
 * The text engine of one CanvasKit instance: a TypefaceFontProvider filled
 * with the families paragraphs ask for, a FontCollection on top of it, and an
 * LRU cache of shaped paragraphs keyed by the canonical JSON of their spec
 * (text, styles, alignment, width). Everything it creates is deleted when it
 * is evicted or the engine is disposed, so WASM memory does not leak.
 *
 * Font fallback is the explicit chain in each style. The FontCollection's own
 * fallback stays off: it would pick from whatever fonts happen to be loaded,
 * and frames would then depend on render history.
 */
import { canonicalJson } from '@omni/core';
import { loadCanvasKit, loadedCanvasKit } from '@omni/render';
import type { CanvasKit, ContourMeasure, FontCollection, Typeface, TypefaceFontProvider } from 'canvaskit-wasm';
import { textError } from './errors.ts';
import { type FontFamily, fontLibrary } from './fonts/library.ts';
import { deleteShaped, makeParagraph, type ParagraphSpec, type ShapedParagraph, shapeParagraph } from './paragraph.ts';

export type TextEngineOptions = {
  /** Shaped paragraphs kept per engine. Default 256. */
  cacheSize?: number;
};

export type TextEngineStats = {
  /** Paragraphs in the cache now. */
  cached: number;
  hits: number;
  misses: number;
  evicted: number;
  /** Paragraphs built only to measure (auto-fit probes). */
  probes: number;
  /** Families registered with CanvasKit so far, in load order. */
  families: string[];
};

/** A parsed path for text on a path: its contours and their lengths. */
export type PathMeasure = { contours: { measure: ContourMeasure; length: number }[]; length: number };

/** Measurements of a paragraph built and thrown away (auto-fit probes). */
export type ParagraphMetrics = {
  height: number;
  longestLine: number;
  minIntrinsicWidth: number;
  maxIntrinsicWidth: number;
  exceeded: boolean;
  lines: number;
};

const PATH_CACHE = 64;

export class TextEngine {
  readonly ck: CanvasKit;
  readonly #provider: TypefaceFontProvider;
  readonly #collection: FontCollection;
  readonly #families = new Set<string>();
  readonly #cache = new Map<string, ShapedParagraph>();
  readonly #capacity: number;
  readonly #coverage = new Map<string, Typeface | null>();
  readonly #paths = new Map<string, PathMeasure | null>();
  readonly #fits = new Map<string, number>();
  readonly #stats = { hits: 0, misses: 0, evicted: 0, probes: 0 };
  #disposed = false;

  constructor(ck: CanvasKit, options: TextEngineOptions = {}) {
    this.ck = ck;
    this.#capacity = Math.max(1, options.cacheSize ?? 256);
    this.#provider = ck.TypefaceFontProvider.Make();
    this.#collection = ck.FontCollection.Make();
    this.#collection.setDefaultFontManager(this.#provider);
  }

  get stats(): TextEngineStats {
    return { cached: this.#cache.size, ...this.#stats, families: [...this.#families] };
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /** Register every face of these families with CanvasKit (each family once). */
  ensure(families: Iterable<string>): void {
    this.#alive();
    for (const name of families) {
      if (this.#families.has(name)) continue;
      const family = fontLibrary.require(name);
      this.#register(family);
    }
  }

  #register(family: FontFamily): void {
    for (const face of family.faces) {
      // registerFont copies the bytes into WASM memory, keeps its own typeface,
      // and returns null when CanvasKit cannot decode them.
      const register = this.#provider.registerFont.bind(this.#provider) as (
        bytes: ArrayBuffer,
        name: string,
      ) => unknown;
      if (register(copy(fontLibrary.bytes(face)), family.name) === null) {
        throw textError('OMNI_TEXT_FONT_LOAD', `CanvasKit could not decode ${face.file ?? face.id}.`);
      }
    }
    this.#families.add(family.name);
  }

  /** The shaped paragraph for a spec, from the cache or built now. */
  layout(spec: ParagraphSpec): ShapedParagraph {
    this.#alive();
    const key = canonicalJson(spec);
    const hit = this.#cache.get(key);
    if (hit !== undefined) {
      this.#stats.hits++;
      this.#cache.delete(key);
      this.#cache.set(key, hit);
      return hit;
    }
    this.#stats.misses++;
    this.ensure(families(spec));
    const shaped = shapeParagraph(this.ck, this.#collection, spec, key);
    this.#cache.set(key, shaped);
    while (this.#cache.size > this.#capacity) {
      const [oldKey, old] = this.#cache.entries().next().value as [string, ShapedParagraph];
      this.#cache.delete(oldKey);
      deleteShaped(old);
      this.#stats.evicted++;
    }
    return shaped;
  }

  /** Measure a spec without caching it (the paragraph is deleted right away). */
  measure(spec: ParagraphSpec): ParagraphMetrics {
    this.#alive();
    this.ensure(families(spec));
    this.#stats.probes++;
    const paragraph = makeParagraph(this.ck, this.#collection, spec);
    try {
      return {
        height: paragraph.getHeight(),
        longestLine: paragraph.getLongestLine(),
        minIntrinsicWidth: paragraph.getMinIntrinsicWidth(),
        maxIntrinsicWidth: paragraph.getMaxIntrinsicWidth(),
        exceeded: paragraph.didExceedMaxLines(),
        lines: paragraph.getNumberOfLines(),
      };
    } finally {
      paragraph.delete();
    }
  }

  /** Memoized auto-fit results by key (see fit.ts). */
  fitMemo(key: string, compute: () => number): number {
    let value = this.#fits.get(key);
    if (value === undefined) {
      value = compute();
      if (this.#fits.size >= 1024) this.#fits.delete(this.#fits.keys().next().value as string);
      this.#fits.set(key, value);
    }
    return value;
  }

  /** A typeface of the family's upright face, for glyph coverage checks, or null when it cannot be decoded. */
  coverage(name: string): Typeface | null {
    this.#alive();
    const family = fontLibrary.require(name);
    if (this.#coverage.has(family.name)) return this.#coverage.get(family.name) ?? null;
    const face = family.faces.find((f) => !f.italic) ?? family.faces[0];
    const typeface = face === undefined ? null : this.ck.Typeface.MakeTypefaceFromData(copy(fontLibrary.bytes(face)));
    this.#coverage.set(family.name, typeface);
    return typeface;
  }

  /** The contours of an SVG path, or null when the data does not parse or has no length. */
  path(d: string): PathMeasure | null {
    this.#alive();
    if (this.#paths.has(d)) {
      const found = this.#paths.get(d) ?? null;
      this.#paths.delete(d);
      this.#paths.set(d, found);
      return found;
    }
    const path = this.ck.Path.MakeFromSVGString(d);
    let measure: PathMeasure | null = null;
    if (path !== null) {
      const iter = new this.ck.ContourMeasureIter(path, false, 1);
      const contours: PathMeasure['contours'] = [];
      let total = 0;
      for (let c = iter.next(); c !== null; c = iter.next()) {
        const length = c.length();
        if (length > 0) {
          contours.push({ measure: c, length });
          total += length;
        } else {
          c.delete();
        }
      }
      iter.delete();
      path.delete();
      measure = contours.length === 0 ? null : { contours, length: total };
    }
    this.#paths.set(d, measure);
    while (this.#paths.size > PATH_CACHE) {
      const [oldKey, old] = this.#paths.entries().next().value as [string, PathMeasure | null];
      this.#paths.delete(oldKey);
      for (const c of old?.contours ?? []) c.measure.delete();
    }
    return measure;
  }

  /** Free every CanvasKit object the engine made. It cannot be used afterwards. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const shaped of this.#cache.values()) deleteShaped(shaped);
    this.#cache.clear();
    for (const typeface of this.#coverage.values()) typeface?.delete();
    this.#coverage.clear();
    for (const measure of this.#paths.values()) for (const c of measure?.contours ?? []) c.measure.delete();
    this.#paths.clear();
    this.#collection.delete();
    this.#provider.delete();
    if (engines.get(this.ck) === this) engines.delete(this.ck);
    if (current === this) current = undefined;
  }

  #alive(): void {
    if (this.#disposed) throw textError('OMNI_TEXT_NOT_READY', 'This text engine was disposed.');
  }
}

/** A copy of the bytes in a fresh ArrayBuffer (CanvasKit copies them into WASM memory). */
function copy(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

/** Every family a spec's spans name. */
export function families(spec: ParagraphSpec): Set<string> {
  const out = new Set<string>();
  for (const span of spec.spans) for (const name of span.style.families) out.add(name);
  return out;
}

const engines = new WeakMap<CanvasKit, TextEngine>();
let current: TextEngine | undefined;

/** The text engine of a CanvasKit instance (made on first use). */
export function engineFor(ck: CanvasKit, options?: TextEngineOptions): TextEngine {
  let engine = engines.get(ck);
  if (engine === undefined || engine.disposed) {
    engine = new TextEngine(ck, options);
    engines.set(ck, engine);
  }
  return engine;
}

export type TextReadyOptions = TextEngineOptions & {
  /** The CanvasKit instance to shape with. Default: this thread's instance from @omni/render. */
  canvasKit?: CanvasKit;
};

/**
 * Load CanvasKit (once per thread) and make the engine evaluation shapes
 * with. Renderers load CanvasKit before evaluating, so `omni render` and
 * createFrameRenderer need no call; plain evaluate() does.
 */
export async function textReady(options: TextReadyOptions = {}): Promise<TextEngine> {
  const ck = options.canvasKit ?? (await loadCanvasKit());
  current = engineFor(ck, options);
  return current;
}

/** The engine evaluation shapes with, or OMNI_TEXT_NOT_READY. */
export function currentEngine(path?: string): TextEngine {
  if (current !== undefined && !current.disposed) return current;
  const ck = loadedCanvasKit();
  if (ck !== undefined) {
    current = engineFor(ck);
    return current;
  }
  throw textError('OMNI_TEXT_NOT_READY', 'Text is evaluated before CanvasKit is loaded in this thread.', {
    ...(path === undefined ? {} : { path }),
  });
}
