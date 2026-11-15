/**
 * The curated font set: `fonts/manifest.json` lists every family, its role,
 * its license file and each face with its axes, size, SHA-256 and source URL.
 * Browser-safe: the manifest is plain JSON.
 */
import manifestJson from '../../fonts/manifest.json' with { type: 'json' };
import type { FontAxis } from './sfnt.ts';

export type FontRole = 'sans' | 'serif' | 'mono' | 'arabic-naskh' | 'arabic-kufi' | 'handwritten' | 'math' | 'fallback';

export type ManifestFace = {
  /** Path relative to `packages/text/fonts/`. */
  file: string;
  style: 'normal' | 'italic';
  /** OS/2 weight class of the default instance. */
  weight: number;
  axes: FontAxis[];
  bytes: number;
  sha256: string;
  /** Where the file was downloaded from (a pinned commit of google/fonts). */
  source: string;
};

export type ManifestFamily = {
  /** The family name inside the font files, which is also the name to use in styles. */
  family: string;
  role: FontRole;
  /** Scripts the family is chosen for, as ISO 15924 codes. */
  scripts: string[];
  license: { id: 'OFL-1.1'; file: string; sha256: string; source: string };
  faces: ManifestFace[];
};

export type FontManifest = {
  version: 1;
  source: { repository: string; commit: string };
  totalBytes: number;
  /** The default fallback chain, tried in order after a style's own families. */
  fallback: string[];
  families: ManifestFamily[];
};

/** The committed font manifest. */
export const FONT_MANIFEST: FontManifest = manifestJson as FontManifest;
