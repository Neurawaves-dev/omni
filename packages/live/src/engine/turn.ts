/** The state of one turn of the Omni engine: its units, speech, schedule and pending cues. */
import type { AudioData } from '@omni/audio';
import type { PlayHandle } from '@omni/player';
import type { CueStream, CueUnit, UnitCue } from '../stream/cue-stream.ts';
import type { TimerHandle } from '../time.ts';
import type { UnitSpeech } from './speak.ts';
import type { TurnMetrics } from './types.ts';

export type Slot = {
  unit: CueUnit;
  requested: boolean;
  speech: 'none' | 'pending' | 'ready' | 'failed';
  result?: UnitSpeech;
  /** Asset ids its cues need. */
  assets: Set<string>;
  /** Context time the unit was due to start while waiting for an asset. */
  boundary?: number;
  /** True once counted as a hold. */
  held?: boolean;
  /** Context time it starts and ends, once scheduled. */
  start?: number;
  end?: number;
  handle?: PlayHandle;
  /** Not spoken: blocked by the guard, or speech failed. */
  skipped?: boolean;
};

export type PendingCue = {
  slot: Slot;
  cue: UnitCue;
  /** Context time it fires, and the context time a span ends. */
  due: number;
  end: number;
  /** Why it will be dropped instead of fired, when known in advance. */
  drop?: string;
};

/** A word of a recorded segment, in session seconds. */
export type SegmentWord = { text: string; start: number; end: number };

export type Segment = {
  turn: number;
  start: number;
  audio: AudioData;
  cut: number | null;
  fade: number;
  /** The words spoken in it, for captions of a recorded session. */
  words?: SegmentWord[];
};

export class Turn {
  readonly id: number;
  readonly text: string;
  readonly group: string;
  readonly controller = new AbortController();
  readonly stream: CueStream;
  /** Session time of the end of the viewer's input. */
  readonly inputAt: number;
  readonly slots: Slot[] = [];
  readonly pending: PendingCue[] = [];
  readonly timers = new Set<TimerHandle>();
  readonly errors: number[] = [];
  streamDone = false;
  scheduled = 0;
  /** Context time the next unit may start (end of the last one plus its pause), null before the first. */
  cursor: number | null = null;
  ended = false;
  firstText: number | null = null;
  firstAudio: number | null = null;
  started = 0;
  cueTimer: TimerHandle | null = null;
  readonly metrics: Omit<TurnMetrics, 'cues' | 'firstAudio' | 'firstText' | 'turn' | 'engine'> = {
    sentences: 0,
    words: 0,
    underruns: 0,
    holds: 0,
    waited: 0,
    held: 0,
    speechRequests: 0,
    maxLookahead: 0,
    interrupted: false,
    interruptedAt: null,
    modelUsd: 0,
  };
  dropped = 0;
  cancelled = 0;
  readonly done: Promise<TurnMetrics>;
  resolve!: (m: TurnMetrics) => void;

  constructor(id: number, text: string, inputAt: number, stream: CueStream) {
    this.id = id;
    this.text = text;
    this.group = `turn-${id}`;
    this.inputAt = inputAt;
    this.stream = stream;
    this.done = new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  /** Narration of the units that started playing, joined. */
  spokenText(): string {
    return this.slots
      .filter((s) => s.start !== undefined && s.skipped !== true && s.unit.text !== '')
      .map((s) => s.unit.text)
      .join(' ');
  }
}
