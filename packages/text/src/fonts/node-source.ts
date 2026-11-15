/**
 * Reads the committed font files in Node. Font loading is the one kind of
 * I/O text code does (structure.md allows it): each file is read once, when a
 * paragraph first needs its family, and checked against its manifest SHA-256.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { textError } from '../errors.ts';
import type { FontFace, FontSource } from './library.ts';

/** Absolute path of `packages/text/fonts/`. */
export const FONTS_DIR = fileURLToPath(new URL('../../fonts/', import.meta.url));

export const nodeFontSource: FontSource = {
  read(face: FontFace): Uint8Array {
    if (face.file === null) throw textError('OMNI_TEXT_FONT_LOAD', `Face "${face.id}" has no file.`);
    const path = join(FONTS_DIR, face.file);
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch (cause) {
      throw textError('OMNI_TEXT_FONT_LOAD', `Could not read ${path}: ${(cause as Error).message}`, { cause });
    }
    if (face.sha256 !== null) {
      const hash = createHash('sha256').update(bytes).digest('hex');
      if (hash !== face.sha256) {
        throw textError('OMNI_TEXT_FONT_LOAD', `${face.file} has SHA-256 ${hash}; the manifest pins ${face.sha256}.`, {
          details: { file: face.file, expected: face.sha256, actual: hash },
        });
      }
    }
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  },
};
