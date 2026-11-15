/**
 * Turns an LlmRequest into the checked form every wire builder reads:
 * `input` becomes messages, system text is joined, tool results are matched
 * to their calls, media parts are verified and the schema is checked. Every
 * problem is reported together in OMNI_LLM_BAD_REQUEST `details.issues`.
 */
import { assertSupported, mediaKindsOf } from './capabilities.ts';
import { llmError } from './errors.ts';
import { checkSchema } from './json-schema.ts';
import {
  type Capabilities,
  EFFORTS,
  type JsonSchema,
  type LlmRequest,
  type MediaKind,
  type Message,
  type ToolChoice,
  type ToolSpec,
} from './types.ts';

export type PreparedRequest = {
  model: string;
  /** All system text, joined with a blank line. */
  system: string | undefined;
  /** Conversation without system messages. */
  messages: Message[];
  tools: ToolSpec[];
  toolChoice: ToolChoice | undefined;
  schema:
    | { name: string; schema: JsonSchema; description: string | undefined; strict: boolean | undefined }
    | undefined;
  effort: LlmRequest['effort'];
  maxOutputTokens: number | undefined;
  temperature: number | undefined;
  topP: number | undefined;
  stop: readonly string[] | undefined;
  seed: number | undefined;
  signal: AbortSignal | undefined;
  media: Set<MediaKind>;
  usesTools: boolean;
};

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const KINDS = new Set(['image', 'audio', 'video']);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function mediaProblem(part: Record<string, unknown>): string | undefined {
  const kind = part.type as string;
  const hasUrl = typeof part.url === 'string' && part.url !== '';
  const hasData =
    typeof part.data === 'string' ? part.data !== '' : part.data instanceof Uint8Array && part.data.length > 0;
  if (hasUrl === hasData) return `a ${kind} part needs exactly one of \`url\` and \`data\``;
  if (hasData) {
    if (typeof part.mime !== 'string' || !part.mime.toLowerCase().startsWith(`${kind}/`)) {
      return `inline ${kind} data needs a \`mime\` that starts with "${kind}/"`;
    }
  } else if (
    part.mime !== undefined &&
    (typeof part.mime !== 'string' || !part.mime.toLowerCase().startsWith(`${kind}/`))
  ) {
    return `the \`mime\` of a ${kind} part must start with "${kind}/"`;
  }
  return undefined;
}

function collectMessages(input: readonly unknown[], issues: string[]): Message[] {
  const out: Message[] = [];
  const known = new Set<string>();
  input.forEach((raw, i) => {
    const at = `messages[${i}]`;
    const m = raw as Record<string, unknown> | null;
    if (typeof m !== 'object' || m === null || typeof m.role !== 'string' || !ROLES.has(m.role)) {
      issues.push(`${at}: role must be system, user, assistant or tool`);
      return;
    }
    if (m.role === 'system') {
      if (typeof m.content !== 'string') issues.push(`${at}: a system message has string content`);
    } else if (m.role === 'user') {
      if (typeof m.content === 'string') {
        // fine
      } else if (Array.isArray(m.content) && m.content.length > 0) {
        m.content.forEach((p: unknown, j: number) => {
          const part = p as Record<string, unknown> | null;
          if (typeof part !== 'object' || part === null) issues.push(`${at}.content[${j}]: not a part`);
          else if (part.type === 'text') {
            if (typeof part.text !== 'string') issues.push(`${at}.content[${j}]: a text part has string \`text\``);
          } else if (typeof part.type === 'string' && KINDS.has(part.type)) {
            const problem = mediaProblem(part);
            if (problem !== undefined) issues.push(`${at}.content[${j}]: ${problem}`);
          } else issues.push(`${at}.content[${j}]: part type must be text, image, audio or video`);
        });
      } else issues.push(`${at}: a user message has text or a non-empty list of parts`);
    } else if (m.role === 'assistant') {
      const calls = m.toolCalls;
      const hasText = typeof m.content === 'string' && m.content !== '';
      if (calls !== undefined && !Array.isArray(calls)) issues.push(`${at}: toolCalls must be a list`);
      else if (Array.isArray(calls)) {
        for (const c of calls as { id?: unknown; name?: unknown }[]) {
          if (typeof c?.id !== 'string' || c.id === '' || typeof c.name !== 'string' || c.name === '') {
            issues.push(`${at}: every tool call needs an id and a name`);
          } else if (known.has(c.id)) issues.push(`${at}: tool call id "${c.id}" is used twice`);
          else known.add(c.id);
        }
      }
      if (!hasText && !(Array.isArray(calls) && calls.length > 0))
        issues.push(`${at}: an assistant message has text or tool calls`);
    } else {
      if (typeof m.toolCallId !== 'string' || m.toolCallId === '')
        issues.push(`${at}: a tool message needs toolCallId`);
      else if (!known.has(m.toolCallId))
        issues.push(`${at}: toolCallId "${m.toolCallId}" matches no earlier assistant tool call`);
      if (typeof m.content !== 'string') issues.push(`${at}: a tool message has string content`);
    }
    out.push(m as unknown as Message);
  });
  return out;
}

/** Check a request and put it in the form the wire builders read. Throws OMNI_LLM_BAD_REQUEST or OMNI_LLM_BAD_SCHEMA. */
export function prepareRequest(request: LlmRequest): PreparedRequest {
  const issues: string[] = [];
  if (typeof request !== 'object' || request === null)
    throw llmError('OMNI_LLM_BAD_REQUEST', 'A request is an object.');
  if (typeof request.model !== 'string' || request.model.trim() === '') issues.push('model must be a non-empty string');
  const hasMessages = request.messages !== undefined;
  const hasInput = request.input !== undefined;
  if (hasMessages && hasInput) issues.push('give `messages` or `input`, not both');
  if (!hasMessages && !hasInput) issues.push('give `messages` or `input`');
  let list: readonly unknown[] = [];
  if (hasMessages) {
    if (Array.isArray(request.messages)) list = request.messages;
    else issues.push('messages must be a list');
  } else if (typeof request.input === 'string') {
    list = [{ role: 'user', content: request.input }];
  } else if (Array.isArray(request.input)) list = request.input;
  else if (hasInput) issues.push('input must be a string or a list of messages');
  if (list.length === 0 && (hasMessages || hasInput) && issues.length === 0) issues.push('the conversation is empty');
  const all = collectMessages(list, issues);

  const system: string[] = [];
  if (request.system !== undefined) {
    if (typeof request.system === 'string') system.push(request.system);
    else issues.push('system must be a string');
  }
  const messages: Message[] = [];
  for (const m of all) {
    if (m.role === 'system') system.push(m.content);
    else messages.push(m);
  }
  if (messages.length === 0 && issues.length === 0)
    issues.push('the conversation has no user, assistant or tool message');

  const tools: ToolSpec[] = [];
  if (request.tools !== undefined) {
    const names = new Set<string>();
    request.tools.forEach((t, i) => {
      if (typeof t?.name !== 'string' || !NAME.test(t.name))
        issues.push(`tools[${i}]: name must be 1-64 letters, digits, "_" or "-"`);
      else if (names.has(t.name)) issues.push(`tools[${i}]: name "${t.name}" is used twice`);
      else names.add(t.name);
      tools.push(t);
    });
  }
  const choice = request.toolChoice;
  if (choice !== undefined) {
    if (typeof choice === 'object' && choice !== null) {
      if (!tools.some((t) => t.name === choice.name))
        issues.push(`toolChoice names "${choice.name}", which is not in tools`);
    } else if (choice !== 'auto' && choice !== 'none' && choice !== 'required')
      issues.push('toolChoice must be auto, none, required or { name }');
    if ((choice === 'required' || typeof choice === 'object') && tools.length === 0)
      issues.push('toolChoice needs tools');
  }
  if (request.effort !== undefined && !EFFORTS.includes(request.effort)) {
    issues.push(`effort must be one of ${EFFORTS.join(', ')}`);
  }
  if (
    request.maxOutputTokens !== undefined &&
    !(Number.isInteger(request.maxOutputTokens) && request.maxOutputTokens > 0)
  ) {
    issues.push('maxOutputTokens must be a positive integer');
  }
  if (request.temperature !== undefined && !(isNum(request.temperature) && request.temperature >= 0))
    issues.push('temperature must be a number of 0 or more');
  if (request.topP !== undefined && !(isNum(request.topP) && request.topP > 0 && request.topP <= 1))
    issues.push('topP must be above 0 and at most 1');
  if (request.seed !== undefined && !Number.isInteger(request.seed)) issues.push('seed must be an integer');
  if (
    request.stop !== undefined &&
    !(Array.isArray(request.stop) && request.stop.every((s) => typeof s === 'string' && s !== ''))
  ) {
    issues.push('stop must be a list of non-empty strings');
  }
  let schema: PreparedRequest['schema'];
  if (request.schema !== undefined) {
    const name = request.schema.name ?? 'response';
    if (!NAME.test(name)) issues.push('schema.name must be 1-64 letters, digits, "_" or "-"');
    if (typeof request.schema.schema !== 'object' || request.schema.schema === null)
      issues.push('schema.schema must be a JSON schema object');
    else
      schema = {
        name,
        schema: request.schema.schema,
        description: request.schema.description,
        strict: request.schema.strict,
      };
  }

  if (issues.length > 0) {
    const first = issues[0] as string;
    throw llmError(
      'OMNI_LLM_BAD_REQUEST',
      `Bad model request: ${first}${issues.length > 1 ? ` (and ${issues.length - 1} more)` : ''}.`,
      {
        details: { issues },
      },
    );
  }
  if (schema !== undefined) checkSchema(schema.schema, 'schema');

  const media = mediaKindsOf({ messages });
  const usesTools =
    tools.length > 0 ||
    messages.some((m) => m.role === 'tool' || (m.role === 'assistant' && (m.toolCalls?.length ?? 0) > 0));
  return {
    model: request.model,
    system: system.length > 0 ? system.join('\n\n') : undefined,
    messages,
    tools,
    toolChoice: choice,
    schema,
    effort: request.effort,
    maxOutputTokens: request.maxOutputTokens,
    temperature: request.temperature,
    topP: request.topP,
    stop: request.stop,
    seed: request.seed,
    signal: request.signal,
    media,
    usesTools,
  };
}

/** `prepareRequest` plus the capability check for one provider and model. */
export function prepareFor(
  provider: string,
  request: LlmRequest,
  capabilities: (model: string) => Capabilities,
): PreparedRequest {
  const prepared = prepareRequest(request);
  assertSupported(provider, capabilities(prepared.model), prepared, prepared.media, prepared.usesTools);
  return prepared;
}
