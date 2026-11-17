/**
 * Recorded real speech (test/fixtures/recorded, T7b): a provider that replays
 * it with no network, and the cue error of a narration measured with the
 * onset clock (onsets.ts). Each fixture holds, per request, the text sent,
 * the encoded audio as received (no tags), the words the provider timed and
 * a transcription of the same audio.
 */
import { readFileSync } from 'node:fs';
import type { NarrationResult } from '../src/narrate/result.ts';
import { type EdgeOptions, pairEdges, speechEdges } from '../src/onsets/onsets.ts';
import type { MetaEvent, SpeechProvider, SpokenWord, Synthesis, Transcript } from '../src/provider/types.ts';
import { endsClause, endsSentence } from '../src/text/tokens.ts';

export type RecordedRequest = {
  text: string;
  model: string;
  format: MetaEvent['format'];
  mime: string;
  sampleRate: number;
  audio: string;
  audioSha256: string;
  durationMs: number | null;
  words: SpokenWord[];
  transcript: { text: string; words: SpokenWord[] } | null;
};

export type RecordedFixture = {
  about: string;
  recorded: string;
  lang: string;
  speed: number;
  script: string;
  requests: RecordedRequest[];
};

const DIR = new URL('./fixtures/recorded/', import.meta.url);

/** Every recorded fixture name. */
export const RECORDED = [
  'narration-en',
  'narration-ar',
  'corpus-en',
  'corpus-ar',
  'numbers-en',
  'numbers-ar',
  'numbers-cues-ar',
  'directions-plain',
  'directions-warmly',
  'directions-whispers',
  'directions-excited',
] as const;

export function loadRecorded(name: (typeof RECORDED)[number]): RecordedFixture {
  return JSON.parse(readFileSync(new URL(`${name}.json`, DIR), 'utf8')) as RecordedFixture;
}

export function recordedAudio(request: RecordedRequest): Uint8Array {
  return new Uint8Array(readFileSync(new URL(request.audio, DIR)));
}

/**
 * A provider that answers the fixture's requests in order with their
 * recorded audio and words. A request whose text differs from the recording
 * fails the test. With `wordTiming: false` it gives no words, and
 * `transcribe` answers with the recorded transcription.
 */
export function replayProvider(fixture: RecordedFixture): SpeechProvider & { calls: string[] } {
  let next = 0;
  let last: RecordedRequest | undefined;
  const calls: string[] = [];
  const synthesize = async (request: { text: string; wordTiming?: boolean }): Promise<Synthesis> => {
    const r = fixture.requests[next++];
    if (r === undefined || r.text !== request.text) {
      throw new Error(
        `replay: request ${next - 1} is ${JSON.stringify(request.text)}, recorded ${JSON.stringify(r?.text)}`,
      );
    }
    calls.push(request.text);
    last = r;
    const timed = request.wordTiming !== false;
    return {
      meta: {
        type: 'meta',
        id: `recorded-${next - 1}`,
        model: r.model,
        timing: timed ? 'exact' : 'none',
        format: r.format,
        mime: r.mime,
        sampleRate: r.sampleRate,
      },
      bytes: recordedAudio(r),
      words: timed ? r.words.map((w) => ({ ...w })) : [],
      ...(r.durationMs === null ? {} : { durationMs: r.durationMs }),
    };
  };
  return {
    id: 'recorded',
    capabilities: { directions: true, maxTextBytes: 2000, speed: { min: 0.5, max: 2 } },
    calls,
    synthesize,
    stream: () => {
      throw new Error('replay: use synthesize');
    },
    async transcribe(): Promise<Transcript> {
      if (last?.transcript == null) throw new Error('replay: no recorded transcription');
      return { text: last.transcript.text, words: last.transcript.words.map((w) => ({ ...w })) };
    },
  };
}

export type ClockRow = { word: number; text: string; start: number; onset: number; error: number };

/**
 * Words of a narration that follow a silence the text implies (the first
 * word of a request, or one after sentence or clause punctuation), paired
 * with the onsets in its audio. `error` is the word's start minus its onset.
 * `edgeOptions` tunes the detector, to measure with a clock other than the one
 * `snapToOnsets` used.
 */
export function onsetClock(n: NarrationResult, edgeOptions: EdgeOptions = {}): ClockRow[] {
  const samples = n.audio.channels[0] ?? new Float32Array(0);
  const edges = speechEdges(samples, n.audio.sampleRate, edgeOptions);
  const firsts = new Set(n.requests.map((r) => r.firstWord));
  const candidates = n.words
    .map((w, i) => ({ w, i }))
    .filter(
      ({ i }) =>
        firsts.has(i) ||
        (i > 0 && (endsSentence(n.words[i - 1]?.text ?? '') || endsClause(n.words[i - 1]?.text ?? ''))),
    );
  const paired = pairEdges(
    candidates.map((c) => c.w.start),
    edges.onsets,
    { within: 2, skip: 1 },
  );
  const rows: ClockRow[] = [];
  candidates.forEach(({ w, i }, k) => {
    const onset = paired[k];
    if (onset === null || onset === undefined) return;
    rows.push({ word: i, text: w.text, start: w.start, onset, error: w.start - onset });
  });
  return rows;
}

/** Cue error against the onset clock: cues that fire at the start of a word the clock sees. */
export function cueClock(n: NarrationResult, edgeOptions: EdgeOptions = {}): (ClockRow & { cue: string })[] {
  const rows = new Map(onsetClock(n, edgeOptions).map((r) => [r.word, r]));
  return n.cues.flatMap((c) => {
    const row = rows.get(c.word);
    if (row === undefined || c.edge !== 'start' || c.offset !== 0) return [];
    return [{ ...row, cue: c.id, start: c.start, error: c.start - row.onset }];
  });
}

/** p50, p95 and max of |errors| and the mean signed error, in ms. */
export function errorStats(errors: readonly number[]): {
  n: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
} {
  const abs = errors.map((e) => Math.abs(e)).sort((a, b) => a - b);
  const at = (q: number) => abs[Math.min(abs.length - 1, Math.max(0, Math.ceil(q * abs.length) - 1))] ?? Number.NaN;
  const ms = (s: number) => Math.round(s * 1000);
  return {
    n: errors.length,
    meanMs: ms(errors.reduce((a, b) => a + b, 0) / Math.max(1, errors.length)),
    p50Ms: ms(at(0.5)),
    p95Ms: ms(at(0.95)),
    maxMs: ms(abs[abs.length - 1] ?? Number.NaN),
  };
}
