/**
 * A fake Workers AI binding for the local runtime. Miniflare cannot run
 * Workers AI, so the test entry puts this object in `env.AI`. Each `run` asks
 * the Node test (through the FAKE_CONTROL service binding) for its scripted
 * reply, then streams it as server-sent events in the shape the real binding
 * uses: Responses events for `input` bodies, Chat Completions chunks for
 * `messages` bodies. It honours the abort signal like the real binding.
 */
export type FakeReply = {
  text?: string[];
  usage?: { input: number; output: number };
  /** Throw like the binding does for an HTTP error. */
  status?: number;
  /** Send the text, then never finish. */
  hang?: boolean;
  /** Milliseconds between frames. */
  delayMs?: number;
};

type Control = { fetch(input: string, init?: RequestInit): Promise<Response> };

/** How long a hanging reply waits before it drops, as a provider's idle connection would. */
const HANG_MS = 1000;

const sse = (body: Record<string, unknown>, event?: string) =>
  `${event === undefined ? '' : `event: ${event}\n`}data: ${JSON.stringify(body)}\n\n`;

function responsesFrames(r: FakeReply): string[] {
  const out: string[] = [];
  const ev = (type: string, body: Record<string, unknown>) => out.push(sse({ type, ...body }, type));
  ev('response.created', { response: { id: 'resp_fake', status: 'in_progress' } });
  ev('response.output_item.added', {
    output_index: 0,
    item: { id: 'msg_1', type: 'message', role: 'assistant', content: [] },
  });
  for (const t of r.text ?? [])
    ev('response.output_text.delta', { item_id: 'msg_1', output_index: 0, content_index: 0, delta: t });
  if (r.hang === true) return out;
  const u = r.usage ?? { input: 10, output: 5 };
  ev('response.completed', {
    response: {
      id: 'resp_fake',
      status: 'completed',
      usage: {
        input_tokens: u.input,
        output_tokens: u.output,
        total_tokens: u.input + u.output,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 0 },
      },
    },
  });
  return out;
}

function chatFrames(r: FakeReply): string[] {
  const base = { id: 'chatcmpl-fake', object: 'chat.completion.chunk', created: 1, model: 'fake' };
  const out = [
    sse({ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] }),
  ];
  for (const t of r.text ?? [])
    out.push(sse({ ...base, choices: [{ index: 0, delta: { content: t }, finish_reason: null }] }));
  if (r.hang === true) return out;
  const u = r.usage ?? { input: 10, output: 5 };
  out.push(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
  out.push(
    sse({
      ...base,
      choices: [],
      usage: { prompt_tokens: u.input, completion_tokens: u.output, total_tokens: u.input + u.output },
    }),
  );
  out.push('data: [DONE]\n\n');
  return out;
}

export function fakeAi(control: Control) {
  return {
    async run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown> {
      const signal = options?.signal as AbortSignal | undefined;
      const res = await control.fetch('http://control/ai', {
        method: 'POST',
        body: JSON.stringify({ model, inputs, gateway: options?.gateway ?? null }),
      });
      const reply = (await res.json()) as FakeReply;
      if (reply.status !== undefined) {
        throw Object.assign(new Error(`fake binding error ${reply.status}`), { status: reply.status });
      }
      const frames = Array.isArray(inputs.messages) ? chatFrames(reply) : responsesFrames(reply);
      const encoder = new TextEncoder();
      let i = 0;
      // A hanging reply waits for the abort signal or for the reader to cancel the stream, as the real binding stops
      // when its connection closes. The local runtime does not pass a client's disconnect on to the Worker, so the
      // wait also ends after HANG_MS, like a provider that drops the connection; without that bound the runtime
      // reports the Worker as hung (audit T36 F13).
      let stop: (() => void) | undefined;
      let cancelled = false;
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (reply.delayMs !== undefined) await new Promise((r) => setTimeout(r, reply.delayMs));
          if (signal?.aborted === true) {
            controller.error(new DOMException('aborted', 'AbortError'));
            return;
          }
          const frame = frames[i++];
          if (frame !== undefined) {
            controller.enqueue(encoder.encode(frame));
            return;
          }
          if (reply.hang === true) {
            await new Promise<void>((resolve) => {
              stop = resolve;
              if (cancelled || signal?.aborted === true) resolve();
              else signal?.addEventListener('abort', () => resolve(), { once: true });
              setTimeout(resolve, HANG_MS);
            });
            if (!cancelled) controller.error(new DOMException('aborted', 'AbortError'));
            return;
          }
          controller.close();
        },
        cancel() {
          cancelled = true;
          stop?.();
        },
      });
    },
  };
}
