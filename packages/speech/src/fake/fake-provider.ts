/**
 * The fake voice provider: deterministic, offline, free. It turns text into
 * formant-synthesized speech-like audio (24 kHz mono WAV by default) and
 * knows every word's exact start and end, because it placed them. Like a real
 * voice with text normalization on, it reports numbers as spoken words ("4"
 * is timed as "four"). With `timing: "none"` it streams audio only, like a
 * request without word timings, and `transcribe` finds the words again from
 * the audio's energy, which tests the transcription fallback. It refuses what
 * the Neurawaves API refuses: empty text, text over 2,000 bytes, a speed
 * outside 0.5 to 2. Browser-safe.
 */

import { blake3 } from '@noble/hashes/blake3.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { encodeWav } from '@omni/audio';
import { speechError } from '../errors.ts';
import { collectStream, pureDecoder } from '../provider/collect.ts';
import type {
  ProviderCapabilities,
  SpeechEvent,
  SpeechProvider,
  SpeechRequest,
  SpokenWord,
  Synthesis,
  TranscribeRequest,
  Transcript,
  VoiceInfo,
  VoiceQuery,
} from '../provider/types.ts';
import { spellNumber } from '../text/numbers.ts';
import { endsClause, endsSentence, textWords } from '../text/tokens.ts';
import { type Prosody, renderPhones, type TimedPhone, type VoiceShape } from './formant.ts';
import { PHONE_WEIGHT, wordPhones, wordSeconds } from './phones.ts';
import { groupSpans, soundSpans } from './segment.ts';

export type FakeProviderOptions = {
  /** "exact" streams word timings; "none" streams audio only. Default "exact". */
  timing?: 'exact' | 'none';
  /** Default 24000. */
  sampleRate?: number;
  /** "silent" skips synthesis (same timings, silent samples) for fast tests. Default "formant". */
  audio?: 'formant' | 'silent';
  /** Default 7. */
  seed?: number;
  /** How the provider reports a narration word. Default: numbers as their spoken words. */
  wordText?: (word: string, lang: string) => string | readonly string[];
  /** Voice shapes by voice id. Other ids get a shape from a hash of the id. */
  voices?: Record<string, Partial<VoiceShape>>;
  /** Bytes per audio event. Default 32768. */
  chunkBytes?: number;
};

/** One word of a fake plan: what the provider reports, and when. */
export type FakeWord = SpokenWord & { phones: number };

export type FakePlan = {
  words: FakeWord[];
  phones: TimedPhone[];
  prosody: Prosody;
  duration: number;
};

const LEAD = 0.12;
const TAIL = 0.2;
const CAPABILITIES: ProviderCapabilities = { directions: false, maxTextBytes: 2000, speed: { min: 0.5, max: 2 } };

function hashUnit(text: string, salt: string): number {
  const bytes = blake3(utf8ToBytes(`${salt}\u0000${text}`), { dkLen: 4 });
  return (((bytes[0] ?? 0) << 24) | ((bytes[1] ?? 0) << 16) | ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0)) >>> 0;
}

/** The voice shape of a voice id: from the options, else from a hash of the id. */
export function fakeVoiceShape(voice: string, voices: FakeProviderOptions['voices'] = {}): VoiceShape {
  const given = voices[voice] ?? {};
  const h = hashUnit(voice, 'voice') / 2 ** 32;
  return { pitch: given.pitch ?? 100 + 120 * h, formants: given.formants ?? 0.92 + 0.2 * ((h * 7) % 1) };
}

/** How the fake reports a word by default: digits become spoken words, punctuation stays on the last one. */
export function defaultFakeWordText(word: string, lang: string): string[] {
  if (!/[0-9\u0660-\u0669\u06F0-\u06F9]/.test(word)) return [word];
  const m = /^(.*?)([.,;:!?\u060C\u061B\u061F\u2026"'\u2019)\]]*)$/u.exec(word);
  const core = m?.[1] ?? word;
  const tail = m?.[2] ?? '';
  const spoken = spellNumber(core, lang);
  if (spoken === null) return [word];
  const parts = spoken.split(' ');
  parts[parts.length - 1] = `${parts[parts.length - 1]}${tail}`;
  return parts;
}

/** Plan the fake speech of a text: provider words with exact times, timed phones and prosody. */
export function fakePlan(
  text: string,
  options: { lang?: string; speed?: number; wordText?: FakeProviderOptions['wordText'] } = {},
): FakePlan {
  const lang = options.lang ?? 'en';
  const speed = options.speed ?? 1;
  const reporter = options.wordText ?? defaultFakeWordText;
  const plain = text.replace(/\[[^\]]*\]/g, ' ');
  const words: FakeWord[] = [];
  const phones: TimedPhone[] = [];
  const sentences: Prosody['sentences'] = [];
  const wordStarts: number[] = [];
  let t = LEAD;
  let sentenceStart = t;
  const tokens = textWords(plain);
  tokens.forEach((token, ti) => {
    const reported = reporter(token.text, lang);
    const list = typeof reported === 'string' ? [reported] : [...reported];
    list.forEach((providerWord, k) => {
      const ph = wordPhones(providerWord);
      const seconds = wordSeconds(ph) / speed;
      const weights = ph.map((p) => PHONE_WEIGHT[p.kind]);
      const total = weights.reduce((a, b) => a + b, 0);
      const start = t;
      let at = t;
      ph.forEach((p, i) => {
        const d = (seconds * (weights[i] as number)) / total;
        const closure = p.kind === 'stop' && i > 0 ? Math.min(0.55, 0.03 / d) : 0;
        phones.push({ ...p, start: at, end: at + d, word: words.length, closure });
        at += d;
      });
      const end = start + seconds;
      wordStarts.push(start);
      words.push({ text: providerWord, start, end, phones: ph.length });
      t = end + Math.max(0.06, 0.07 / speed);
      const lastOfToken = k === list.length - 1;
      if (lastOfToken && endsSentence(token.text)) {
        t += 0.3 / speed;
        sentences.push({ start: sentenceStart, end, question: /[?\u061F]["'\u2019)]*$/u.test(token.text) });
        sentenceStart = t;
      } else if (lastOfToken && endsClause(token.text)) t += 0.16 / speed;
      if (lastOfToken && ti === tokens.length - 1 && !endsSentence(token.text)) {
        sentences.push({ start: sentenceStart, end, question: false });
      }
    });
  });
  const last = words[words.length - 1];
  const duration = last === undefined ? LEAD + TAIL : last.end + TAIL;
  return { words, phones, prosody: { sentences, wordStarts }, duration };
}

const encoder = new TextEncoder();

function refuse(code: string, message: string, status = 400) {
  return speechError('OMNI_SPEECH_REFUSED', `The fake provider refused the request (${status} ${code}): ${message}`, {
    details: { status, code, message },
  });
}

/** The fake provider. Every instance remembers the audio it made, so it can transcribe it. */
export function fakeProvider(options: FakeProviderOptions = {}): SpeechProvider & {
  /** The plan of a request, without synthesizing it. */
  plan(request: SpeechRequest): FakePlan;
} {
  const rate = options.sampleRate ?? 24_000;
  const seed = options.seed ?? 7;
  const timing = options.timing ?? 'exact';
  const chunkBytes = options.chunkBytes ?? 32_768;
  const made = new Map<string, { words: string[]; lang: string }>();

  const check = (request: SpeechRequest) => {
    if (typeof request.text !== 'string' || request.text.trim() === '') throw refuse('invalid_body', 'text is empty.');
    const bytes = encoder.encode(request.text).length;
    if (bytes > CAPABILITIES.maxTextBytes) {
      throw refuse('text_too_long', `text is ${bytes} bytes; the limit is ${CAPABILITIES.maxTextBytes}.`, 413);
    }
    const speed = request.speed ?? 1;
    if (!(speed >= CAPABILITIES.speed.min && speed <= CAPABILITIES.speed.max)) {
      throw refuse('invalid_body', `speed ${speed} is outside 0.5 to 2.`);
    }
  };

  const planOf = (request: SpeechRequest): FakePlan =>
    fakePlan(request.text, {
      lang: request.lang ?? 'en',
      speed: request.speed ?? 1,
      ...(options.wordText === undefined ? {} : { wordText: options.wordText }),
    });

  async function* stream(request: SpeechRequest): AsyncGenerator<SpeechEvent> {
    check(request);
    const lang = request.lang ?? 'en';
    const voice = request.voice ?? 'narrator';
    const plan = planOf(request);
    const key = `${voice}|${lang}|${request.speed ?? 1}|${request.text}`;
    const samples =
      options.audio === 'silent'
        ? new Float32Array(Math.round(plan.duration * rate))
        : renderPhones(
            plan.phones,
            plan.prosody,
            plan.duration,
            rate,
            fakeVoiceShape(voice, options.voices),
            seed,
            key,
          );
    const wav = encodeWav({ sampleRate: rate, channels: [samples] }, { format: 's16', seed });
    made.set(bytesToHex(blake3(wav)), { words: plan.words.map((w) => w.text), lang });
    const wantTimings = timing === 'exact' && request.wordTiming !== false;
    yield {
      type: 'meta',
      id: `fake_${bytesToHex(blake3(utf8ToBytes(key), { dkLen: 8 }))}`,
      model: request.model ?? 'fake',
      timing: wantTimings ? 'exact' : 'none',
      format: 'wav',
      mime: 'audio/wav',
      sampleRate: rate,
    };
    let sent = 0;
    for (let seq = 0, at = 0; at < wav.length; seq++, at += chunkBytes) {
      const end = Math.min(wav.length, at + chunkBytes);
      yield { type: 'audio', seq, mime: 'audio/wav', bytes: wav.slice(at, end) };
      if (wantTimings) {
        // Words whose audio has fully arrived (44-byte header, 2 bytes per sample); all of them with the last chunk.
        const upTo = end >= wav.length ? Number.POSITIVE_INFINITY : (end - 44) / 2 / rate;
        let ready = sent;
        while (ready < plan.words.length && (plan.words[ready] as FakeWord).end <= upTo) ready++;
        if (ready > sent) {
          yield {
            type: 'words',
            words: plan.words.slice(sent, ready).map(({ text, start, end: e }) => ({ text, start, end: e })),
          };
          sent = ready;
        }
      }
    }
    yield { type: 'done', durationMs: Math.round(plan.duration * 1000), charged: 0 };
  }

  async function transcribe(request: TranscribeRequest): Promise<Transcript> {
    const entry = made.get(bytesToHex(blake3(request.audio)));
    if (entry === undefined) {
      throw refuse('audio_invalid', 'the fake provider can only transcribe audio it made.');
    }
    const decoded = await pureDecoder(request.audio, { format: 'wav', mime: request.mime, sampleRate: rate });
    const samples = decoded.channels[0] ?? new Float32Array(0);
    const spans = groupSpans(soundSpans(samples, decoded.sampleRate), entry.words.length);
    const words = entry.words.map((text, i) => ({ text, start: spans[i]?.start ?? 0, end: spans[i]?.end ?? 0 }));
    return {
      text: entry.words.join(' '),
      language: (request.lang ?? entry.lang).split('-')[0] as string,
      durationMs: Math.round((samples.length / decoded.sampleRate) * 1000),
      words,
    };
  }

  return {
    id: 'fake',
    capabilities: CAPABILITIES,
    stream,
    synthesize: (request: SpeechRequest): Promise<Synthesis> => collectStream(stream(request)),
    transcribe,
    voices: async (query: VoiceQuery = {}): Promise<VoiceInfo[]> => {
      // Every id is a voice (its shape comes from a hash); these are the named ones.
      const ids = ['narrator', ...Object.keys(options.voices ?? {}).filter((id) => id !== 'narrator')];
      const search = query.search?.toLowerCase();
      const list = ids
        .filter((id) => search === undefined || id.toLowerCase().includes(search))
        .map((id) => ({
          id,
          name: id,
          languages: ['en', 'fr', 'ar'],
          ...(id === 'narrator' ? { default: true } : {}),
        }));
      return query.limit === undefined ? list : list.slice(0, Math.max(0, query.limit));
    },
    plan: planOf,
  };
}
