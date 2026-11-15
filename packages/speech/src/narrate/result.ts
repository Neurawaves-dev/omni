/**
 * A narration: the synthesized audio plus everything timed in it, words,
 * cues and markers, in seconds from the start of the audio. `NarrationData`
 * is the JSON part that `omni voice` writes next to the WAV, so a scene can
 * read the timings without calling a provider again. Helpers turn it into
 * core anchors and an @omni/audio voice clip. Browser-safe.
 */
import type { AudioData, AudioGraph, VoiceNode } from '@omni/audio';
import { type Anchor, type Composition, closest, type JsonObject, type TimeRef } from '@omni/core';
import type { WordSource } from '../align/align.ts';
import type { ResolvedTimed } from '../align/resolve.ts';
import { speechError } from '../errors.ts';

export const NARRATION_VERSION = 1;

export type NarrationWord = {
  /** Display text, with the punctuation next to it. */
  text: string;
  start: number;
  end: number;
  speaker: string | null;
  /** How its time was found: exact or near match, paired with a different provider word, or interpolated. */
  source: WordSource;
};

/** A resolved cue or marker. `ref` is the text of the word it fires on ("" when none). */
export type NarrationTimed = ResolvedTimed & { ref: string };

/** One provider request of a narration, placed on its timeline. */
export type NarrationRequest = {
  text: string;
  speaker: string | null;
  voice: string | null;
  /** Seconds from the start of the narration audio. */
  start: number;
  duration: number;
  /** The words it spoke: [firstWord, endWord). */
  firstWord: number;
  endWord: number;
  timing: 'exact' | 'transcribed';
  /** The provider's request id, and the credits it reported. */
  id: string;
  charged: number | null;
};

export type NarrationData = {
  version: typeof NARRATION_VERSION;
  /** The cue script, printed canonically. */
  script: string;
  lang: string;
  provider: string;
  model: string | null;
  voice: string | null;
  voices: Record<string, string>;
  speed: number;
  /** "exact": every request returned word timings; "transcribed": some came from transcribing the audio. */
  timing: 'exact' | 'transcribed';
  sampleRate: number;
  /** Seconds. */
  duration: number;
  words: NarrationWord[];
  cues: NarrationTimed[];
  marks: NarrationTimed[];
  /** The provider requests, in order. */
  requests: NarrationRequest[];
  alignment: { words: number; matched: number; ratio: number };
  /** SHA-256 of the WAV file, when written by @omni/speech/node. */
  sha256?: string;
};

export type NarrationResult = NarrationData & { audio: AudioData };

/** The JSON part of a narration. */
export function narrationData(result: NarrationResult | NarrationData): NarrationData {
  const { audio: _audio, ...data } = result as NarrationResult;
  return JSON.parse(JSON.stringify(data)) as NarrationData;
}

const bad = (message: string, path?: string) =>
  speechError('OMNI_SPEECH_BAD_NARRATION', message, path === undefined ? {} : { path });

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Check narration JSON (for example read from a file) and return it typed. */
export function parseNarrationData(value: unknown): NarrationData {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw bad('Narration data is not an object.');
  const d = value as Record<string, unknown>;
  if (d.version !== NARRATION_VERSION) {
    throw bad(
      `Narration data has version ${JSON.stringify(d.version)}; this package reads ${NARRATION_VERSION}.`,
      'version',
    );
  }
  for (const key of ['script', 'lang', 'provider'] as const) {
    if (typeof d[key] !== 'string') throw bad(`${key} must be a string.`, key);
  }
  if (!isTime(d.duration) || !isTime(d.sampleRate)) throw bad('duration and sampleRate must be numbers.', 'duration');
  for (const key of ['words', 'cues', 'marks', 'requests'] as const) {
    if (!Array.isArray(d[key])) throw bad(`${key} must be a list.`, key);
  }
  (d.words as unknown[]).forEach((w, i) => {
    const word = w as Record<string, unknown>;
    if (typeof word?.text !== 'string' || !isTime(word.start) || !isTime(word.end) || word.end < word.start) {
      throw bad('A word must be { text, start, end } with 0 <= start <= end.', `words[${i}]`);
    }
  });
  for (const key of ['cues', 'marks'] as const) {
    (d[key] as unknown[]).forEach((c, i) => {
      const cue = c as Record<string, unknown>;
      if (typeof cue?.id !== 'string' || !isTime(cue.start) || !isTime(cue.end) || cue.end < cue.start) {
        throw bad('A cue must have an id and 0 <= start <= end.', `${key}[${i}]`);
      }
    });
  }
  return value as NarrationData;
}

export type AnchorOptions = {
  /** Composition time where the voice clip starts. Default 0. */
  start?: number;
  /** Prepended to every anchor id, for several narrations in one composition. Default "". */
  prefix?: string;
};

/**
 * Core anchors for a narration, in composition time: `word-<i>` for every
 * word (kind "word"), `cue-<i>` for every cue (kind "word", its ref the word
 * it fires on), and each marker by its name (kind "marker").
 */
export function narrationAnchors(n: NarrationData, options: AnchorOptions = {}): Record<string, Anchor> {
  const start = options.start ?? 0;
  const prefix = options.prefix ?? '';
  if (!Number.isFinite(start))
    throw speechError('OMNI_SPEECH_BAD_OPTIONS', 'start must be a finite number of seconds.');
  const anchors: Record<string, Anchor> = {};
  const add = (anchor: Anchor) => {
    if (anchor.id in anchors) {
      throw speechError(
        'OMNI_SPEECH_BAD_OPTIONS',
        `Anchor id "${anchor.id}" is used twice; rename the marker or set a prefix.`,
      );
    }
    anchors[anchor.id] = anchor;
  };
  n.words.forEach((w, i) => {
    add({ id: `${prefix}word-${i}`, kind: 'word', ref: w.text, time: start + w.start, end: start + w.end });
  });
  for (const c of n.cues)
    add({ id: `${prefix}${c.id}`, kind: 'word', ref: c.ref, time: start + c.start, end: start + c.end });
  for (const m of n.marks) {
    add({ id: `${prefix}${m.id}`, kind: 'marker', ref: m.id, time: start + m.start, end: start + m.end });
  }
  return anchors;
}

/** The anchor id of a cue by verb and target (its first argument), counting repeats from 0. */
export function cueAnchor(
  n: Pick<NarrationData, 'cues'>,
  verb: string,
  target?: string,
  options: { occurrence?: number; prefix?: string } = {},
): string {
  let seen = 0;
  for (const c of n.cues) {
    if (c.verb !== verb || (target !== undefined && c.args[0] !== target)) continue;
    if (seen++ === (options.occurrence ?? 0)) return `${options.prefix ?? ''}${c.id}`;
  }
  const known = n.cues.map((c) => (c.args[0] === undefined ? c.verb : `${c.verb} ${c.args[0]}`));
  const wanted = target === undefined ? verb : `${verb} ${target}`;
  const near = closest(wanted, known);
  throw speechError(
    'OMNI_SPEECH_BAD_OPTIONS',
    `No cue {${wanted}}${options.occurrence ? ` (occurrence ${options.occurrence})` : ''} in the narration.${near === undefined ? '' : ` Did you mean {${near}}?`}`,
    { details: { cues: known } },
  );
}

export type VoiceClipOptions = {
  id: string;
  /** Id of the audio asset holding the narration WAV. */
  asset: string;
  /** Composition time where the clip starts. Default 0. */
  start?: TimeRef;
  gain?: VoiceNode['gain'];
  pan?: VoiceNode['pan'];
  fadeIn?: number;
  fadeOut?: number;
};

/** An @omni/audio voice node for a narration, carrying its words and, in meta.speech, its script and cues. */
export function voiceClip(n: NarrationData, options: VoiceClipOptions): VoiceNode {
  const speaker = n.words.find((w) => w.speaker !== null)?.speaker;
  const speech: JsonObject = {
    script: n.script,
    lang: n.lang,
    provider: n.provider,
    cues: JSON.parse(JSON.stringify(n.cues)),
    marks: JSON.parse(JSON.stringify(n.marks)),
  };
  return {
    kind: 'voice',
    id: options.id,
    asset: options.asset,
    ...(options.start === undefined ? {} : { start: options.start }),
    ...(options.gain === undefined ? {} : { gain: options.gain }),
    ...(options.pan === undefined ? {} : { pan: options.pan }),
    ...(options.fadeIn === undefined ? {} : { fadeIn: options.fadeIn }),
    ...(options.fadeOut === undefined ? {} : { fadeOut: options.fadeOut }),
    text: n.words.map((w) => w.text).join(' '),
    ...(speaker === undefined || speaker === null ? {} : { speaker }),
    words: n.words.map(({ text, start, end }) => ({ text, start, end })),
    meta: { speech },
  };
}

/**
 * Anchors from the voice clips of an audio graph (or a composition's): every
 * voice node with `words` gives `<prefix>word-<i>`, and its `meta.speech`
 * cues and markers (from voiceClip) give `<prefix>cue-<i>` and their names.
 * The prefix defaults to the node id and a dot ("narration.word-3"). The
 * clip's `start` must be a number of seconds.
 */
export function voiceAnchors(
  source: AudioGraph | Composition,
  options: { prefix?: (nodeId: string) => string } = {},
): Record<string, Anchor> {
  const graph = ('irVersion' in source ? source.audio : source) as Partial<AudioGraph>;
  const out: Record<string, Anchor> = {};
  for (const node of Object.values(graph.nodes ?? {})) {
    if (node.kind !== 'voice' || node.words === undefined) continue;
    const start = node.start ?? 0;
    if (typeof start !== 'number') {
      throw speechError(
        'OMNI_SPEECH_BAD_OPTIONS',
        `Voice node "${node.id}" starts at an anchor; give it a number of seconds to derive word anchors.`,
        { path: `audio.nodes.${node.id}.start` },
      );
    }
    const offset = node.offset ?? 0;
    const prefix = options.prefix?.(node.id) ?? `${node.id}.`;
    const speech = (node.meta?.speech ?? {}) as { cues?: NarrationTimed[]; marks?: NarrationTimed[] };
    const data = {
      words: node.words.map((w) => ({ ...w, speaker: null, source: 'exact' as const })),
      cues: speech.cues ?? [],
      marks: speech.marks ?? [],
      requests: [],
    } as unknown as NarrationData;
    Object.assign(out, narrationAnchors(data, { start: start - offset, prefix }));
  }
  return out;
}
