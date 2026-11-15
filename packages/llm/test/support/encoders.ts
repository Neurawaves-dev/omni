/**
 * Mock-side encoders: one wire-neutral reply (text chunks, tool calls, usage,
 * finish) becomes the server-sent events a real provider would send, in the
 * chat, responses or messages wire format. Every stream carries fields and
 * event types the adapters have never heard of, so "ignore the unknown" is
 * exercised by every test.
 */

export type MockReply = {
  /** Text deltas, in order. */
  text?: string[];
  /** Tool calls; `args` are the pieces of the JSON arguments text. */
  toolCalls?: { id: string; name: string; args: string[] }[];
  usage?: { input: number; output: number; cached?: number; reasoning?: number; cost?: number };
  finish?: 'stop' | 'length' | 'tool_calls';
  /** Answer with this HTTP status and an error body instead of a stream. */
  status?: number;
  retryAfter?: number;
  /** Send an in-stream error event after the text, with this message. */
  errorEvent?: string;
  /** End the stream after the text without any terminal event. */
  cut?: boolean;
  /** Send the first text delta, then never finish. */
  hang?: boolean;
};

export type Wire = 'chat' | 'responses' | 'anthropic';

const sse = (data: unknown, event?: string) =>
  `${event === undefined ? '' : `event: ${event}\n`}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`;

const finishOf = (r: MockReply) => r.finish ?? ((r.toolCalls?.length ?? 0) > 0 ? 'tool_calls' : 'stop');

function chat(r: MockReply): string[] {
  const base = {
    id: 'chatcmpl-test',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'mock',
    system_fingerprint: 'fp_x',
  };
  const out: string[] = [': keep-alive\n\n'];
  out.push(
    sse({
      ...base,
      choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null, extra_choice_field: true }],
    }),
  );
  for (const t of r.text ?? [])
    out.push(sse({ ...base, choices: [{ index: 0, delta: { content: t }, finish_reason: null }] }));
  for (const [i, c] of (r.toolCalls ?? []).entries()) {
    out.push(
      sse({
        ...base,
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [{ index: i, id: c.id, type: 'function', function: { name: c.name, arguments: '' } }],
            },
            finish_reason: null,
          },
        ],
      }),
    );
    for (const piece of c.args)
      out.push(
        sse({
          ...base,
          choices: [
            { index: 0, delta: { tool_calls: [{ index: i, function: { arguments: piece } }] }, finish_reason: null },
          ],
        }),
      );
  }
  if (r.errorEvent !== undefined) {
    out.push(sse({ error: { message: r.errorEvent, type: 'server_error', code: 'boom' } }));
    return out;
  }
  if (r.cut === true) return out;
  if (r.hang === true) return out;
  out.push(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finishOf(r) }] }));
  if (r.usage !== undefined) {
    const u = r.usage;
    out.push(
      sse({
        ...base,
        choices: [],
        usage: {
          prompt_tokens: u.input,
          completion_tokens: u.output,
          total_tokens: u.input + u.output,
          prompt_tokens_details: { cached_tokens: u.cached ?? 0 },
          completion_tokens_details: { reasoning_tokens: u.reasoning ?? 0 },
          ...(u.cost === undefined ? {} : { cost: u.cost }),
        },
      }),
    );
  }
  out.push('data: [DONE]\n\n');
  return out;
}

function responses(r: MockReply): string[] {
  const out: string[] = [];
  const ev = (type: string, body: Record<string, unknown>) => out.push(sse({ type, ...body }, type));
  ev('response.created', { response: { id: 'resp_1', status: 'in_progress' } });
  ev('response.in_progress', { response: { id: 'resp_1' } });
  if ((r.text?.length ?? 0) > 0) {
    ev('response.output_item.added', {
      output_index: 0,
      item: { id: 'msg_1', type: 'message', role: 'assistant', content: [] },
    });
    ev('response.content_part.added', { item_id: 'msg_1', output_index: 0, part: { type: 'output_text', text: '' } });
    for (const t of r.text ?? [])
      ev('response.output_text.delta', { item_id: 'msg_1', output_index: 0, content_index: 0, delta: t, logprobs: [] });
    if (r.hang === true) return out;
  }
  for (const [i, c] of (r.toolCalls ?? []).entries()) {
    const id = `fc_${i}`;
    ev('response.output_item.added', {
      output_index: i + 1,
      item: { id, type: 'function_call', call_id: c.id, name: c.name, arguments: '', status: 'in_progress' },
    });
    for (const piece of c.args)
      ev('response.function_call_arguments.delta', { item_id: id, output_index: i + 1, delta: piece });
    ev('response.function_call_arguments.done', { item_id: id, output_index: i + 1, arguments: c.args.join('') });
    ev('response.output_item.done', {
      output_index: i + 1,
      item: { id, type: 'function_call', call_id: c.id, name: c.name, arguments: c.args.join('') },
    });
  }
  if (r.errorEvent !== undefined) {
    ev('error', { message: r.errorEvent, code: 'boom' });
    return out;
  }
  if (r.cut === true || r.hang === true) return out;
  ev('response.some_future_event', { anything: 1 });
  const u = r.usage;
  const incomplete = finishOf(r) === 'length';
  ev(incomplete ? 'response.incomplete' : 'response.completed', {
    response: {
      id: 'resp_1',
      status: incomplete ? 'incomplete' : 'completed',
      ...(incomplete ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
      ...(u === undefined
        ? {}
        : {
            usage: {
              input_tokens: u.input,
              output_tokens: u.output,
              total_tokens: u.input + u.output,
              input_tokens_details: { cached_tokens: u.cached ?? 0 },
              output_tokens_details: { reasoning_tokens: u.reasoning ?? 0 },
              ...(u.cost === undefined ? {} : { cost: u.cost }),
            },
          }),
    },
  });
  return out;
}

function anthropic(r: MockReply): string[] {
  const out: string[] = [];
  const ev = (type: string, body: Record<string, unknown>) => out.push(sse({ type, ...body }, type));
  const u = r.usage;
  ev('message_start', {
    message: {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      content: [],
      usage: {
        input_tokens: (u?.input ?? 0) - (u?.cached ?? 0),
        cache_read_input_tokens: u?.cached ?? 0,
        cache_creation_input_tokens: 0,
        output_tokens: 1,
      },
    },
  });
  out.push(sse({ type: 'ping' }, 'ping'));
  let index = 0;
  if ((r.text?.length ?? 0) > 0) {
    ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
    for (const t of r.text ?? []) ev('content_block_delta', { index, delta: { type: 'text_delta', text: t } });
    if (r.hang === true) return out;
    ev('content_block_stop', { index });
    index++;
  }
  for (const c of r.toolCalls ?? []) {
    ev('content_block_start', { index, content_block: { type: 'tool_use', id: c.id, name: c.name, input: {} } });
    for (const piece of c.args)
      ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: piece } });
    ev('content_block_stop', { index });
    index++;
  }
  if (r.errorEvent !== undefined) {
    ev('error', { error: { type: 'overloaded_error', message: r.errorEvent } });
    return out;
  }
  if (r.cut === true || r.hang === true) return out;
  const stop = { stop: 'end_turn', length: 'max_tokens', tool_calls: 'tool_use' }[finishOf(r)];
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: u?.output ?? 0 } });
  ev('message_stop', {});
  return out;
}

/** The SSE events (as text) for a reply in one wire format. */
export function encode(wire: Wire, reply: MockReply): string[] {
  return wire === 'chat' ? chat(reply) : wire === 'responses' ? responses(reply) : anthropic(reply);
}

/** The error body a provider of this wire sends with an HTTP error status, optionally echoing a secret as real ones sometimes do. */
export function errorBody(wire: Wire, status: number, echo: string): unknown {
  const message = `Incorrect credentials provided: ${echo} (status ${status})`;
  if (wire === 'anthropic')
    return { type: 'error', error: { type: status === 401 ? 'authentication_error' : 'api_error', message } };
  return { error: { message, type: 'invalid_request_error', code: String(status) } };
}
