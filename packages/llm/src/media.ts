/**
 * Media parts on the wire: base64 and data URLs with no Node-only helpers, and
 * audio format names for providers that want `wav` instead of `audio/wav`.
 */
import { llmError } from './errors.ts';
import type { MediaPart } from './types.ts';

const CHUNK = 0x8000;

/** Base64 of bytes. Works in Workers, browsers and Node. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

/** The base64 text of a part's `data`: bytes are encoded, text loses an optional `data:...;base64,` prefix. */
export function base64Of(part: MediaPart): string | undefined {
  const data = part.data;
  if (data === undefined) return undefined;
  if (typeof data !== 'string') return toBase64(data);
  const m = /^data:[^;,]*(?:;[^;,]*)*;base64,/i.exec(data);
  return m === null ? data : data.slice(m[0].length);
}

/** A URL for the part: its own `url`, or a `data:` URL built from `data` and `mime`. */
export function urlOf(part: MediaPart): string {
  if (part.url !== undefined) return part.url;
  return `data:${part.mime ?? 'application/octet-stream'};base64,${base64Of(part) ?? ''}`;
}

const AUDIO_FORMATS: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/aac': 'aac',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aiff': 'aiff',
  'audio/x-aiff': 'aiff',
  'audio/webm': 'webm',
};

/** `wav`, `mp3` and so on from a MIME type. */
export function audioFormat(mime: string | undefined): string {
  const key = (mime ?? '').toLowerCase().split(';')[0]?.trim() ?? '';
  return AUDIO_FORMATS[key] ?? (key.startsWith('audio/') ? key.slice(6).replace(/^x-/, '') : 'wav');
}

/**
 * The inline audio an `input_audio` part carries. Audio must be sent inline on
 * these endpoints, so a part with only a `url` is refused with a clear error.
 */
export function inlineAudio(part: MediaPart, provider: string, model: string): { data: string; format: string } {
  const data = base64Of(part);
  if (data === undefined) {
    throw llmError(
      'OMNI_LLM_UNSUPPORTED',
      `${provider} model "${model}" takes audio inline only. Give the audio part \`data\` and \`mime\` instead of \`url\`. Nothing was sent.`,
      { details: { provider, model, capability: 'audio-url' } },
    );
  }
  return { data, format: audioFormat(part.mime) };
}
