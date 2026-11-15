/**
 * Price a call before it runs. Estimates are upper bounds, so a settled cost
 * stays at or under its reservation:
 *
 * - Model input tokens are counted as UTF-8 bytes (a byte-level tokenizer
 *   never makes more tokens than bytes) plus an allowance per message and per
 *   image, all at the dearest input rate of the price row (no cache discount).
 *   Output is priced at the output tokens the call is clamped to.
 * - Speech is priced per byte of text at the voice model's rate, transcription
 *   per started second of audio, the length read from a WAV header or bounded
 *   from the byte size.
 */
import { findPrice, type LlmRequest, type Message, type PriceRow } from '@omni/llm';
import { studioError } from '../errors.ts';

/** Tokens allowed for the chat template around each message, and for the request as a whole. */
export const MESSAGE_OVERHEAD_TOKENS = 16;
export const REQUEST_OVERHEAD_TOKENS = 64;
/** Tokens allowed per image part (current vision models use well under 2,000 for a 1024 px image). */
export const IMAGE_TOKENS = 4096;

const encoder = new TextEncoder();
const bytes = (text: string | undefined): number => (text === undefined ? 0 : encoder.encode(text).length);

function messageBytes(m: Message): { bytes: number; images: number } {
  if (m.role === 'system' || m.role === 'tool')
    return { bytes: bytes(m.content) + bytes(m.role === 'tool' ? m.name : undefined), images: 0 };
  if (m.role === 'assistant') {
    const calls = (m.toolCalls ?? []).reduce(
      (n, c) => n + bytes(c.id) + bytes(c.name) + bytes(JSON.stringify(c.arguments ?? null)),
      0,
    );
    return { bytes: bytes(m.content) + calls, images: 0 };
  }
  if (typeof m.content === 'string') return { bytes: bytes(m.content), images: 0 };
  let total = 0;
  let images = 0;
  for (const part of m.content) {
    if (part.type === 'text') total += bytes(part.text);
    else if (part.type === 'image') images++;
    else
      throw studioError(
        'OMNI_STUDIO_BAD_REQUEST',
        `The studio proxy does not take ${part.type} input: the ledger cannot price it.`,
        {
          details: { issues: [`a ${part.type} part`] },
        },
      );
  }
  return { bytes: total, images };
}

/** An upper bound on the input tokens of a request. */
export function inputTokenBound(request: LlmRequest): number {
  const messages: readonly Message[] =
    request.messages ??
    (typeof request.input === 'string' ? [{ role: 'user', content: request.input }] : (request.input ?? []));
  let tokens = REQUEST_OVERHEAD_TOKENS + bytes(request.system);
  for (const m of messages) {
    const { bytes: b, images } = messageBytes(m);
    tokens += b + images * IMAGE_TOKENS + MESSAGE_OVERHEAD_TOKENS;
  }
  if (request.tools !== undefined)
    tokens += bytes(JSON.stringify(request.tools)) + request.tools.length * MESSAGE_OVERHEAD_TOKENS;
  if (request.schema !== undefined) tokens += bytes(JSON.stringify(request.schema));
  for (const s of request.stop ?? []) tokens += bytes(s);
  return tokens;
}

/** The price row for a model served through Workers AI (family `cloudflare`), or OMNI_STUDIO_MODEL_NOT_ALLOWED. */
export function priceRow(model: string, rows?: readonly PriceRow[]): PriceRow {
  const row = findPrice('cloudflare', model, rows);
  if (row === undefined) {
    throw studioError('OMNI_STUDIO_MODEL_NOT_ALLOWED', `No price row for ${model}, so its calls cannot be estimated.`, {
      details: { model },
    });
  }
  return row;
}

/** Micro-dollars per token, at the dearest rate a row can charge for input and for output. */
function dearest(row: PriceRow, inputTokens: number): { input: number; output: number } {
  const tiers = [
    row,
    ...(row.longContext !== undefined && inputTokens > row.longContext.overInputTokens ? [row.longContext] : []),
  ];
  let input = 0;
  let output = 0;
  for (const t of tiers) {
    input = Math.max(input, t.inputPerMTok, t.cachedInputPerMTok ?? 0, t.cacheWritePerMTok ?? 0);
    output = Math.max(output, t.outputPerMTok);
  }
  // Per million tokens in dollars equals micro-dollars per token.
  return { input, output };
}

export type ModelEstimate = { micros: number; inputTokens: number; outputTokens: number };

/** The most a call can cost with `outputTokens` as its output limit. */
export function estimateModel(request: LlmRequest, row: PriceRow, outputTokens: number): ModelEstimate {
  const inputTokens = inputTokenBound(request);
  const rate = dearest(row, inputTokens);
  return { micros: Math.ceil(inputTokens * rate.input + outputTokens * rate.output), inputTokens, outputTokens };
}

/** Micro-dollars to speak `text` with a voice model; unknown models are priced at the dearest rate. */
export function estimateSpeech(text: string, model: string | undefined, rates: Record<string, number>): number {
  const perMByte = rates[model ?? 'standard'] ?? Math.max(...Object.values(rates));
  return Math.ceil((bytes(text) * perMByte) / 1_000_000);
}

/** Bytes per second below which no speech codec goes (8 kbit/s), to bound the length of compressed audio. */
export const MIN_AUDIO_BYTES_PER_SECOND = 1000;

/** Seconds of audio in a buffer: exact for PCM WAV, else an upper bound from the size. */
export function audioSeconds(audio: Uint8Array, mime: string): { seconds: number; exact: boolean } {
  const wav = wavSeconds(audio);
  if (wav !== null) return { seconds: wav, exact: true };
  if (/^audio\/(pcm|l16)/i.test(mime)) return { seconds: audio.length / 32_000, exact: false };
  return { seconds: audio.length / MIN_AUDIO_BYTES_PER_SECOND, exact: false };
}

function wavSeconds(b: Uint8Array): number | null {
  if (b.length < 44) return null;
  const tag = (at: number) => String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 12;
  let byteRate = 0;
  while (at + 8 <= b.length) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    if (id === 'fmt ' && at + 16 <= b.length) byteRate = view.getUint32(at + 16, true);
    if (id === 'data') {
      if (byteRate <= 0) return null;
      // A streamed WAV may declare a huge or zero data size: bound it by what is there.
      const data = Math.min(size === 0 ? Number.POSITIVE_INFINITY : size, b.length - at - 8);
      return data / byteRate;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/** Micro-dollars to transcribe `seconds` of audio, billed per started second. */
export function estimateTranscription(seconds: number, microsPerSecond: number): number {
  return Math.ceil(Math.max(1, Math.ceil(seconds - 1e-9)) * microsPerSecond);
}
