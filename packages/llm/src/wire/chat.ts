/**
 * Chat Completions wire format (POST /chat/completions): request body and the
 * decoder for its streamed chunks and complete bodies. Used by the
 * OpenAI-compatible, OpenRouter, Cloudflare and Workers AI providers.
 */
import { inlineAudio, urlOf } from '../media.ts';
import type { PreparedRequest } from '../request.ts';
import type { SseEvent } from '../sse.ts';
import type { FinishReason, MediaPart, Message, Part } from '../types.ts';
import {
  argumentsText,
  isObject,
  parseUsage,
  put,
  type RawEvent,
  streamError,
  streamProviderError,
  toolParameters,
} from './shared.ts';

export type ChatWireOptions = {
  provider: string;
  /** Ask for a usage chunk at the end of the stream (`stream_options.include_usage`). */
  includeUsage: boolean;
  /** Where the effort goes: `reasoning_effort: "high"`, `reasoning: { effort: "high" }`, or nowhere. */
  effort: 'reasoning_effort' | 'reasoning' | 'none';
  maxTokens: 'max_tokens' | 'max_completion_tokens';
};

function userContent(m: Extract<Message, { role: 'user' }>, o: ChatWireOptions, model: string): unknown {
  if (typeof m.content === 'string') return m.content;
  if (m.content.every((p) => p.type === 'text')) {
    return m.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  }
  return m.content.map((p: Part) => {
    if (p.type === 'text') return { type: 'text', text: p.text };
    const media = p as MediaPart;
    if (media.type === 'image') return { type: 'image_url', image_url: { url: urlOf(media) } };
    if (media.type === 'video') return { type: 'video_url', video_url: { url: urlOf(media) } };
    return { type: 'input_audio', input_audio: inlineAudio(media, o.provider, model) };
  });
}

function chatMessages(p: PreparedRequest, o: ChatWireOptions): unknown[] {
  const out: unknown[] = [];
  if (p.system !== undefined) out.push({ role: 'system', content: p.system });
  for (const m of p.messages) {
    if (m.role === 'user') out.push({ role: 'user', content: userContent(m, o, p.model) });
    else if (m.role === 'assistant') {
      const msg: Record<string, unknown> = {
        role: 'assistant',
        content: m.content ?? (m.toolCalls?.length ? null : ''),
      };
      if (m.toolCalls !== undefined && m.toolCalls.length > 0) {
        msg.tool_calls = m.toolCalls.map((c) => ({
          id: c.id,
          type: 'function',
          function: {
            name: c.name,
            arguments: typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments ?? {}),
          },
        }));
      }
      out.push(msg);
    } else if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
  }
  return out;
}

/** The JSON body of a streaming chat completion request. */
export function buildChatBody(
  p: PreparedRequest,
  o: ChatWireOptions,
  model: string = p.model,
): Record<string, unknown> {
  const body: Record<string, unknown> = { model, messages: chatMessages(p, o), stream: true };
  if (o.includeUsage) body.stream_options = { include_usage: true };
  if (p.tools.length > 0) {
    body.tools = p.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        ...(t.description === undefined ? {} : { description: t.description }),
        parameters: toolParameters(t.parameters),
      },
    }));
  }
  if (p.toolChoice !== undefined) {
    body.tool_choice =
      typeof p.toolChoice === 'object' ? { type: 'function', function: { name: p.toolChoice.name } } : p.toolChoice;
  }
  if (p.schema !== undefined) {
    const json_schema: Record<string, unknown> = { name: p.schema.name, schema: p.schema.schema };
    put(json_schema, 'description', p.schema.description);
    put(json_schema, 'strict', p.schema.strict);
    body.response_format = { type: 'json_schema', json_schema };
  }
  if (p.effort !== undefined) {
    if (o.effort === 'reasoning_effort') body.reasoning_effort = p.effort;
    else if (o.effort === 'reasoning') body.reasoning = { effort: p.effort };
  }
  put(body, o.maxTokens, p.maxOutputTokens);
  put(body, 'temperature', p.temperature);
  put(body, 'top_p', p.topP);
  put(body, 'seed', p.seed);
  if (p.stop !== undefined) body.stop = [...p.stop];
  return body;
}

const FINISH: Record<string, FinishReason> = {
  stop: 'stop',
  length: 'length',
  tool_calls: 'tool_calls',
  function_call: 'tool_calls',
  content_filter: 'content_filter',
};

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((c) => (isObject(c) && typeof c.text === 'string' ? c.text : '')).join('');
  }
  return '';
}

/** Events for one chat chunk (`delta`) or one complete body (`message`). */
function chunkEvents(json: Record<string, unknown>, provider: string, redact: (t: string) => string): RawEvent[] {
  const out: RawEvent[] = [];
  if (json.error !== undefined && json.error !== null) throw streamProviderError(provider, json, redact);
  const choices = Array.isArray(json.choices) ? json.choices : [];
  for (const choice of choices) {
    if (!isObject(choice) || (typeof choice.index === 'number' && choice.index !== 0)) continue;
    const delta = isObject(choice.delta) ? choice.delta : isObject(choice.message) ? choice.message : {};
    const text = textOf(delta.content);
    if (text !== '') out.push({ type: 'text', text });
    if (Array.isArray(delta.tool_calls)) {
      delta.tool_calls.forEach((raw: unknown, i: number) => {
        if (!isObject(raw)) return;
        const fn = isObject(raw.function) ? raw.function : {};
        out.push({
          type: 'tool_call',
          index: typeof raw.index === 'number' ? raw.index : i,
          id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : undefined,
          name: typeof fn.name === 'string' && fn.name !== '' ? fn.name : undefined,
          argumentsDelta: argumentsText(fn.arguments),
        });
      });
    }
    if (typeof choice.finish_reason === 'string')
      out.push({ type: 'finish', reason: FINISH[choice.finish_reason] ?? 'other' });
  }
  // Older Workers AI models answer `{ response: "text" }`.
  if (typeof json.response === 'string' && json.response !== '') out.push({ type: 'text', text: json.response });
  const usage = parseUsage(json.usage);
  if (usage !== undefined) out.push({ type: 'usage', usage: usage.usage, providerUsd: usage.providerUsd });
  return out;
}

/** Decode a streamed chat completion. Ends at `[DONE]` or the end of the stream. */
export async function* decodeChat(
  events: AsyncIterable<SseEvent>,
  provider: string,
  redact: (text: string) => string,
): AsyncGenerator<RawEvent, void, undefined> {
  let sawFinish = false;
  for await (const event of events) {
    if (event.data === '[DONE]') {
      if (!sawFinish) yield { type: 'finish', reason: 'stop' };
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(event.data);
    } catch {
      throw streamError(provider, 'a chunk is not valid JSON', redact);
    }
    if (!isObject(json)) throw streamError(provider, 'a chunk is not a JSON object', redact);
    for (const raw of chunkEvents(json, provider, redact)) {
      if (raw.type === 'finish') sawFinish = true;
      yield raw;
    }
  }
}

/** Decode a complete (non-streamed) chat completion, or a legacy `{ response }` body. */
export function decodeChatBody(json: unknown, provider: string, redact: (text: string) => string): RawEvent[] {
  if (!isObject(json)) throw streamError(provider, 'the answer is not a JSON object', redact);
  const events = chunkEvents(isObject(json.result) ? json.result : json, provider, redact);
  if (!events.some((e) => e.type === 'finish')) {
    events.splice(
      events.findIndex((e) => e.type === 'usage') < 0 ? events.length : events.findIndex((e) => e.type === 'usage'),
      0,
      {
        type: 'finish',
        reason: events.some((e) => e.type === 'tool_call') ? 'tool_calls' : 'stop',
      },
    );
  }
  return events;
}
