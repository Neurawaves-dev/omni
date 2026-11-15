/**
 * Structured output: ask for JSON that matches a schema, validate it, and
 * when it does not match send one repair request that names every problem.
 * A second failure throws OMNI_LLM_SCHEMA_INVALID with the last answer.
 */
import { llmError } from './errors.ts';
import { type SchemaIssue, validateSchema } from './json-schema.ts';
import { addCosts, addUsage } from './pricing.ts';
import { prepareRequest } from './request.ts';
import type { FinishReason, LlmProvider, LlmRequest, LlmResult, OutputSchema } from './types.ts';

export type StructuredResult<T> = {
  value: T;
  /** The text the accepted answer came as. */
  text: string;
  /** 1, or 2 when the repair request was needed. */
  attempts: 1 | 2;
  /** Usage and cost add up over both attempts. */
  usage: LlmResult['usage'];
  cost: LlmResult['cost'];
  finishReason: FinishReason;
  model: string;
  provider: string;
};

const MAX_LISTED = 10;

/** JSON from model text: plain, inside a code fence, or the outermost `{...}` or `[...]`. */
export function parseJsonText(text: string): { ok: true; value: unknown } | { ok: false; reason: string } {
  const trimmed = text.trim();
  const fenced = /^```[A-Za-z0-9_-]*\s*\n([\s\S]*?)\n?```$/.exec(trimmed);
  const candidates = [fenced?.[1] ?? trimmed];
  const open = trimmed.search(/[{[]/);
  const close = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (open >= 0 && close > open) candidates.push(trimmed.slice(open, close + 1));
  let reason = 'the answer is empty';
  for (const candidate of candidates) {
    if (candidate.trim() === '') continue;
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch (error) {
      reason = error instanceof Error ? error.message : 'not valid JSON';
    }
  }
  return { ok: false, reason: `not valid JSON (${reason})` };
}

function problems(text: string, schema: OutputSchema): { value?: unknown; issues: SchemaIssue[] } {
  const parsed = parseJsonText(text);
  if (!parsed.ok) return { issues: [{ path: '$', message: parsed.reason }] };
  const result = validateSchema(schema.schema, parsed.value);
  return result.ok ? { value: parsed.value, issues: [] } : { issues: result.issues };
}

function repairPrompt(issues: readonly SchemaIssue[]): string {
  const listed = issues.slice(0, MAX_LISTED).map((i) => `- ${i.path}: ${i.message}`);
  if (issues.length > MAX_LISTED) listed.push(`- and ${issues.length - MAX_LISTED} more`);
  return `Your previous reply did not match the required JSON schema:\n${listed.join('\n')}\nReply again with only the corrected JSON value: no prose and no code fence.`;
}

/**
 * Complete a request whose `schema` is set and return the validated value.
 * `tools` are not allowed: a tool call is not JSON text.
 */
export async function completeStructured<T = unknown>(
  provider: LlmProvider,
  request: LlmRequest & { schema: OutputSchema },
): Promise<StructuredResult<T>> {
  if (request.schema === undefined) {
    throw llmError('OMNI_LLM_BAD_REQUEST', 'completeStructured needs `schema`.', {
      details: { issues: ['schema is missing'] },
    });
  }
  if (request.tools !== undefined && request.tools.length > 0) {
    throw llmError('OMNI_LLM_BAD_REQUEST', 'completeStructured does not take tools: a tool call is not JSON text.', {
      details: { issues: ['tools cannot be combined with completeStructured'] },
    });
  }
  const first = await provider.complete(request);
  const a = problems(first.text, request.schema);
  if (a.issues.length === 0) return done(first, first, 1, a.value);

  const prepared = prepareRequest(request);
  const second = await provider.complete({
    ...request,
    input: undefined,
    messages: [
      ...prepared.messages,
      { role: 'assistant', content: first.text === '' ? '(empty)' : first.text },
      { role: 'user', content: repairPrompt(a.issues) },
    ],
    system: prepared.system,
  });
  const b = problems(second.text, request.schema);
  if (b.issues.length === 0) return done(first, second, 2, b.value);
  throw llmError(
    'OMNI_LLM_SCHEMA_INVALID',
    `The model output does not match the schema after one repair attempt: ${b.issues[0]?.path} ${b.issues[0]?.message}.`,
    {
      details: { issues: b.issues, text: second.text.slice(0, 4000), attempts: 2 },
    },
  );

  function done(one: LlmResult, last: LlmResult, attempts: 1 | 2, value: unknown): StructuredResult<T> {
    return {
      value: value as T,
      text: last.text,
      attempts,
      usage: attempts === 1 ? one.usage : addUsage(one.usage, last.usage),
      cost: attempts === 1 ? one.cost : addCosts([one.cost, last.cost]),
      finishReason: last.finishReason,
      model: last.model,
      provider: last.provider,
    };
  }
}
