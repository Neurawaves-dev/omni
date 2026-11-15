/**
 * A fake Workers AI binding (`env.AI`): records `run(model, inputs, options)`
 * and answers with a ReadableStream of server-sent events, like the real
 * binding does for `stream: true`. Errors are thrown with a `status`, like the
 * real binding's. No network involved.
 */
import type { AiBinding } from '../../src/index.ts';
import { encode, errorBody, type MockReply, type Wire } from './encoders.ts';
import type { Mock, RecordedRequest } from './mock-server.ts';

export class FakeAiBinding implements AiBinding, Mock {
  readonly requests: RecordedRequest[] = [];
  readonly runs: { model: string; inputs: Record<string, unknown>; options: Record<string, unknown> | undefined }[] =
    [];
  #replies: MockReply[] = [];
  #closed = 0;

  readonly #wire: Wire;
  readonly #secret: string;

  constructor(wire: Wire, secret: string) {
    this.#wire = wire;
    this.#secret = secret;
  }

  queue(...replies: MockReply[]): void {
    this.#replies.push(...replies);
  }

  closed(): number {
    return this.#closed;
  }

  async run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown> {
    this.runs.push({ model, inputs, options });
    this.requests.push({ method: 'RUN', url: model, headers: {}, body: { model, ...inputs } });
    const reply = this.#replies.shift() ?? { text: ['ok'], usage: { input: 3, output: 1 } };
    if (reply.status !== undefined) {
      const body = errorBody(this.#wire, reply.status, this.#secret) as { error: { message: string } };
      throw Object.assign(new Error(body.error.message), { status: reply.status });
    }
    const frames = encode(this.#wire, reply);
    const signal = options?.signal as AbortSignal | undefined;
    const encoder = new TextEncoder();
    let i = 0;
    let done = false;
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (signal?.aborted) {
          done = true;
          this.#closed++;
          controller.error(new DOMException('aborted', 'AbortError'));
          return;
        }
        const frame = frames[i++];
        if (frame !== undefined) {
          const cut = Math.max(1, Math.floor(frame.length / 2));
          controller.enqueue(encoder.encode(frame.slice(0, cut)));
          controller.enqueue(encoder.encode(frame.slice(cut)));
          return;
        }
        if (reply.hang === true) {
          await new Promise<void>((resolve) => {
            const stop = () => resolve();
            signal?.addEventListener('abort', stop, { once: true });
            if (signal?.aborted) stop();
          });
          return;
        }
        done = true;
        controller.close();
      },
      cancel: () => {
        if (!done) this.#closed++;
      },
    });
  }
}
