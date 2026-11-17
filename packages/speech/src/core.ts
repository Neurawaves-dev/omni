/**
 * @omni/speech/core: the browser-safe half of @omni/speech, for live mode
 * (T21). Cue scripts (parse, plan, print), narration words and sentence
 * ends, normalization, alignment, cue resolution, the spoken-text guard, the
 * provider interface with its event-stream helpers, and the fake provider.
 *
 * Unlike the main entry it registers nothing and does not load @omni/text
 * (the `captions` node), so a page that only needs timings stays small. It
 * imports no Node module (Biome checks src/).
 */
export {
  ALIGN_COSTS,
  type AlignedWord,
  type Alignment,
  alignParts,
  alignWords,
  isNear,
  sanitizeTimes,
  type TimedWord,
  type WordSource,
} from './align/align.ts';
export { firedBetween, type ResolvedTimed, resolveTimed, type WordTime } from './align/resolve.ts';
export { SPEECH_ERRORS, type SpeechErrorCode, speechError } from './errors.ts';
export {
  defaultFakeWordText,
  type FakePlan,
  type FakeProviderOptions,
  type FakeWord,
  fakePlan,
  fakeProvider,
  fakeVoiceShape,
} from './fake/fake-provider.ts';
export {
  assertSpeakable,
  blockedError,
  type GuardCategory,
  type GuardIssue,
  type GuardOptions,
  guardText,
} from './guard/guard.ts';
export { DEFAULT_SNAP_TOLERANCE_MS, type SnapOptions, snapToOnsets, snapWords } from './narrate/snap.ts';
export { type EdgeOptions, pairEdges, type SpeechEdges, speechEdges } from './onsets/onsets.ts';
export { collectStream, decodePcm16, joinAudio, pureDecoder, repairWav, toMono } from './provider/collect.ts';
export { decodeBase64 } from './provider/neurawaves-events.ts';
export { parseSse, type SseEvent, streamChunks } from './provider/sse.ts';
export type * from './provider/types.ts';
export * from './script/ast.ts';
export { MAX_OFFSET, MAX_PAUSE, MIN_SECONDS, type ParseResult, parseScript, tryParseScript } from './script/parse.ts';
export {
  findTimed,
  type PlanDirection,
  type PlanSegment,
  type PlanTimed,
  type PlanWord,
  planScript,
  type SpeechPlan,
} from './script/plan.ts';
export { printArg, printScript } from './script/print.ts';
export { foldText, normalizeText, normalizeToken } from './text/normalize.ts';
export { AR_MONTHS, spellArabicNumbers, spokenText } from './text/spoken-ar.ts';
export {
  endsClause,
  endsSentence,
  isWordToken,
  splitTokens,
  type TextWord,
  type Token,
  textWords,
} from './text/tokens.ts';
