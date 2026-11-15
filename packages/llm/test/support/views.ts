/**
 * A wire-neutral view of the request body a mock received, so one contract
 * suite can check what each provider sent (system text, the last user text,
 * tools, tool results, media counts, effort, schema) whatever the wire format.
 */
import type { Wire } from './encoders.ts';

export type RequestView = {
  model: string;
  system: string | undefined;
  lastUserText: string;
  effort: string | undefined;
  schemaName: string | undefined;
  schema: unknown;
  tools: string[];
  toolResults: { id: string; content: string }[];
  assistantToolCalls: { id: string; name: string; arguments: string }[];
  images: number;
  audios: number;
  videos: number;
  stream: boolean;
  maxTokens: number | undefined;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function chat(body: Obj): RequestView {
  const messages = list(body.messages).map(obj);
  const users = messages.filter((m) => m.role === 'user');
  const last = obj(users[users.length - 1]);
  const parts = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : list(last.content).map(obj);
  const count = (type: string) =>
    users.flatMap((m) => (Array.isArray(m.content) ? m.content.map(obj) : [])).filter((p) => p.type === type).length;
  const format = obj(obj(body.response_format).json_schema);
  return {
    model: str(body.model),
    system: str(messages.find((m) => m.role === 'system')?.content) || undefined,
    lastUserText: parts.map((p) => str(p.text)).join(''),
    effort: str(body.reasoning_effort) || str(obj(body.reasoning).effort) || undefined,
    schemaName: str(format.name) || undefined,
    schema: format.schema,
    tools: list(body.tools).map((t) => str(obj(obj(t).function).name)),
    toolResults: messages
      .filter((m) => m.role === 'tool')
      .map((m) => ({ id: str(m.tool_call_id), content: str(m.content) })),
    assistantToolCalls: messages
      .filter((m) => m.role === 'assistant')
      .flatMap((m) => list(m.tool_calls).map(obj))
      .map((c) => ({ id: str(c.id), name: str(obj(c.function).name), arguments: str(obj(c.function).arguments) })),
    images: count('image_url'),
    audios: count('input_audio'),
    videos: count('video_url'),
    stream: body.stream === true,
    maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined,
  };
}

function responses(body: Obj): RequestView {
  const items = list(body.input).map(obj);
  const users = items.filter((i) => i.type === 'message' && i.role === 'user');
  const last = obj(users[users.length - 1]);
  const parts = list(last.content).map(obj);
  const count = (type: string) => users.flatMap((m) => list(m.content).map(obj)).filter((p) => p.type === type).length;
  const format = obj(obj(body.text).format);
  return {
    model: str(body.model),
    system: str(body.instructions) || undefined,
    lastUserText: parts.map((p) => str(p.text)).join(''),
    effort: str(obj(body.reasoning).effort) || undefined,
    schemaName: str(format.name) || undefined,
    schema: format.schema,
    tools: list(body.tools).map((t) => str(obj(t).name)),
    toolResults: items
      .filter((i) => i.type === 'function_call_output')
      .map((i) => ({ id: str(i.call_id), content: str(i.output) })),
    assistantToolCalls: items
      .filter((i) => i.type === 'function_call')
      .map((i) => ({ id: str(i.call_id), name: str(i.name), arguments: str(i.arguments) })),
    images: count('input_image'),
    audios: count('input_audio'),
    videos: count('input_video'),
    stream: body.stream === true,
    maxTokens: typeof body.max_output_tokens === 'number' ? body.max_output_tokens : undefined,
  };
}

function anthropic(body: Obj): RequestView {
  const messages = list(body.messages).map(obj);
  const blocks = (m: Obj) => list(m.content).map(obj);
  const users = messages.filter((m) => m.role === 'user');
  const withText = users.filter((m) => blocks(m).some((b) => b.type === 'text'));
  const last = obj(withText[withText.length - 1]);
  const count = (type: string) => users.flatMap(blocks).filter((b) => b.type === type).length;
  const config = obj(body.output_config);
  return {
    model: str(body.model),
    system: str(body.system) || undefined,
    lastUserText: blocks(last)
      .filter((b) => b.type === 'text')
      .map((b) => str(b.text))
      .join(''),
    effort: str(config.effort) || undefined,
    schemaName: config.format === undefined ? undefined : 'json_schema',
    schema: obj(config.format).schema,
    tools: list(body.tools).map((t) => str(obj(t).name)),
    toolResults: users
      .flatMap(blocks)
      .filter((b) => b.type === 'tool_result')
      .map((b) => ({ id: str(b.tool_use_id), content: str(b.content) })),
    assistantToolCalls: messages
      .filter((m) => m.role === 'assistant')
      .flatMap(blocks)
      .filter((b) => b.type === 'tool_use')
      .map((b) => ({ id: str(b.id), name: str(b.name), arguments: JSON.stringify(b.input) })),
    images: count('image'),
    audios: 0,
    videos: 0,
    stream: body.stream === true,
    maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined,
  };
}

export function viewOf(wire: Wire, body: Obj): RequestView {
  return wire === 'chat' ? chat(body) : wire === 'responses' ? responses(body) : anthropic(body);
}
