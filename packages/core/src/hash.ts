import { blake3 } from '@noble/hashes/blake3.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { canonicalJson } from './json.ts';
import { utf8Bytes } from './utf8.ts';

/** BLAKE3 of a UTF-8 string, as 64 hex characters. */
export function blake3Hex(text: string): string {
  return bytesToHex(blake3(utf8Bytes(text)));
}

/** BLAKE3 of the canonical JSON of a value, as 64 hex characters. */
export function hashJson(value: unknown): string {
  return blake3Hex(canonicalJson(value));
}

/** BLAKE3 of a UTF-8 string, as raw bytes of the requested length (default 32). */
export function blake3Bytes(text: string, length = 32): Uint8Array {
  return blake3(utf8Bytes(text), { dkLen: length });
}
