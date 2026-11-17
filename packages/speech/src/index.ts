/**
 * @omni/speech: narration whose cues fire on spoken words. Cue scripts
 * (parse, print, plan), token normalization for English, French and Arabic,
 * Needleman-Wunsch alignment of narration to provider words, cue resolution
 * to core word anchors, the voice provider interface with a fake provider,
 * re-voicing with a validator, captions (SRT, VTT, ASS and a `captions` node
 * drawn by @omni/text) and the spoken-text guard.
 *
 * Importing this module registers the `captions` node type in @omni/core's
 * default registry (and, through @omni/text, the `text` node and its drawer),
 * and adds this module to @omni/render's worker modules for parallel renders.
 * The Neurawaves adapter and ffmpeg decoding are in @omni/speech/node.
 */
import { registerNodeType } from '@omni/core';
import { registerWorkerModule } from '@omni/render';
import '@omni/text';
import { CAPTIONS_NODE_TYPE } from './captions/node.ts';

registerNodeType(CAPTIONS_NODE_TYPE);
registerWorkerModule(import.meta.url);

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
export {
  buildCaptions,
  CAPTION_LIMITS,
  type Caption,
  type CaptionFormat,
  type CaptionLine,
  type CaptionOptions,
  type CaptionRun,
  type CaptionWord,
} from './captions/build.ts';
export {
  type AssStyle,
  assTimestamp,
  type KaraokeOptions,
  timestamp,
  toAss,
  toSrt,
  toVtt,
} from './captions/formats.ts';
export {
  CAPTION_MODES,
  CAPTIONS_NODE_TYPE,
  CAPTIONS_PROPS,
  type CaptionData,
  type CaptionMode,
  type CaptionRunData,
  type CaptionsInput,
  captionData,
  captions,
} from './captions/node.ts';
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
export type { Prosody, TimedPhone, VoiceShape } from './fake/formant.ts';
export {
  assertSpeakable,
  blockedError,
  type GuardCategory,
  type GuardIssue,
  type GuardOptions,
  guardText,
} from './guard/guard.ts';
export { DEFAULT_GUARD_LISTS, GUARD_LANGUAGES, type GuardLists } from './guard/lists.ts';
export { chunkText, planChunks, type SpeechChunk } from './narrate/chunks.ts';
export { guardScript, type NarrateOptions, narrate } from './narrate/narrate.ts';
export {
  type AnchorOptions,
  cueAnchor,
  NARRATION_VERSION,
  type NarrationData,
  type NarrationRequest,
  type NarrationResult,
  type NarrationTimed,
  type NarrationWord,
  narrationAnchors,
  narrationData,
  parseNarrationData,
  type VoiceClipOptions,
  voiceAnchors,
  voiceClip,
} from './narrate/result.ts';
export { DEFAULT_SNAP_TOLERANCE_MS, type SnapOptions, snapToOnsets, snapWords } from './narrate/snap.ts';
export { type EdgeOptions, pairEdges, type SpeechEdges, speechEdges } from './onsets/onsets.ts';
export { collectStream, decodePcm16, joinAudio, pureDecoder, repairWav, toMono } from './provider/collect.ts';
export { decodeBase64, neurawavesEvents, refusedError } from './provider/neurawaves-events.ts';
export { parseSse, type SseEvent, streamChunks } from './provider/sse.ts';
export type * from './provider/types.ts';
export {
  checkRevoice,
  cueTokens,
  fakeTranslator,
  type RevoiceOptions,
  type RevoiceResult,
  revoice,
  revoiceProblem,
  type TranslateRequest,
  type Translator,
} from './revoice/revoice.ts';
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
export { excerptAt, type Position, positionOf, scriptError } from './script/position.ts';
export { printArg, printScript } from './script/print.ts';
export { foldText, normalizeText, normalizeToken } from './text/normalize.ts';
export {
  asciiDigits,
  NUMBER_LANGUAGES,
  type NumberLanguage,
  numberLanguage,
  primaryLanguage,
  spellNumber,
  spellSymbol,
} from './text/numbers.ts';
export { cardinalAr } from './text/numbers-ar.ts';
export { cardinalEn, ordinalEn, yearEn } from './text/numbers-en.ts';
export { cardinalFr, ordinalFr } from './text/numbers-fr.ts';
export { graphemeCount, graphemes, isRtlLanguage, textDirection } from './text/script-info.ts';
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
