/**
 * What the hosted engine's chat route publishes to the session's Durable
 * Object while it streams: the spoken text with its offsets (`say`), each cue
 * cut out of it with its character offset (`cue`), sentences the guard cut
 * (`blocked`), and the end of the reply (`reply-end`). The page aligns the
 * platform's paced transcript to the spoken text and fires each cue at its
 * offset (docs/contracts/hosted-engine.md).
 *
 * Publishing never holds back the stream: one batch is in flight at a time,
 * events that arrive meanwhile wait and go together (adjacent `say` events
 * merged), in order, and each RPC is kept alive with `waitUntil`.
 */

import { CueStripper, type CueStripperOptions, type StripOutput } from '@omni/live';
import type { TextFilter } from '@omni/llm';
import { type LiveEvent, MAX_PUBLISH } from '../live/session.ts';

/** Merged `say` text stays well under the Durable Object's 16 KB per event. */
const MAX_SAY_CHARS = 3000;

export class EventPublisher {
  readonly #publish: (events: LiveEvent[]) => Promise<unknown>;
  readonly #waitUntil: (promise: Promise<unknown>) => void;
  readonly #pending: LiveEvent[] = [];
  #busy = false;
  #failures = 0;

  constructor(publish: (events: LiveEvent[]) => Promise<unknown>, waitUntil: (promise: Promise<unknown>) => void) {
    this.#publish = publish;
    this.#waitUntil = waitUntil;
  }

  /** Publishes that failed (the page then misses those events; the stream goes on). */
  get failures(): number {
    return this.#failures;
  }

  add(...events: LiveEvent[]): void {
    if (events.length === 0) return;
    this.#pending.push(...events);
    this.#kick();
  }

  #kick(): void {
    if (this.#busy || this.#pending.length === 0) return;
    this.#busy = true;
    const merged = coalesce(this.#pending.splice(0));
    this.#pending.unshift(...merged.slice(MAX_PUBLISH));
    const run = this.#publish(merged.slice(0, MAX_PUBLISH)).then(
      () => undefined,
      () => {
        this.#failures++;
      },
    );
    this.#waitUntil(
      run.finally(() => {
        this.#busy = false;
        this.#kick();
      }),
    );
  }
}

/** Merge adjacent `say` events of one reply whose texts follow each other. */
export function coalesce(events: LiveEvent[]): LiveEvent[] {
  const out: LiveEvent[] = [];
  for (const e of events) {
    const last = out[out.length - 1];
    if (
      e.type === 'say' &&
      last?.type === 'say' &&
      last.reply === e.reply &&
      (last.offset as number) + (last.text as string).length === e.offset &&
      (last.text as string).length + (e.text as string).length <= MAX_SAY_CHARS
    ) {
      out[out.length - 1] = { ...last, text: (last.text as string) + (e.text as string) };
    } else out.push(e);
  }
  return out;
}

/**
 * The chat route's text filter for one reply: the model's cue script in, only
 * speakable text out to the platform, and the cues with their offsets
 * published for the page.
 */
export function cueFilter(reply: string, publisher: EventPublisher, options: CueStripperOptions = {}): TextFilter {
  const stripper = new CueStripper(options);
  let offset = 0;
  const emit = (out: StripOutput): string => {
    const events: LiveEvent[] = [];
    if (out.text !== '') events.push({ type: 'say', reply, offset, text: out.text });
    for (const cue of out.cues) events.push({ type: 'cue', reply, ...cue });
    if (out.blocked.length > 0) {
      events.push({ type: 'blocked', reply, offset, categories: [...new Set(out.blocked.map((i) => i.category))] });
    }
    offset += out.text.length;
    publisher.add(...events);
    return out.text;
  };
  return {
    push: (text) => emit(stripper.push(text)),
    flush: () => {
      const tail = emit(stripper.flush());
      publisher.add({ type: 'reply-end', reply, length: offset });
      return tail;
    },
  };
}
