/**
 * The speech endpoint's wire format, shared by speechClient (the page) and
 * createSpeechHandler (a server route that wraps any speech provider). It is
 * Omni's own and vendor-neutral:
 *
 *   POST <endpoint>/speech      JSON { text, voice?, model?, speed?, lang?, wordTiming? }
 *     -> text/event-stream: `meta` (MetaEvent), `audio` ({ seq, mime, data: base64 }),
 *        `words` ({ words }), `done` ({ durationMs?, charged? }), or `error` ({ code, message, status }).
 *   POST <endpoint>/transcribe?lang=en  the audio bytes, with their Content-Type -> JSON Transcript
 *   GET  <endpoint>/voices?lang=&search=&limit=  -> JSON VoiceInfo[]
 *
 * Failures before the stream starts are JSON `{ error: { code, message, hint } }` with an HTTP status.
 */

export const SPEECH_PATHS = { speech: '/speech', transcribe: '/transcribe', voices: '/voices' } as const;

/** Bytes to base64, in chunks, with btoa (pages, Workers and Node alike). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 0x8000)));
  }
  return btoa(s);
}

export type WireError = { code: string; message: string; hint?: string; status?: number };
