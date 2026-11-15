/**
 * Font files over HTTP, for browsers. The engine reads font bytes
 * synchronously while shaping, so families are fetched ahead of time with
 * `load(families)`; each file is checked against its manifest SHA-256 with
 * SubtleCrypto, as Node checks it. Reading a face that was not fetched
 * throws OMNI_TEXT_FONT_NOT_FETCHED. Browser-safe.
 */
import { textError } from '../errors.ts';
import type { FontFace, FontLibrary, FontSource } from './library.ts';

export type FontFetch = (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

export type FetchFontSourceOptions = {
  /** URL of a copy of packages/text/fonts/ (the directory holding manifest.json); face paths resolve against it. */
  baseUrl: string | URL;
  /** Default: globalThis.fetch. */
  fetch?: FontFetch;
  /** Check each file's SHA-256 against the manifest. Default true (needs SubtleCrypto: https or localhost). */
  verify?: boolean;
};

export type FontLoadReport = { families: string[]; files: number; bytes: number };

type Subtle = { digest(algorithm: string, data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> };

function hex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] as number).toString(16).padStart(2, '0');
  return out;
}

export class FetchFontSource implements FontSource {
  readonly baseUrl: string;
  readonly #fetch: FontFetch;
  readonly #verify: boolean;
  readonly #bytes = new Map<string, Uint8Array>();
  readonly #pending = new Map<string, Promise<number>>();

  constructor(options: FetchFontSourceOptions) {
    const base = String(options.baseUrl);
    const page = (globalThis as { location?: { href: string } }).location?.href;
    try {
      this.baseUrl = new URL(base.endsWith('/') ? base : `${base}/`, page).href;
    } catch (cause) {
      throw textError('OMNI_TEXT_FONT_LOAD', `The fonts base URL "${base}" does not resolve to a URL.`, {
        hint: 'Pass an absolute baseUrl, or a path relative to the page.',
        cause,
      });
    }
    this.#fetch = options.fetch ?? ((url) => globalThis.fetch(url));
    this.#verify = options.verify ?? true;
  }

  read(face: FontFace): Uint8Array {
    const bytes = face.file === null ? undefined : this.#bytes.get(face.file);
    if (bytes === undefined) {
      throw textError('OMNI_TEXT_FONT_NOT_FETCHED', `The files of "${face.family}" were not fetched (${face.file}).`, {
        details: { family: face.family, file: face.file },
      });
    }
    return bytes;
  }

  /** True when the face's file has been fetched and checked. */
  has(face: FontFace): boolean {
    return face.file !== null && this.#bytes.has(face.file);
  }

  /** Fetch (once) and check every file of these families from the library. */
  async load(library: FontLibrary, families: Iterable<string>): Promise<FontLoadReport> {
    const names: string[] = [];
    const jobs: Promise<number>[] = [];
    for (const name of families) {
      const family = library.require(name);
      names.push(family.name);
      for (const face of family.faces) {
        if (face.file === null) continue;
        jobs.push(this.#fetchFace(face));
      }
    }
    const sizes = await Promise.all(jobs);
    return { families: names, files: sizes.length, bytes: sizes.reduce((a, b) => a + b, 0) };
  }

  #fetchFace(face: FontFace): Promise<number> {
    const file = face.file as string;
    const done = this.#bytes.get(file);
    if (done !== undefined) return Promise.resolve(done.byteLength);
    let job = this.#pending.get(file);
    if (job === undefined) {
      job = this.#download(face, file).finally(() => this.#pending.delete(file));
      this.#pending.set(file, job);
    }
    return job;
  }

  async #download(face: FontFace, file: string): Promise<number> {
    // Paths have no brackets or spaces, but encode each segment anyway.
    const url = new URL(file.split('/').map(encodeURIComponent).join('/'), this.baseUrl).href;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      const response = await this.#fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (cause) {
      throw textError('OMNI_TEXT_FONT_LOAD', `Could not fetch ${url}: ${(cause as Error).message}`, { cause });
    }
    if (this.#verify && face.sha256 !== null) {
      const subtle = (globalThis as { crypto?: { subtle?: Subtle } }).crypto?.subtle;
      if (subtle === undefined) {
        throw textError('OMNI_TEXT_FONT_LOAD', 'SubtleCrypto is not available to check font hashes.', {
          hint: 'Serve the page over https or from localhost, or pass verify: false.',
        });
      }
      const hash = hex(await subtle.digest('SHA-256', bytes));
      if (hash !== face.sha256) {
        throw textError('OMNI_TEXT_FONT_LOAD', `${file} has SHA-256 ${hash}; the manifest pins ${face.sha256}.`, {
          details: { file, expected: face.sha256, actual: hash },
        });
      }
    }
    this.#bytes.set(file, bytes);
    return bytes.byteLength;
  }
}
