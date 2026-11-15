/**
 * Frame hashes: SHA-256 of a frame's unpremultiplied RGBA bytes (rows top to
 * bottom, width * 4 bytes per row), as 64 lowercase hex characters. Node uses
 * node:crypto; the browser backends (T5) use SubtleCrypto for the same digest.
 */
import { createHash } from 'node:crypto';

export function frameHash(rgba: Uint8Array): string {
  return createHash('sha256').update(rgba).digest('hex');
}
