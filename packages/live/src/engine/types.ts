/**
 * The LiveEngine interface (R15.7): one surface for every engine that runs a
 * live lesson. The Omni engine (omniEngine) runs its own cascade and fires
 * cues from speech word timings; a hosted engine (T21b) lets a voice-agent
 * platform run the call and fires cues when the platform's playback-paced
 * transcript reaches each cue's word. Both emit the same events, so the
 * page, the recorder and the metrics never care which one runs.
 *
 * Times in events are session seconds: 0 is when start() resolved, and the
 * clock is the audio being heard.
 */
import type { OmniError } from '@omni/core';

export type LiveState =
  /** Started, waiting for the viewer. */
  | 'idle'
  /** The viewer is speaking (voice detected). */
  | 'listening'
  /** Waiting for the model or for the first sentence's speech. */
  | 'thinking'
  | 'speaking'
  /** Narration holds at a sentence boundary until a cue's asset is ready (R15.2). */
  | 'holding'
  | 'disposed';

export type TranscriptEvent = {
  turn: number;
  role: 'user' | 'assistant';
  /**
   * user: what the viewer typed or said. assistant: the narration heard so
   * far, without cues, growing one sentence at a time as each starts to play;
   * when interrupted, only the words that were heard.
   */
  text: string;
  final: boolean;
};

export type CueStatus =
  /** Applied to the scene. */
  | 'fired'
  /** Not applied: an unknown verb, bad arguments, or an asset that failed (see `reason`). */
  | 'dropped'
  /** Queued when the viewer interrupted, so never applied. */
  | 'cancelled';

export type CueEvent = {
  turn: number;
  /** Position among the turn's cues, in script order. */
  index: number;
  verb: string;
  args: string[];
  /** Session time the cue belongs to: its word's start (or end, with @end) plus its offset. */
  time: number;
  /** Session time it was applied (or dropped or cancelled). */
  at: number;
  /** at - time, in seconds: how late the cue fired. */
  error: number;
  /** The word it is anchored to, counted over the turn's narration, or -1. */
  word: number;
  status: CueStatus;
  reason?: string;
};

export type StateEvent = { state: LiveState; previous: LiveState; turn: number };

export type CueStats = {
  fired: number;
  dropped: number;
  cancelled: number;
  /** Fire errors of fired cues, in milliseconds, in order. */
  errorsMs: number[];
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
};

/** Per-turn numbers (R15.6). */
export type TurnMetrics = {
  turn: number;
  engine: string;
  /** Seconds from the end of the viewer's input to the first audio heard, or null when none played. */
  firstAudio: number | null;
  /** Seconds from the end of the viewer's input to the model's first text. */
  firstText: number | null;
  sentences: number;
  words: number;
  cues: CueStats;
  /** Sentences whose speech arrived after the previous one had finished playing (a gap). */
  underruns: number;
  /** Sentence boundaries where narration held past the readiness wait. */
  holds: number;
  /** Seconds spent waiting for assets at sentence boundaries, up to the readiness wait each. */
  waited: number;
  /** Seconds held beyond the readiness wait. */
  held: number;
  /** Speech requests made, and the most sentences requested ahead of the one playing. */
  speechRequests: number;
  maxLookahead: number;
  interrupted: boolean;
  /** The word being heard when the viewer interrupted, counted over the turn's narration. */
  interruptedAt: number | null;
  /** Model cost in dollars, when the provider reports usage. */
  modelUsd: number;
};

export type InterruptInfo = {
  turn: number;
  /** The word being heard, counted over the turn's narration (-1 before the first word). */
  interruptedAt: number;
  /** The narration heard up to and including that word. */
  heard: string;
  /** Session time of the interruption. */
  at: number;
  /** Session time the speech is silent (at + the fade). */
  silentAt: number;
};

export type LiveEvents = {
  transcript: TranscriptEvent;
  cue: CueEvent;
  state: StateEvent;
  metrics: TurnMetrics;
  error: { turn: number; error: OmniError };
  interrupt: InterruptInfo;
  /** A client tool the hosted engine ran for the agent (the Omni engine has none). */
  tool: ToolEvent;
};

export type ToolEvent = {
  turn: number;
  /** The platform's call id. */
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** UTF-8 bytes of the result message sent back, at most 64 KB. */
  bytes: number;
  /** The result was cut to fit, or replaced by an error because it did not. */
  truncated: boolean;
  error?: string;
};

export type LiveListener<K extends keyof LiveEvents> = (event: LiveEvents[K]) => void;

/** What every live engine offers. */
export interface LiveEngine {
  /** "omni" for the Omni cascade; hosted engines name themselves. */
  readonly kind: string;
  readonly state: LiveState;
  /** Session seconds now, on the audio clock. */
  readonly time: number;
  /** Fix the session clock and start listening (voice detection, when configured). */
  start(): Promise<void>;
  /**
   * Send the viewer's words. If the engine is speaking, it is interrupted
   * first. Resolves with the turn's metrics when the turn ends, finished or
   * interrupted.
   */
  sendText(text: string): Promise<TurnMetrics>;
  /** Barge-in: fade speech out, cancel queued speech and cues, keep the scene. Null when nothing was playing. */
  interrupt(): InterruptInfo | null;
  dispose(): Promise<void>;
  on<K extends keyof LiveEvents>(event: K, listener: LiveListener<K>): () => void;
}
