/**
 * An in-memory LRU of layer images, bounded by bytes. Entries are keyed by a
 * content hash of the draw ops they hold. Nothing here is ever written to
 * disk; `persistable` records whether a future on-disk cache may keep an
 * entry: never for subtrees with TS expressions, whose source text cannot be
 * hashed reliably across runs.
 */

/** Anything with CanvasKit's manual delete(). */
export type Deletable = { delete(): void };

type Entry<T> = { value: T; bytes: number; persistable: boolean };

export type LayerCacheStats = {
  hits: number;
  misses: number;
  /** Entries dropped to stay under maxBytes. */
  evictions: number;
  /** Values larger than maxBytes, drawn once and never stored. */
  oversized: number;
  entries: number;
  bytes: number;
  maxBytes: number;
};

export class LayerCache<T extends Deletable = Deletable> {
  readonly maxBytes: number;
  readonly #entries = new Map<string, Entry<T>>();
  #bytes = 0;
  #hits = 0;
  #misses = 0;
  #evictions = 0;
  #oversized = 0;

  constructor(maxBytes: number) {
    if (!(Number.isFinite(maxBytes) && maxBytes >= 0)) throw new Error(`maxBytes must be >= 0, got ${maxBytes}.`);
    this.maxBytes = maxBytes;
  }

  /** The value for `key`, marked most recently used; undefined (and a miss) when absent. */
  get(key: string): T | undefined {
    const entry = this.#entries.get(key);
    if (entry === undefined) {
      this.#misses++;
      return undefined;
    }
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    this.#hits++;
    return entry.value;
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  /**
   * Store a value. Returns false, and keeps nothing, when it alone is larger
   * than maxBytes: the caller still owns it and must delete it. Otherwise the
   * cache owns it and deletes it on eviction.
   */
  set(key: string, value: T, bytes: number, persistable: boolean): boolean {
    if (bytes > this.maxBytes) {
      this.#oversized++;
      return false;
    }
    const old = this.#entries.get(key);
    if (old !== undefined) {
      this.#entries.delete(key);
      this.#bytes -= old.bytes;
      if (old.value !== value) old.value.delete();
    }
    this.#entries.set(key, { value, bytes, persistable });
    this.#bytes += bytes;
    while (this.#bytes > this.maxBytes) {
      const [oldestKey, oldest] = this.#entries.entries().next().value as [string, Entry<T>];
      this.#entries.delete(oldestKey);
      this.#bytes -= oldest.bytes;
      this.#evictions++;
      oldest.value.delete();
    }
    return true;
  }

  /** Keys a persistent cache would be allowed to store (none with TS expressions). */
  persistableKeys(): string[] {
    return [...this.#entries].filter(([, e]) => e.persistable).map(([k]) => k);
  }

  /** Keys in LRU order, least recently used first. */
  keys(): string[] {
    return [...this.#entries.keys()];
  }

  get stats(): LayerCacheStats {
    return {
      hits: this.#hits,
      misses: this.#misses,
      evictions: this.#evictions,
      oversized: this.#oversized,
      entries: this.#entries.size,
      bytes: this.#bytes,
      maxBytes: this.maxBytes,
    };
  }

  clear(): void {
    for (const entry of this.#entries.values()) entry.value.delete();
    this.#entries.clear();
    this.#bytes = 0;
  }
}
