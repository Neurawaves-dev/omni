/**
 * A model you push text into: for agents that narrate through tool calls
 * (`speak` pushes a script, `listen` ends the turn) instead of one streamed
 * reply. Give `pushModel().provider` to omniEngine as its model; each turn's
 * stream reads what was pushed for it, and ends when you call `end()` or the
 * turn is interrupted. Text pushed before the engine asks for it waits.
 */
import {
  type Capabilities,
  EMPTY_USAGE,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type StreamEvent,
} from '@omni/llm';

type Channel = { chunks: string[]; closed: boolean; wake: (() => void) | null };

export type PushModel = {
  provider: LlmProvider;
  /** Add narration (cue script) to the current turn. */
  push(text: string): void;
  /** End the current turn's stream; the next push starts a new channel. */
  end(): void;
  /** Characters pushed and not yet read by the engine. */
  readonly backlog: number;
};

const CAPS: Capabilities = Object.freeze({
  vision: false,
  audio: false,
  video: false,
  tools: false,
  jsonSchema: false,
  efforts: Object.freeze([]),
});

export function pushModel(id = 'push'): PushModel {
  let current: Channel | null = null;
  const channel = (): Channel => {
    current ??= { chunks: [], closed: false, wake: null };
    return current;
  };
  const wake = (c: Channel) => {
    const w = c.wake;
    c.wake = null;
    w?.();
  };

  async function* stream(request: LlmRequest): AsyncGenerator<StreamEvent, void, undefined> {
    const c = channel();
    const signal = request.signal;
    const onAbort = () => {
      c.closed = true;
      if (current === c) current = null;
      wake(c);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      while (true) {
        while (c.chunks.length > 0) yield { type: 'text', text: c.chunks.shift() as string };
        if (c.closed || signal?.aborted === true) break;
        await new Promise<void>((r) => {
          c.wake = r;
        });
      }
      if (signal?.aborted === true) return;
      yield { type: 'usage', usage: EMPTY_USAGE, cost: { usd: 0, known: false, source: 'unknown' } };
      yield { type: 'finish', reason: 'stop' };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  const provider: LlmProvider = {
    id,
    capabilities: () => CAPS,
    stream,
    async complete(): Promise<LlmResult> {
      throw new Error('pushModel streams only.');
    },
  };

  return {
    provider,
    push(text) {
      if (text === '') return;
      const c = channel();
      c.chunks.push(text);
      wake(c);
    },
    end() {
      if (current === null) return;
      current.closed = true;
      wake(current);
      current = null;
    },
    get backlog() {
      return current?.chunks.reduce((n, s) => n + s.length, 0) ?? 0;
    },
  };
}
