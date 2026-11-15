/**
 * Responses API wire format (POST /responses): request body and the decoder
 * for its streamed events and complete bodies. Used by the Meta Model API and,
 * where a model offers it, Cloudflare, Workers AI, OpenRouter and compatible
 * endpoints. Shapes follow dev.meta.ai/docs/protocols/responses.
 */
import { inlineAudio, urlOf } from '../media.ts';
import type { PreparedRequest } from '../request.ts';
import type { SseEvent } from '../sse.ts';
import type { MediaPart, Part } from '../types.ts';
import {
  argumentsText,
  isObject,
  noParam,
  parseUsage,
  put,
  type RawEvent,
  streamError,
  streamProviderError,
  toolParameters,
} from './shared.ts';

export type ResponsesWireOptions = {
  provider: string;
  /** Tag assistant text that precedes a tool call `phase: "commentary"` (the Meta API requires it). */
  commentary: boolean;
  /** `store` setting, sent only when defined. */
  store?: boolean | undefined;
};

function userParts(parts: readonly Part[], o: ResponsesWireOptions, model: string): unknown[] {
  return parts.map((p) => {
    if (p.type === 'text') return { type: 'input_text', text: p.text };
    const media = p as MediaPart;
    if (media.type === 'image') return { type: 'input_image', image_url: urlOf(media) };
    if (media.type === 'video') return { type: 'input_video', video_url: urlOf(media) };
    return { type: 'input_audio', input_audio: inlineAudio(media, o.provider, model) };
  });
}

function inputItems(p: PreparedRequest, o: ResponsesWireOptions): unknown[] {
  const out: unknown[] = [];
  for (const m of p.messages) {
    if (m.role === 'user') {
      const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content } as const] : m.content;
      out.push({ type: 'message', role: 'user', content: userParts(parts, o, p.model) });
    } else if (m.role === 'assistant') {
      const calls = m.toolCalls ?? [];
      if (m.content !== undefined && m.content !== '') {
        const item: Record<string, unknown> = {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: m.content }],
        };
        if (o.commentary && calls.length > 0) item.phase = 'commentary';
        out.push(item);
      }
      for (const c of calls) {
        out.push({
          type: 'function_call',
          call_id: c.id,
          name: c.name,
          arguments: typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments ?? {}),
        });
      }
    } else if (m.role === 'tool') out.push({ type: 'function_call_output', call_id: m.toolCallId, output: m.content });
  }
  return out;
}

/** The JSON body of a streaming Responses request. Throws OMNI_LLM_UNSUPPORTED for `stop` and `seed`, which it has no field for. */
export function buildResponsesBody(
  p: PreparedRequest,
  o: ResponsesWireOptions,
  model: string = p.model,
): Record<string, unknown> {
  noParam(o.provider, p, 'stop');
  noParam(o.provider, p, 'seed');
  const body: Record<string, unknown> = { model, input: inputItems(p, o), stream: true };
  put(body, 'instructions', p.system);
  put(body, 'store', o.store);
  if (p.tools.length > 0) {
    body.tools = p.tools.map((t) => ({
      type: 'function',
      name: t.name,
      ...(t.description === undefined ? {} : { description: t.description }),
      parameters: toolParameters(t.parameters),
    }));
  }
  if (p.toolChoice !== undefined) {
    body.tool_choice = typeof p.toolChoice === 'object' ? { type: 'function', name: p.toolChoice.name } : p.toolChoice;
  }
  if (p.schema !== undefined) {
    const format: Record<string, unknown> = { type: 'json_schema', name: p.schema.name, schema: p.schema.schema };
    put(format, 'description', p.schema.description);
    put(format, 'strict', p.schema.strict);
    body.text = { format };
  }
  if (p.effort !== undefined) body.reasoning = { effort: p.effort };
  put(body, 'max_output_tokens', p.maxOutputTokens);
  put(body, 'temperature', p.temperature);
  put(body, 'top_p', p.topP);
  return body;
}

type ItemState = { index: number; sawDelta: boolean };

/** Decode streamed Responses events. Ends at `response.completed`, `.incomplete` or an error. */
export async function* decodeResponses(
  events: AsyncIterable<SseEvent>,
  provider: string,
  redact: (text: string) => string,
): AsyncGenerator<RawEvent, void, undefined> {
  const items = new Map<string, ItemState>();
  let calls = 0;
  for await (const event of events) {
    if (event.data === '[DONE]') return;
    let json: unknown;
    try {
      json = JSON.parse(event.data);
    } catch {
      throw streamError(provider, 'an event is not valid JSON', redact);
    }
    if (!isObject(json)) throw streamError(provider, 'an event is not a JSON object', redact);
    const type = typeof json.type === 'string' ? json.type : event.event;
    switch (type) {
      case 'response.output_text.delta':
        if (typeof json.delta === 'string' && json.delta !== '') yield { type: 'text', text: json.delta };
        break;
      case 'response.output_item.added': {
        const item = isObject(json.item) ? json.item : {};
        if (item.type !== 'function_call') break;
        const key = String(item.id ?? item.call_id ?? calls);
        const state: ItemState = { index: calls++, sawDelta: false };
        items.set(key, state);
        const first = argumentsText(item.arguments);
        state.sawDelta = first !== '';
        yield {
          type: 'tool_call',
          index: state.index,
          id: typeof item.call_id === 'string' ? item.call_id : typeof item.id === 'string' ? item.id : undefined,
          name: typeof item.name === 'string' ? item.name : undefined,
          argumentsDelta: first,
        };
        break;
      }
      case 'response.function_call_arguments.delta': {
        const state = items.get(String(json.item_id));
        if (state === undefined || typeof json.delta !== 'string') break;
        state.sawDelta = true;
        yield { type: 'tool_call', index: state.index, argumentsDelta: json.delta };
        break;
      }
      case 'response.function_call_arguments.done': {
        const state = items.get(String(json.item_id));
        if (state !== undefined && !state.sawDelta && typeof json.arguments === 'string') {
          state.sawDelta = true;
          yield { type: 'tool_call', index: state.index, argumentsDelta: json.arguments };
        }
        break;
      }
      case 'response.completed':
      case 'response.incomplete': {
        const response = isObject(json.response) ? json.response : {};
        const usage = parseUsage(response.usage);
        if (usage !== undefined) yield { type: 'usage', usage: usage.usage, providerUsd: usage.providerUsd };
        const details = isObject(response.incomplete_details) ? response.incomplete_details : {};
        const reason = details.reason;
        yield {
          type: 'finish',
          reason:
            type === 'response.incomplete'
              ? reason === 'content_filter'
                ? 'content_filter'
                : 'length'
              : calls > 0
                ? 'tool_calls'
                : 'stop',
        };
        return;
      }
      case 'response.failed': {
        const response = isObject(json.response) ? json.response : {};
        throw streamProviderError(provider, { error: response.error ?? {} }, redact);
      }
      case 'error':
        throw streamProviderError(provider, json, redact);
      default:
        break;
    }
  }
}

/** Decode a complete (non-streamed) Responses body. */
export function decodeResponsesBody(json: unknown, provider: string, redact: (text: string) => string): RawEvent[] {
  if (!isObject(json)) throw streamError(provider, 'the answer is not a JSON object', redact);
  const response = isObject(json.result) ? json.result : json;
  if (response.error !== undefined && response.error !== null) throw streamProviderError(provider, response, redact);
  const out: RawEvent[] = [];
  let calls = 0;
  for (const item of Array.isArray(response.output) ? response.output : []) {
    if (!isObject(item)) continue;
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const c of item.content) {
        if (isObject(c) && c.type === 'output_text' && typeof c.text === 'string' && c.text !== '')
          out.push({ type: 'text', text: c.text });
      }
    } else if (item.type === 'function_call') {
      out.push({
        type: 'tool_call',
        index: calls++,
        id: typeof item.call_id === 'string' ? item.call_id : typeof item.id === 'string' ? item.id : undefined,
        name: typeof item.name === 'string' ? item.name : undefined,
        argumentsDelta: argumentsText(item.arguments),
      });
    }
  }
  const usage = parseUsage(response.usage);
  if (usage !== undefined) out.push({ type: 'usage', usage: usage.usage, providerUsd: usage.providerUsd });
  const incomplete = response.status === 'incomplete';
  const details = isObject(response.incomplete_details) ? response.incomplete_details : {};
  out.push({
    type: 'finish',
    reason: incomplete
      ? details.reason === 'content_filter'
        ? 'content_filter'
        : 'length'
      : calls > 0
        ? 'tool_calls'
        : 'stop',
  });
  return out;
}
