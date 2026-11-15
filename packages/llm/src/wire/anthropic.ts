/**
 * Anthropic Messages wire format (POST /v1/messages): request body and the
 * decoder for its server-sent events. Shapes follow
 * platform.claude.com/docs/en/api/messages-streaming and the effort and
 * structured-output pages: effort is `output_config.effort`, a JSON schema is
 * `output_config.format`, tool input arrives as `input_json_delta` strings.
 */
import { llmError } from '../errors.ts';
import { base64Of } from '../media.ts';
import type { PreparedRequest } from '../request.ts';
import type { SseEvent } from '../sse.ts';
import type { FinishReason, MediaPart, Part } from '../types.ts';
import {
  isObject,
  noParam,
  num,
  put,
  type RawEvent,
  streamError,
  streamProviderError,
  toolParameters,
} from './shared.ts';

export const DEFAULT_MAX_TOKENS = 8192;

type Block = Record<string, unknown>;
type AnthropicMessage = { role: 'user' | 'assistant'; content: Block[] };

function userBlocks(parts: readonly Part[], provider: string, model: string): Block[] {
  return parts.map((p) => {
    if (p.type === 'text') return { type: 'text', text: p.text };
    const media = p as MediaPart;
    if (media.type !== 'image') {
      throw llmError(
        'OMNI_LLM_UNSUPPORTED',
        `${provider} model "${model}" does not support ${media.type} input. Nothing was sent.`,
        {
          details: { provider, model, capability: media.type },
        },
      );
    }
    if (media.url !== undefined) return { type: 'image', source: { type: 'url', url: media.url } };
    return { type: 'image', source: { type: 'base64', media_type: media.mime, data: base64Of(media) } };
  });
}

function appendTurn(out: AnthropicMessage[], role: 'user' | 'assistant', blocks: Block[]): void {
  const last = out[out.length - 1];
  if (last?.role === role) last.content.push(...blocks);
  else out.push({ role, content: blocks });
}

function anthropicMessages(p: PreparedRequest, provider: string): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  for (const m of p.messages) {
    if (m.role === 'user') {
      const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content } as const] : m.content;
      appendTurn(out, 'user', userBlocks(parts, provider, p.model));
    } else if (m.role === 'assistant') {
      const blocks: Block[] = [];
      if (m.content !== undefined && m.content !== '') blocks.push({ type: 'text', text: m.content });
      for (const c of m.toolCalls ?? []) {
        blocks.push({
          type: 'tool_use',
          id: c.id,
          name: c.name,
          input: typeof c.arguments === 'string' ? safeParse(c.arguments) : (c.arguments ?? {}),
        });
      }
      appendTurn(out, 'assistant', blocks);
    } else if (m.role === 'tool') {
      appendTurn(out, 'user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content }]);
    }
  }
  return out;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** The JSON body of a streaming Messages request. */
export function buildAnthropicBody(
  p: PreparedRequest,
  provider: string,
  defaultMaxTokens: number,
): Record<string, unknown> {
  noParam(provider, p, 'seed');
  const body: Record<string, unknown> = {
    model: p.model,
    max_tokens: p.maxOutputTokens ?? defaultMaxTokens,
    messages: anthropicMessages(p, provider),
    stream: true,
  };
  put(body, 'system', p.system);
  if (p.tools.length > 0) {
    body.tools = p.tools.map((t) => ({
      name: t.name,
      ...(t.description === undefined ? {} : { description: t.description }),
      input_schema: toolParameters(t.parameters),
    }));
  }
  if (p.toolChoice !== undefined) {
    body.tool_choice =
      typeof p.toolChoice === 'object'
        ? { type: 'tool', name: p.toolChoice.name }
        : { type: p.toolChoice === 'required' ? 'any' : p.toolChoice };
  }
  const outputConfig: Record<string, unknown> = {};
  put(outputConfig, 'effort', p.effort);
  if (p.schema !== undefined) outputConfig.format = { type: 'json_schema', schema: p.schema.schema };
  if (Object.keys(outputConfig).length > 0) body.output_config = outputConfig;
  put(body, 'temperature', p.temperature);
  put(body, 'top_p', p.topP);
  if (p.stop !== undefined) body.stop_sequences = [...p.stop];
  return body;
}

const STOP: Record<string, FinishReason> = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  max_tokens: 'length',
  tool_use: 'tool_calls',
  refusal: 'content_filter',
};

/**
 * Anthropic reports input in pieces across `message_start` and `message_delta`
 * and its `input_tokens` excludes cache reads and writes; ours includes them.
 * The tracker keeps the latest figure of each piece and emits the whole usage.
 */
function usageTracker() {
  const seen = { plain: 0, read: 0, write: 0, output: 0, any: false };
  return (raw: unknown): RawEvent | undefined => {
    if (!isObject(raw)) return undefined;
    for (const [key, field] of [
      ['input_tokens', 'plain'],
      ['cache_read_input_tokens', 'read'],
      ['cache_creation_input_tokens', 'write'],
      ['output_tokens', 'output'],
    ] as const) {
      const n = num(raw[key]);
      if (n !== undefined) {
        seen[field] = n;
        seen.any = true;
      }
    }
    if (!seen.any) return undefined;
    return {
      type: 'usage',
      usage: {
        inputTokens: seen.plain + seen.read + seen.write,
        cachedInputTokens: seen.read,
        cacheWriteTokens: seen.write,
        outputTokens: seen.output,
      },
    };
  };
}

/** Decode streamed Messages events. Ends at `message_stop`. */
export async function* decodeAnthropic(
  events: AsyncIterable<SseEvent>,
  provider: string,
  redact: (text: string) => string,
): AsyncGenerator<RawEvent, void, undefined> {
  const tools = new Map<number, number>();
  const usageEvent = usageTracker();
  let calls = 0;
  let stop: FinishReason | undefined;
  for await (const event of events) {
    let json: unknown;
    try {
      json = JSON.parse(event.data);
    } catch {
      throw streamError(provider, 'an event is not valid JSON', redact);
    }
    if (!isObject(json)) throw streamError(provider, 'an event is not a JSON object', redact);
    switch (json.type) {
      case 'message_start': {
        const message = isObject(json.message) ? json.message : {};
        const usage = usageEvent(message.usage);
        if (usage !== undefined) yield usage;
        break;
      }
      case 'content_block_start': {
        const block = isObject(json.content_block) ? json.content_block : {};
        if (block.type === 'tool_use' && typeof json.index === 'number') {
          tools.set(json.index, calls);
          yield {
            type: 'tool_call',
            index: calls++,
            id: typeof block.id === 'string' ? block.id : undefined,
            name: typeof block.name === 'string' ? block.name : undefined,
            argumentsDelta: '',
          };
        }
        break;
      }
      case 'content_block_delta': {
        const delta = isObject(json.delta) ? json.delta : {};
        if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text !== '') {
          yield { type: 'text', text: delta.text };
        } else if (
          delta.type === 'input_json_delta' &&
          typeof delta.partial_json === 'string' &&
          typeof json.index === 'number'
        ) {
          const index = tools.get(json.index);
          if (index !== undefined) yield { type: 'tool_call', index, argumentsDelta: delta.partial_json };
        }
        break;
      }
      case 'message_delta': {
        const delta = isObject(json.delta) ? json.delta : {};
        if (typeof delta.stop_reason === 'string') stop = STOP[delta.stop_reason] ?? 'other';
        const usage = usageEvent(json.usage);
        if (usage !== undefined) yield usage;
        break;
      }
      case 'message_stop':
        yield { type: 'finish', reason: stop ?? (calls > 0 ? 'tool_calls' : 'stop') };
        return;
      case 'error':
        throw streamProviderError(provider, json, redact);
      default:
        break;
    }
  }
}
