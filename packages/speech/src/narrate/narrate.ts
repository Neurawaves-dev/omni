/**
 * Narration: a cue script in, audio and resolved timings out. The script is
 * parsed and planned, its spoken text passes the guard, and each segment is
 * synthesized (split under the provider's byte limit). Each request's words
 * come from the provider's timings, or from transcribing its audio when it
 * gave none (R14.3). Words are aligned to the narration, pauses become
 * silence, and every cue and marker is resolved on the joined timeline
 * (R14.2). Browser-safe: decoding MP3 or Opus needs the ffmpeg decoder from
 * @omni/speech/node.
 */
import { resampleChannel } from '@omni/audio';
import { type Alignment, alignWords } from '../align/align.ts';
import { resolveTimed } from '../align/resolve.ts';
import { speechError } from '../errors.ts';
import { blockedError, type GuardIssue, type GuardOptions, guardText } from '../guard/guard.ts';
import { pureDecoder, toMono } from '../provider/collect.ts';
import type { AudioDecoder, SpeechProvider, SpokenWord } from '../provider/types.ts';
import { type Script, stripLocs } from '../script/ast.ts';
import { parseScript } from '../script/parse.ts';
import { checkRange, type PlanWord, planScript } from '../script/plan.ts';
import { printScript } from '../script/print.ts';
import { spokenText } from '../text/spoken-ar.ts';
import { planChunks, type SpeechChunk } from './chunks.ts';
import {
  NARRATION_VERSION,
  type NarrationRequest,
  type NarrationResult,
  type NarrationTimed,
  type NarrationWord,
} from './result.ts';
import { checkSnapOptions, type SnapOptions, snapToOnsets } from './snap.ts';

export type NarrateOptions = {
  provider: SpeechProvider;
  /** BCP-47 tag of the narration. Default "en". */
  lang?: string;
  /** Voice for narration outside speaker turns, and for speakers without their own. */
  voice?: string;
  /** Voice per speaker (`@host:` turns). */
  voices?: Record<string, string>;
  /** Default 1, within the provider's range. */
  speed?: number;
  model?: string;
  /** Ask for word timings. With false, timings come from transcribing the audio. Default true. */
  wordTiming?: boolean;
  /** Default: WAV and PCM only; @omni/speech/node passes the ffmpeg decoder. */
  decoder?: AudioDecoder;
  /** Output sample rate. Default: the first request's. */
  sampleRate?: number;
  /** Share of narration words that must match the provider's words. Default 0.5. */
  minMatch?: number;
  guard?: GuardOptions;
  /**
   * Move the start of each word that follows a pause (the first word of a request, or one after sentence or
   * clause punctuation) to the sound's onset in the decoded audio, when the provider's time is more than
   * `toleranceMs` (default 20) and at most `maxShiftMs` away from it; the words between move with them (snap.ts).
   * Off by default. Real voices time words on an 80 ms grid and can be a second off after digits.
   */
  snapToOnsets?: SnapOptions;
  signal?: AbortSignal;
  /** Called after each request, for progress. */
  onChunk?: (done: number, total: number) => void;
};

/** Check every segment's text and directions with the guard before anything is sent. */
export function guardScript(script: Script, options: GuardOptions = {}): GuardIssue[] {
  const plan = planScript(script);
  const issues: GuardIssue[] = [];
  for (const segment of plan.segments) {
    issues.push(...guardText(segment.spoken, options));
    for (const d of segment.directions) issues.push(...guardText(d.value, options));
  }
  return issues;
}

type Piece = {
  chunk: SpeechChunk;
  samples: Float32Array;
  rate: number;
  alignment: Alignment;
  transcribed: boolean;
  voice: string | null;
  id: string;
  charged: number | null;
};

/** Synthesize a cue script and resolve its words, cues and markers. */
export async function narrate(script: string | Script, options: NarrateOptions): Promise<NarrationResult> {
  const provider = options.provider;
  if (provider === undefined || typeof provider.synthesize !== 'function') {
    throw speechError(
      'OMNI_SPEECH_BAD_OPTIONS',
      'narrate needs a provider, for example fakeProvider() or neurawaves().',
    );
  }
  const ast = typeof script === 'string' ? parseScript(script) : script;
  const canonical = printScript(stripLocs(ast));
  const lang = options.lang ?? 'en';
  const speed = checkRange(
    'speed',
    options.speed ?? 1,
    provider.capabilities.speed.min,
    provider.capabilities.speed.max,
  );
  const minMatch = checkRange('minMatch', options.minMatch ?? 0.5, 0, 1);
  if (options.sampleRate !== undefined) checkRange('sampleRate', options.sampleRate, 8000, 192_000);
  if (options.snapToOnsets !== undefined) checkSnapOptions(options.snapToOnsets);
  const plan = planScript(ast);
  const blocked = blockedError(guardScript(ast, options.guard), 'narration');
  if (blocked !== null) throw blocked;
  const voices = options.voices ?? {};
  for (const speaker of Object.keys(voices)) {
    if (!plan.speakers.includes(speaker)) {
      throw speechError('OMNI_SPEECH_BAD_OPTIONS', `voices names "${speaker}", who has no turn in the script.`, {
        details: { speakers: plan.speakers },
      });
    }
  }
  const decoder = options.decoder ?? pureDecoder;
  const chunks = planChunks(plan, {
    maxBytes: provider.capabilities.maxTextBytes,
    directions: provider.capabilities.directions,
    speak: (text) => spokenText(text, lang),
  });

  const pieces: Piece[] = [];
  for (const chunk of chunks) {
    const voice = (chunk.speaker === null ? undefined : voices[chunk.speaker]) ?? options.voice;
    const synthesis = await provider.synthesize({
      text: chunk.text,
      ...(voice === undefined ? {} : { voice }),
      ...(options.model === undefined ? {} : { model: options.model }),
      speed,
      lang,
      wordTiming: options.wordTiming ?? true,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const decoded = toMono(await decoder(synthesis.bytes, synthesis.meta));
    const samples = decoded.channels[0] ?? new Float32Array(0);
    const duration = samples.length / decoded.sampleRate;
    let words: SpokenWord[] = synthesis.words;
    let transcribed = false;
    if (synthesis.meta.timing !== 'exact' || words.length === 0) {
      if (provider.transcribe === undefined) {
        throw speechError(
          'OMNI_SPEECH_NO_TIMINGS',
          `The ${provider.id} provider gave no word timings and cannot transcribe.`,
        );
      }
      const transcript = await provider.transcribe({
        audio: synthesis.bytes,
        mime: synthesis.meta.mime,
        sampleRate: synthesis.meta.sampleRate,
        lang,
        duration,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      words = transcript.words;
      transcribed = true;
    }
    const texts = plan.words.slice(chunk.firstWord, chunk.endWord).map((w) => w.text);
    let alignment = alignWords(texts, words, { lang, duration });
    if (options.snapToOnsets !== undefined) {
      alignment = {
        ...alignment,
        words: snapToOnsets(alignment.words, texts, samples, decoded.sampleRate, options.snapToOnsets),
      };
    }
    pieces.push({
      chunk,
      samples,
      rate: decoded.sampleRate,
      alignment,
      transcribed,
      voice: voice ?? null,
      id: synthesis.meta.id,
      charged: synthesis.charged ?? null,
    });
    options.onChunk?.(pieces.length, chunks.length);
  }

  const rate = options.sampleRate ?? pieces[0]?.rate ?? 24_000;
  // Lay the pieces on one timeline, in whole samples: pauses as silence.
  const placed: { piece: Piece; at: number; samples: Float32Array }[] = [];
  let cursor = 0;
  let lastSegment = -1;
  for (const piece of pieces) {
    if (piece.chunk.segment !== lastSegment) {
      cursor += Math.round((plan.segments[piece.chunk.segment]?.pauseBefore ?? 0) * rate);
      lastSegment = piece.chunk.segment;
    }
    const samples = piece.rate === rate ? piece.samples : resampleChannel(piece.samples, piece.rate, rate);
    placed.push({ piece, at: cursor, samples });
    cursor += samples.length;
  }
  cursor += Math.round(plan.trailingPause * rate);
  const audio = new Float32Array(cursor);
  for (const p of placed) audio.set(p.samples, p.at);
  const duration = cursor / rate;

  const words: NarrationWord[] = [];
  let matched = 0;
  for (const p of placed) {
    const offset = p.at / rate;
    matched += p.piece.alignment.matched;
    p.piece.alignment.words.forEach((w, k) => {
      const planned = plan.words[p.piece.chunk.firstWord + k] as PlanWord;
      words.push({
        text: planned.text,
        start: Math.min(duration, offset + w.start),
        end: Math.min(duration, offset + w.end),
        speaker: planned.speaker,
        source: w.source,
      });
    });
  }
  const ratio = words.length === 0 ? 1 : matched / words.length;
  if (ratio < minMatch) {
    throw speechError(
      'OMNI_SPEECH_ALIGN',
      `Only ${matched} of ${words.length} narration words (${Math.round(ratio * 100)}%) matched the words the provider timed.`,
      { details: { matched, words: words.length, ratio, minMatch } },
    );
  }

  const resolved = resolveTimed(plan.timed, words, duration);
  const withRef = (r: (typeof resolved)[number]): NarrationTimed => ({ ...r, ref: words[r.word]?.text ?? '' });
  return {
    version: NARRATION_VERSION,
    script: canonical,
    lang,
    provider: provider.id,
    model: options.model ?? null,
    voice: options.voice ?? null,
    voices,
    speed,
    timing: pieces.some((p) => p.transcribed) ? 'transcribed' : 'exact',
    sampleRate: rate,
    duration,
    words,
    cues: resolved.filter((r) => r.kind === 'cue').map(withRef),
    marks: resolved.filter((r) => r.kind === 'mark').map(withRef),
    requests: placed.map(
      ({ piece, at, samples }): NarrationRequest => ({
        text: piece.chunk.text,
        speaker: piece.chunk.speaker,
        voice: piece.voice,
        start: at / rate,
        duration: samples.length / rate,
        firstWord: piece.chunk.firstWord,
        endWord: piece.chunk.endWord,
        timing: piece.transcribed ? 'transcribed' : 'exact',
        id: piece.id,
        charged: piece.charged,
      }),
    ),
    alignment: { words: words.length, matched, ratio },
    audio: { sampleRate: rate, channels: [audio] },
  };
}
