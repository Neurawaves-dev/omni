/**
 * The font library: every family the text engine may use, from the committed
 * manifest plus fonts registered at runtime. Family names match the names
 * inside the font files and are looked up case-insensitively. Font bytes are
 * read on demand through a FontSource (Node reads the committed files and
 * checks their SHA-256). Browser-safe: no Node modules.
 */
import { didYouMean } from '@omni/core';
import { textError } from '../errors.ts';
import { FONT_MANIFEST, type FontManifest, type FontRole } from './manifest.ts';
import { type FontAxis, readSfnt } from './sfnt.ts';

export type FontFace = {
  /** Unique id: the manifest file path, or `user:<family>:<style>`. */
  id: string;
  /** The family this face is registered under (what styles name). */
  family: string;
  /** The family name inside the file (what CanvasKit reports for shaped runs). */
  internal: string;
  italic: boolean;
  /** OS/2 weight class of the default instance. */
  weight: number;
  axes: readonly FontAxis[];
  /** Manifest faces: the path under `packages/text/fonts/` and its SHA-256. */
  file: string | null;
  sha256: string | null;
  /** Bytes of a font registered at runtime. Manifest faces are read through the font source. */
  data: Uint8Array | null;
};

export type FontFamily = {
  name: string;
  role: FontRole | 'user';
  /** ISO 15924 script codes the family is meant for. */
  scripts: readonly string[];
  faces: readonly FontFace[];
  builtin: boolean;
  /** Variation axes of the family's faces, by tag. */
  axes: ReadonlyMap<string, FontAxis>;
  hasItalic: boolean;
};

/** Reads the bytes of manifest faces synchronously. */
export type FontSource = { read(face: FontFace): Uint8Array };

export type RegisterFontInput = {
  data: Uint8Array | ArrayBuffer;
  /** Family name to register under. Default: the family name inside the file. */
  family?: string;
  scripts?: readonly string[];
};

function familyOf(
  name: string,
  role: FontRole | 'user',
  scripts: readonly string[],
  faces: FontFace[],
  builtin: boolean,
): FontFamily {
  const axes = new Map<string, FontAxis>();
  for (const face of faces) for (const axis of face.axes) if (!axes.has(axis.tag)) axes.set(axis.tag, axis);
  return { name, role, scripts, faces, builtin, axes, hasItalic: faces.some((f) => f.italic) };
}

export class FontLibrary {
  readonly #families = new Map<string, FontFamily>();
  #source: FontSource | null = null;
  /** The default fallback chain from the manifest. */
  readonly fallback: readonly string[];

  constructor(manifest: FontManifest) {
    for (const entry of manifest.families) {
      const faces = entry.faces.map(
        (face): FontFace => ({
          id: face.file,
          family: entry.family,
          internal: entry.family,
          italic: face.style === 'italic',
          weight: face.weight,
          axes: face.axes,
          file: face.file,
          sha256: face.sha256,
          data: null,
        }),
      );
      this.#families.set(entry.family.toLowerCase(), familyOf(entry.family, entry.role, entry.scripts, faces, true));
    }
    this.fallback = Object.freeze([...manifest.fallback]);
  }

  /** Set how manifest font files are read (the Node entry sets a reader for the committed files). */
  setSource(source: FontSource | null): void {
    this.#source = source;
  }

  get(name: string): FontFamily | undefined {
    return this.#families.get(name.toLowerCase());
  }

  /** The family, or OMNI_TEXT_UNKNOWN_FONT with the closest name. */
  require(name: string, path?: string): FontFamily {
    const family = this.get(name);
    if (family !== undefined) return family;
    throw textError(
      'OMNI_TEXT_UNKNOWN_FONT',
      `No font family "${name}".${didYouMean(
        name,
        this.list().map((f) => f.name),
      )}`,
      path === undefined ? {} : { path },
    );
  }

  /** Every family, curated ones first, in manifest order. */
  list(): FontFamily[] {
    return [...this.#families.values()];
  }

  /** The bytes of a face. */
  bytes(face: FontFace): Uint8Array {
    if (face.data !== null) return face.data;
    if (this.#source === null) {
      throw textError('OMNI_TEXT_NOT_READY', `No font source is set to read "${face.file}".`, {
        hint: 'Import @omni/text from its Node entry (it reads the committed fonts), or set fontLibrary.setSource().',
      });
    }
    return this.#source.read(face);
  }

  /**
   * Register a font at runtime (OFL or another license you may use). Faces of
   * one family are told apart by their italic bit; registering identical bytes
   * twice is a no-op, and a different font for a taken family and style throws
   * OMNI_TEXT_FONT_CONFLICT.
   */
  register(input: RegisterFontInput): FontFamily {
    const data = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data);
    let info: ReturnType<typeof readSfnt>;
    try {
      info = readSfnt(data);
    } catch (cause) {
      throw textError('OMNI_TEXT_FONT_LOAD', `registerFont() could not read the font: ${(cause as Error).message}`, {
        cause,
      });
    }
    const name = input.family ?? info.family;
    if (name.trim() === '') throw textError('OMNI_TEXT_FONT_LOAD', 'The font has no family name; pass `family`.');
    const existing = this.get(name);
    const style = info.italic ? 'italic' : 'normal';
    const face: FontFace = {
      id: `user:${name}:${style}`,
      family: existing?.name ?? name,
      internal: info.family,
      italic: info.italic,
      weight: info.weight,
      axes: info.axes,
      file: null,
      sha256: null,
      data: data.slice(),
    };
    if (existing !== undefined) {
      if (existing.builtin) {
        throw textError(
          'OMNI_TEXT_FONT_CONFLICT',
          `"${existing.name}" is a curated family; register under another name.`,
        );
      }
      const same = existing.faces.find((f) => f.italic === info.italic);
      if (same !== undefined) {
        if (same.data !== null && sameBytes(same.data, data)) return existing;
        throw textError('OMNI_TEXT_FONT_CONFLICT', `"${existing.name}" already has a ${style} face.`);
      }
      const family = familyOf(existing.name, 'user', existing.scripts, [...existing.faces, face], false);
      this.#families.set(name.toLowerCase(), family);
      return family;
    }
    const family = familyOf(name, 'user', input.scripts ?? [], [face], false);
    this.#families.set(name.toLowerCase(), family);
    return family;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The library the text engine uses. */
export const fontLibrary = new FontLibrary(FONT_MANIFEST);
