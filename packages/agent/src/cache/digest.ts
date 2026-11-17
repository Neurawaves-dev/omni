/** SHA-256 of a file's bytes, with Node's native hash: the content part of cache keys. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function bytesDigest(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function fileDigest(path: string): string {
  return bytesDigest(readFileSync(path));
}
