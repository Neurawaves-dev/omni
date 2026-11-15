/**
 * An OpenAI Chat Completions request body to an LlmRequest. Unknown top-level
 * fields are ignored (platforms add their own); a known field that Omni
 * cannot honour (`n` above 1, `response_format: json_object`, a part type it
 * does not know) is a 400, never silently dropped.
 */
import { llmError } from '../errors.ts';
import {
  EFFORTS,
  type Effort,
  type LlmRequest,
  type Message,
  type OutputSchema,
  type Part,
  type ToolCall,
  type ToolChoice,
  type ToolSpec,
} from '../types.ts';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Body fields this handler reads or deliberately ignores; anything else is the platform's own `extra`. */
export const KNOWN_FIELDS = new Set([
  'model',
  'messages',
  'stream',
  'stream_options',
  'tools',
  'tool_choice',
  'response_format',
  'reasoning_effort',
  'reasoning',
  'max_tokens',
  'max_completion_tokens',
  'temperature',
  'top_p',
  'stop',
  'seed',
  'n',
  'user',
  'extra_body',
  'metadata',
  'store',
  'parallel_tool_calls',
  'frequency_penalty',
  'presence_penalty',
  'logprobs',
  'top_logprobs',
  'logit_bias',
  'service_tier',
  'prediction',
  'modalities',
]);

function bad(message: string, path?: string): never {
  throw llmError('OMNI_LLM_BAD_REQUEST', message, {
    details: { issues: [message] },
    ...(path === undefined ? {} : { path }),
  });
}

function textOf(content: unknown, at: string): string {
  if (typeof content === 'string') return content;
  if (content === null || content === undefined) return '';
  if (Array.isArray(content)) {
    return content
      .map((p, i) => {
        if (isObject(p) && p.type === 'text' && typeof p.text === 'string') return p.text;
        return bad(`${at}[${i}]: only text parts are allowed here`, at);
      })
      .join('');
  }
  return bad(`${at}: content must be a string or a list of text parts`, at);
}

function userParts(content: unknown, at: string): string | Part[] {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.length === 0)
    return bad(`${at}: a user message has text or a non-empty list of parts`, at);
  return content.map((raw, i): Part => {
    const where = `${at}[${i}]`;
    if (!isObject(raw)) return bad(`${where}: not a content part`, at);
    if (raw.type === 'text' && typeof raw.text === 'string') return { type: 'text', text: raw.text };
    if (raw.type === 'image_url') {
      const url = isObject(raw.image_url) ? raw.image_url.url : raw.image_url;
      if (typeof url !== 'string') return bad(`${where}: image_url needs a url`, at);
      return { type: 'image', url };
    }
    if (raw.type === 'video_url') {
      const url = isObject(raw.video_url) ? raw.video_url.url : raw.video_url;
      if (typeof url !== 'string') return bad(`${where}: video_url needs a url`, at);
      return { type: 'video', url };
    }
    if (raw.type === 'input_audio' && isObject(raw.input_audio)) {
      const { data, format } = raw.input_audio;
      if (typeof data !== 'string') return bad(`${where}: input_audio needs base64 data`, at);
      const f = typeof format === 'string' ? format : 'wav';
      return { type: 'audio', data, mime: `audio/${f === 'mp3' ? 'mpeg' : f}` };
    }
    return bad(
      `${where}: part type "${String(raw.type)}" is not supported (text, image_url, input_audio and video_url are)`,
      at,
    );
  });
}

function parseArguments(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? {};
  if (raw.trim() === '') return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function messagesOf(raw: unknown): Message[] {
  if (!Array.isArray(raw) || raw.length === 0) return bad('messages must be a non-empty list', 'messages');
  return raw.map((m, i): Message => {
    const at = `messages[${i}]`;
    if (!isObject(m)) return bad(`${at}: not a message`, at);
    switch (m.role) {
      case 'system':
      case 'developer':
        return { role: 'system', content: textOf(m.content, `${at}.content`) };
      case 'user':
        return { role: 'user', content: userParts(m.content, `${at}.content`) };
      case 'assistant': {
        const calls: ToolCall[] = [];
        if (Array.isArray(m.tool_calls)) {
          for (const [j, c] of m.tool_calls.entries()) {
            if (!isObject(c) || !isObject(c.function) || typeof c.function.name !== 'string')
              return bad(`${at}.tool_calls[${j}]: not a function call`, at);
            calls.push({
              id: typeof c.id === 'string' && c.id !== '' ? c.id : `call_${i}_${j}`,
              name: c.function.name,
              arguments: parseArguments(c.function.arguments),
            });
          }
        }
        const content = textOf(m.content, `${at}.content`);
        return {
          role: 'assistant',
          content: content === '' ? undefined : content,
          toolCalls: calls.length > 0 ? calls : undefined,
        };
      }
      case 'tool':
        return { role: 'tool', toolCallId: String(m.tool_call_id ?? ''), content: textOf(m.content, `${at}.content`) };
      default:
        return bad(`${at}: role "${String(m.role)}" is not supported`, at);
    }
  });
}

function toolsOf(raw: unknown): ToolSpec[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return bad('tools must be a list', 'tools');
  return raw.map((t, i): ToolSpec => {
    if (!isObject(t) || t.type !== 'function' || !isObject(t.function) || typeof t.function.name !== 'string') {
      return bad(`tools[${i}]: only function tools are supported`, 'tools');
    }
    const fn = t.function;
    return {
      name: fn.name as string,
      description: typeof fn.description === 'string' ? fn.description : undefined,
      parameters: isObject(fn.parameters) ? fn.parameters : undefined,
    };
  });
}

function choiceOf(raw: unknown): ToolChoice | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (raw === 'auto' || raw === 'none' || raw === 'required') return raw;
  if (isObject(raw) && raw.type === 'function' && isObject(raw.function) && typeof raw.function.name === 'string')
    return { name: raw.function.name };
  return bad('tool_choice must be auto, none, required or a function choice', 'tool_choice');
}

function schemaOf(raw: unknown): OutputSchema | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isObject(raw)) return bad('response_format must be an object', 'response_format');
  if (raw.type === 'text') return undefined;
  if (raw.type === 'json_schema' && isObject(raw.json_schema) && isObject(raw.json_schema.schema)) {
    const s = raw.json_schema;
    return {
      name: typeof s.name === 'string' ? s.name : undefined,
      schema: s.schema as Record<string, unknown>,
      description: typeof s.description === 'string' ? s.description : undefined,
      strict: typeof s.strict === 'boolean' ? s.strict : undefined,
    };
  }
  return bad(
    'response_format must be { type: "text" } or { type: "json_schema", json_schema: { schema } }; json_object is not supported',
    'response_format',
  );
}

function effortOf(body: Record<string, unknown>): Effort | undefined {
  const raw = body.reasoning_effort ?? (isObject(body.reasoning) ? body.reasoning.effort : undefined);
  if (raw === undefined || raw === null) return undefined;
  // "none" asks for no reasoning; the lowest level is the closest request Omni can make.
  if (raw === 'none') return 'minimal';
  if (typeof raw === 'string' && (EFFORTS as readonly string[]).includes(raw)) return raw as Effort;
  return bad(`reasoning_effort must be none or one of ${EFFORTS.join(', ')}`, 'reasoning_effort');
}

/** The LlmRequest for a Chat Completions body. `model` is empty when the body has none. */
export function parseChatBody(body: Record<string, unknown>): LlmRequest {
  if (body.n !== undefined && body.n !== 1) bad('n above 1 is not supported', 'n');
  const stop =
    body.stop === undefined || body.stop === null
      ? undefined
      : typeof body.stop === 'string'
        ? [body.stop]
        : Array.isArray(body.stop)
          ? (body.stop as string[])
          : bad('stop must be a string or a list', 'stop');
  const request: LlmRequest = {
    model: typeof body.model === 'string' ? body.model : '',
    messages: messagesOf(body.messages),
  };
  const tools = toolsOf(body.tools);
  if (tools !== undefined && tools.length > 0) request.tools = tools;
  const choice = choiceOf(body.tool_choice);
  if (choice !== undefined && tools !== undefined && tools.length > 0) request.toolChoice = choice;
  const schema = schemaOf(body.response_format);
  if (schema !== undefined) request.schema = schema;
  const effort = effortOf(body);
  if (effort !== undefined) request.effort = effort;
  const max = body.max_completion_tokens ?? body.max_tokens;
  if (typeof max === 'number') request.maxOutputTokens = max;
  if (typeof body.temperature === 'number') request.temperature = body.temperature;
  if (typeof body.top_p === 'number') request.topP = body.top_p;
  if (typeof body.seed === 'number') request.seed = body.seed;
  if (stop !== undefined && stop.length > 0) request.stop = stop;
  return request;
}

/** `extra_body` when the body has one, else every field that is not part of Chat Completions. */
export function extraOf(body: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isObject(body.extra_body)) return body.extra_body;
  const rest = Object.fromEntries(Object.entries(body).filter(([k]) => !KNOWN_FIELDS.has(k)));
  return Object.keys(rest).length > 0 ? rest : undefined;
}
