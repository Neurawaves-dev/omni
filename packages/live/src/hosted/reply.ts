/**
 * The hosted engine's bookkeeping: a turn (the viewer's words and the
 * replies that answer them), a reply (one chat-completions response: its
 * spoken text, its cues, and its alignment to the heard transcript), and a
 * transcript segment (one text stream from the platform). Browser-safe.
 */
import type { TurnMetrics } from '../engine/types.ts';
import type { TimerHandle } from '../time.ts';
import { PacedAlignment, type PacedAlignmentOptions } from './align.ts';
import type { StrippedCue } from './strip.ts';

export type ReplyStatus =
  /** Text arrived, not heard yet. */
  | 'waiting'
  /** Its transcript is coming in. */
  | 'speaking'
  /** Its transcript closed before its end: interrupted, or continued in another segment. */
  | 'short'
  | 'heard'
  | 'interrupted'
  /** Never spoken (a retried or abandoned call). */
  | 'superseded';

export type HostedCue = StrippedCue & {
  reply: Reply;
  /** Position among the turn's cues, in order of arrival (the reply's own index is `index`). */
  turnIndex: number;
  status: 'pending' | 'scheduled' | 'waiting-asset' | 'done';
  timer: TimerHandle | null;
  /** Session time it belongs to, once its word is heard. */
  time: number | null;
  /** A cue of a lesson plan (T21d): why it fired, shown as the event's `reason`. */
  note?: string;
  /** A cue of a lesson plan: the word it is anchored to over the turn's narration (-1: none). */
  word?: number;
};

export class Reply {
  readonly id: string;
  readonly turn: HostedTurn;
  readonly align: PacedAlignment;
  text = '';
  /** The endpoint finished the reply: its text is final. */
  complete = false;
  readonly cues: HostedCue[] = [];
  status: ReplyStatus = 'waiting';
  /** Open transcript segments bound to it. */
  readonly segments = new Set<string>();

  constructor(id: string, turn: HostedTurn, options: PacedAlignmentOptions) {
    this.id = id;
    this.turn = turn;
    this.align = new PacedAlignment(options);
  }

  get done(): boolean {
    return this.status === 'heard' || this.status === 'interrupted' || this.status === 'superseded';
  }

  /** Words heard: all of them once heard, else up to the last reached. */
  get heardWords(): number {
    if (this.status === 'heard') return this.align.spokenWords.length;
    if (this.status === 'superseded') return 0;
    return this.align.reached + 1;
  }
}

export class HostedTurn {
  readonly id: number;
  text: string;
  inputAt: number;
  readonly replies: Reply[] = [];
  /** Cues received for the turn. */
  cues = 0;
  /** The platform showed work for this turn (a state change or a reply). */
  active = false;
  ended = false;
  firstText: number | null = null;
  firstAudio: number | null = null;
  readonly errors: number[] = [];
  dropped = 0;
  cancelled = 0;
  interrupted = false;
  interruptedAt: number | null = null;
  readonly startUsd: number;
  readonly done: Promise<TurnMetrics>;
  resolve!: (m: TurnMetrics) => void;

  constructor(id: number, text: string, inputAt: number, startUsd: number) {
    this.id = id;
    this.text = text;
    this.inputAt = inputAt;
    this.startUsd = startUsd;
    this.done = new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  /** Index over the turn's narration of a reply's first word. */
  firstWord(reply: Reply): number {
    let n = 0;
    for (const r of this.replies) {
      if (r === reply) return n;
      n += r.heardWords;
    }
    return n;
  }

  /** The narration heard so far. */
  heardText(): string {
    return this.replies
      .map((r) => r.align.heard.trim())
      .filter((t) => t !== '')
      .join(' ');
  }
}

/** One transcript text stream (or several with the same segment id). */
export type Segment = {
  id: string;
  reply: Reply | null;
  /** Deltas that arrived before the segment could be bound to a reply. */
  buffered: { delta: string; at: number }[];
  open: boolean;
  /** The segment's text so far, and the current stream's (a re-sent segment repeats what was already heard). */
  text: string;
  stream: string;
};
