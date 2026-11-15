/**
 * UTF-8 bytes of a string, exactly as TextEncoder gives them (lone
 * surrogates become U+FFFD). TextEncoder is used where it exists; an
 * AudioWorkletGlobalScope has none, and audio hashes strings for its seeded
 * noise, so this falls back to a pure encoder there (found by T5's browser
 * run of the worklet).
 */

const encoder: { encode(text: string): Uint8Array } | undefined =
  typeof (globalThis as { TextEncoder?: unknown }).TextEncoder === 'function'
    ? new (globalThis as unknown as { TextEncoder: new () => { encode(text: string): Uint8Array } }).TextEncoder()
    : undefined;

/** The pure encoder: one to four bytes per code point, U+FFFD for lone surrogates. */
export function encodeUtf8(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 3);
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdfff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (c <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else {
        c = 0xfffd;
      }
    }
    if (c < 0x80) {
      out[n++] = c;
    } else if (c < 0x800) {
      out[n++] = 0xc0 | (c >> 6);
      out[n++] = 0x80 | (c & 0x3f);
    } else if (c < 0x10000) {
      out[n++] = 0xe0 | (c >> 12);
      out[n++] = 0x80 | ((c >> 6) & 0x3f);
      out[n++] = 0x80 | (c & 0x3f);
    } else {
      out[n++] = 0xf0 | (c >> 18);
      out[n++] = 0x80 | ((c >> 12) & 0x3f);
      out[n++] = 0x80 | ((c >> 6) & 0x3f);
      out[n++] = 0x80 | (c & 0x3f);
    }
  }
  return out.slice(0, n);
}

/** UTF-8 bytes of a string, in any JS realm. */
export function utf8Bytes(text: string): Uint8Array {
  return encoder === undefined ? encodeUtf8(text) : encoder.encode(text);
}
