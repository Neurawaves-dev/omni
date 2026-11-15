/**
 * Frame hashes through Web Crypto: the same SHA-256 hex digest as
 * frameHash (hash.ts, node:crypto), computed with SubtleCrypto, which
 * browsers (in secure contexts, including http://127.0.0.1) and Node 22
 * both provide. Asynchronous, as SubtleCrypto is.
 */
import { renderError } from './errors.ts';

/** The part of SubtleCrypto used here (typed locally, so Node and DOM type sets both work). */
type Subtle = { digest(algorithm: string, data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> };

function subtle(): Subtle {
  const s = (globalThis as { crypto?: { subtle?: Subtle } }).crypto?.subtle;
  if (s === undefined) {
    throw renderError('OMNI_RENDER_BAD_OPTIONS', 'SubtleCrypto is not available here.', {
      hint: 'Serve the page over https or from localhost (a secure context), where crypto.subtle exists.',
    });
  }
  return s;
}

/** Lowercase hex of bytes. */
export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] as number).toString(16).padStart(2, '0');
  return out;
}

/** SHA-256 of bytes as 64 lowercase hex characters. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const view = bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : bytes.slice();
  return toHex(new Uint8Array(await subtle().digest('SHA-256', view)));
}

/** SHA-256 of a frame's unpremultiplied RGBA bytes, equal to frameHash(rgba). */
export function frameDigest(rgba: Uint8Array): Promise<string> {
  return sha256Hex(rgba);
}
