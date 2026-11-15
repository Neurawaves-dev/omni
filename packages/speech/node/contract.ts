/**
 * The provider contract: what a voice provider must do for narration to
 * work, checked against a live provider object. Each check runs on its own
 * and `runProviderContract` returns a report instead of throwing, so it fits
 * any test runner (Vitest here, node:test in a provider's own repository) or
 * a one-off script.
 *
 * Against a paid provider it makes three speech requests of one short
 * sentence (a stream, a synthesis, and one without word timings) and one
 * transcription of that audio. The error checks must be refused before any
 * request is sent: empty text, text over `capabilities.maxTextBytes` and a
 * speed outside `capabilities.speed`.
 */
import { isOmniError } from '@omni/core';
import { alignWords } from '../src/align/align.ts';
import { collectStream, toMono } from '../src/provider/collect.ts';
import type {
  AudioDecoder,
  MetaEvent,
  SpeechEvent,
  SpeechProvider,
  SpeechRequest,
  SpokenWord,
  Synthesis,
} from '../src/provider/types.ts';
import { textWords } from '../src/text/tokens.ts';
import { ffmpegDecoder } from './ffmpeg-decode.ts';
import { providerProblems } from './provider-module.ts';

export type ContractOptions = {
  /** The sentence to speak. Default "Every shape starts from a point." */
  text?: string;
  /** Default "en". */
  lang?: string;
  voice?: string;
  model?: string;
  /** Decodes the provider's audio. Default: ffmpegDecoder (WAV and PCM need no ffmpeg). */
  decoder?: AudioDecoder;
  /** Also check a request without word timings. Default true. */
  plain?: boolean;
  /** Also check `transcribe` when the provider has it. Default true. */
  transcribe?: boolean;
  /** Share of the sentence's words the provider's timed words must match. Default 0.8. */
  minMatch?: number;
  /** The same for transcribed words. Default 0.5. */
  minTranscribedMatch?: number;
  /** Seconds a timed word may end after the decoded audio. Default 0.05. */
  tolerance?: number;
};

export type ContractCheck = {
  name: string;
  ok: boolean;
  /** Not run: the provider lacks the optional method, or the option turned it off. */
  skipped?: boolean;
  ms: number;
  /** Every problem found, joined. */
  error?: string;
};

export type ContractReport = {
  provider: string;
  ok: boolean;
  checks: ContractCheck[];
  failures: ContractCheck[];
};

const FORMATS = ['mp3', 'wav', 'pcm', 'opus'];
const REFUSAL_CODES = ['OMNI_SPEECH_REFUSED', 'OMNI_SPEECH_BAD_OPTIONS'];

class Skip extends Error {}

function metaProblems(meta: MetaEvent | undefined): string[] {
  if (meta === undefined) return ['there is no meta event'];
  const problems: string[] = [];
  if (typeof meta.id !== 'string' || meta.id === '') problems.push('meta.id is not a non-empty string');
  if (meta.timing !== 'exact' && meta.timing !== 'none') problems.push(`meta.timing is ${String(meta.timing)}`);
  if (!FORMATS.includes(meta.format)) problems.push(`meta.format is ${String(meta.format)}`);
  if (typeof meta.mime !== 'string' || !meta.mime.startsWith('audio/')) problems.push('meta.mime is not audio/*');
  if (!(typeof meta.sampleRate === 'number' && meta.sampleRate > 0)) problems.push('meta.sampleRate is not positive');
  return problems;
}

function wordProblems(words: readonly SpokenWord[], duration: number, tolerance: number, label: string): string[] {
  const problems: string[] = [];
  let last = -Infinity;
  words.forEach((w, i) => {
    if (typeof w?.text !== 'string' || w.text === '') problems.push(`${label} ${i} has no text`);
    if (!Number.isFinite(w?.start) || !Number.isFinite(w?.end)) {
      problems.push(`${label} ${i} has a time that is not a finite number`);
      return;
    }
    if (w.start < 0 || w.end < w.start) problems.push(`${label} ${i} runs from ${w.start} to ${w.end}`);
    if (w.end > duration + tolerance) {
      problems.push(`${label} ${i} ends at ${w.end.toFixed(3)} s, after the audio (${duration.toFixed(3)} s)`);
    }
    if (w.start < last) problems.push(`${label} ${i} starts before the word before it`);
    last = w.start;
  });
  return problems;
}

async function* replay(events: readonly SpeechEvent[]): AsyncGenerator<SpeechEvent> {
  yield* events;
}

/** Check a provider against the contract. Never throws for a provider's failure. */
export async function runProviderContract(
  provider: SpeechProvider,
  options: ContractOptions = {},
): Promise<ContractReport> {
  const text = options.text ?? 'Every shape starts from a point.';
  const lang = options.lang ?? 'en';
  const decoder = options.decoder ?? ffmpegDecoder;
  const minMatch = options.minMatch ?? 0.8;
  const tolerance = options.tolerance ?? 0.05;
  const request: SpeechRequest = {
    text,
    lang,
    wordTiming: true,
    ...(options.voice === undefined ? {} : { voice: options.voice }),
    ...(options.model === undefined ? {} : { model: options.model }),
  };
  const narration = textWords(text).map((w) => w.text);
  const checks: ContractCheck[] = [];
  const shapeOk = providerProblems(provider).length === 0;

  async function check(name: string, run: () => Promise<string[]>): Promise<void> {
    const t0 = performance.now();
    try {
      if (!shapeOk && name !== 'shape') throw new Error('skipped: the provider does not have the provider shape');
      const problems = await run();
      checks.push({
        name,
        ok: problems.length === 0,
        ms: performance.now() - t0,
        ...(problems.length === 0 ? {} : { error: problems.join('; ') }),
      });
    } catch (error) {
      if (error instanceof Skip) {
        checks.push({ name, ok: true, skipped: true, ms: performance.now() - t0, error: error.message });
        return;
      }
      const e = error as { code?: unknown; message?: unknown };
      const label = typeof e?.code === 'string' ? `${e.code}: ` : '';
      checks.push({ name, ok: false, ms: performance.now() - t0, error: `${label}${String(e?.message ?? error)}` });
    }
  }

  const needs = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new Error(`skipped: ${what} failed`);
    return value;
  };

  await check('shape', async () => providerProblems(provider));

  let streamed: Synthesis | undefined;
  let streamedDuration = 0;
  await check('stream events', async () => {
    const events: SpeechEvent[] = [];
    for await (const event of provider.stream({ ...request })) events.push(event);
    const problems: string[] = [];
    const first = events[0];
    if (first?.type !== 'meta') problems.push(`the first event is ${first?.type ?? 'missing'}, not meta`);
    if (events.filter((e) => e.type === 'meta').length !== 1) problems.push('there is not exactly one meta event');
    if (events.filter((e) => e.type === 'done').length !== 1) problems.push('there is not exactly one done event');
    if (events.at(-1)?.type !== 'done') problems.push('the last event is not done');
    const audio = events.filter((e) => e.type === 'audio');
    if (audio.length === 0) problems.push('there is no audio event');
    audio.forEach((e, i) => {
      if (e.seq !== i) problems.push(`audio event ${i} has seq ${e.seq}`);
      if (!(e.bytes instanceof Uint8Array)) problems.push(`audio event ${i} bytes are not a Uint8Array`);
    });
    const meta = first?.type === 'meta' ? first : undefined;
    problems.push(...metaProblems(meta));
    const wordEvents = events.filter((e) => e.type === 'words');
    if (meta?.timing === 'none' && wordEvents.length > 0) problems.push('timing is none but words events came');
    if (meta?.timing === 'exact' && wordEvents.length === 0) problems.push('timing is exact but no words event came');
    for (const e of wordEvents) if (!Array.isArray(e.words)) problems.push('a words event has no words list');
    if (problems.length === 0) {
      streamed = await collectStream(replay(events));
      const decoded = toMono(await decoder(streamed.bytes, streamed.meta));
      streamedDuration = (decoded.channels[0]?.length ?? 0) / decoded.sampleRate;
    }
    return problems;
  });

  let synthesis: Synthesis | undefined;
  let duration = 0;
  await check('synthesize', async () => {
    const s = await provider.synthesize({ ...request });
    const problems = metaProblems(s?.meta);
    if (!(s?.bytes instanceof Uint8Array) || s.bytes.length === 0) problems.push('the audio is empty');
    if (!Array.isArray(s?.words)) problems.push('words is not a list');
    if (s?.meta?.timing === 'exact' && s.words.length === 0) problems.push('timing is exact but there are no words');
    if (s?.meta?.timing === 'none' && provider.transcribe === undefined) {
      problems.push('the provider gives no word timings and cannot transcribe, so nothing can be timed');
    }
    if (problems.length === 0) {
      const decoded = toMono(await decoder(s.bytes, s.meta));
      duration = (decoded.channels[0]?.length ?? 0) / decoded.sampleRate;
      if (!(duration > 0)) problems.push('the audio decodes to no samples');
      else synthesis = s;
    }
    return problems;
  });

  await check('word timings', async () => {
    const s = needs(synthesis, 'synthesize');
    if (s.meta.timing === 'none') throw new Skip('the provider gives no word timings (transcribe covers them)');
    const problems = wordProblems(s.words, duration, tolerance, 'word');
    const alignment = alignWords(narration, s.words, { lang, duration });
    if (alignment.ratio < minMatch) {
      problems.push(
        `only ${alignment.matched} of ${narration.length} words of the sentence match the timed words (${s.words.map((w) => w.text).join(' ')})`,
      );
    }
    if (streamed !== undefined && streamed.meta.timing === 'exact') {
      problems.push(...wordProblems(streamed.words, streamedDuration, tolerance, 'streamed word'));
      if (alignWords(narration, streamed.words, { lang, duration: streamedDuration }).ratio < minMatch) {
        problems.push('the streamed words do not match the sentence');
      }
    }
    return problems;
  });

  await check('no word timing', async () => {
    if (options.plain === false) throw new Skip('turned off');
    const s = await provider.synthesize({ ...request, wordTiming: false });
    const problems = metaProblems(s?.meta);
    if (s?.meta?.timing !== 'none') problems.push(`wordTiming: false gave timing ${String(s?.meta?.timing)}`);
    if (!Array.isArray(s?.words) || s.words.length > 0) problems.push('wordTiming: false still gave words');
    if (!(s?.bytes instanceof Uint8Array) || s.bytes.length === 0) problems.push('the audio is empty');
    return problems;
  });

  await check('transcribe', async () => {
    if (provider.transcribe === undefined) throw new Skip('the provider has no transcribe');
    if (options.transcribe === false) throw new Skip('turned off');
    const s = needs(synthesis, 'synthesize');
    const t = await provider.transcribe({
      audio: s.bytes,
      mime: s.meta.mime,
      sampleRate: s.meta.sampleRate,
      lang,
      duration,
    });
    const problems: string[] = [];
    if (typeof t?.text !== 'string') problems.push('text is not a string');
    if (!Array.isArray(t?.words) || t.words.length === 0) return [...problems, 'there are no transcribed words'];
    problems.push(...wordProblems(t.words, duration, 0.25, 'transcribed word'));
    const alignment = alignWords(narration, t.words, { lang, duration });
    if (alignment.ratio < (options.minTranscribedMatch ?? 0.5)) {
      problems.push(`only ${alignment.matched} of ${narration.length} words match the transcription "${t.text}"`);
    }
    return problems;
  });

  await check('voices', async () => {
    if (provider.voices === undefined) throw new Skip('the provider has no voice list');
    const list = await provider.voices({ lang, limit: 20 });
    if (!Array.isArray(list)) return ['voices() did not return a list'];
    const problems: string[] = [];
    const ids = new Set<string>();
    list.forEach((v, i) => {
      if (typeof v?.id !== 'string' || v.id === '') problems.push(`voice ${i} has no id`);
      else if (ids.has(v.id)) problems.push(`voice id ${v.id} is listed twice`);
      else ids.add(v.id);
      if (typeof v?.name !== 'string') problems.push(`voice ${i} has no name`);
      if (!Array.isArray(v?.languages) || v.languages.some((l) => typeof l !== 'string')) {
        problems.push(`voice ${i} languages is not a list of codes`);
      }
    });
    if (list.length > 20) problems.push(`limit 20 gave ${list.length} voices`);
    return problems;
  });

  await check('errors', async () => {
    const problems: string[] = [];
    const caps = provider.capabilities;
    const refused = async (label: string, run: () => Promise<unknown>) => {
      try {
        await run();
        problems.push(`${label} was accepted`);
      } catch (error) {
        if (!isOmniError(error)) problems.push(`${label} threw ${String(error)}, not an OmniError`);
        else if (!REFUSAL_CODES.includes(error.code)) {
          problems.push(`${label} threw ${error.code}, not OMNI_SPEECH_REFUSED or OMNI_SPEECH_BAD_OPTIONS`);
        }
      }
    };
    const long = 'word '.repeat(Math.ceil((caps.maxTextBytes + 1) / 5) + 1).trim();
    await refused('empty text', () => provider.synthesize({ ...request, text: '' }));
    await refused(`text of ${long.length} bytes`, () => provider.synthesize({ ...request, text: long }));
    await refused(`speed ${caps.speed.max + 0.5}`, () =>
      provider.synthesize({ ...request, speed: caps.speed.max + 0.5 }),
    );
    await refused('a stream of empty text', async () => {
      for await (const event of provider.stream({ ...request, text: '   ' })) {
        if (event.type === 'audio') throw new Error('it streamed audio');
      }
    });
    return problems;
  });

  const failures = checks.filter((c) => !c.ok);
  return { provider: String(provider?.id ?? '?'), ok: failures.length === 0, checks, failures };
}
