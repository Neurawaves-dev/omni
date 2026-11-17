/**
 * Ask a model for JSON, check it against a schema and the caller's own
 * checks, and make one repair request that lists every problem. A second
 * failure throws OMNI_AGENT_BAD_STORYBOARD with the problems in
 * `details.issues`. Costs and usage add up over both calls.
 */
import {
  addCosts,
  addUsage,
  type Cost,
  type JsonSchema,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type Message,
  parseJsonText,
  type Usage,
  validateSchema,
} from '@omni/llm';
import { agentError } from '../errors.ts';

export type Problem = { path: string; message: string };

export type Asked<T> = { value: T; attempts: 1 | 2; usage: Usage; cost: Cost; model: string; provider: string };

const MAX_LISTED = 12;

function repairPrompt(problems: readonly Problem[]): string {
  const listed = problems.slice(0, MAX_LISTED).map((p) => `- ${p.path}: ${p.message}`);
  if (problems.length > MAX_LISTED) listed.push(`- and ${problems.length - MAX_LISTED} more`);
  return `Your previous reply has these problems:\n${listed.join('\n')}\nReply again with only the corrected JSON value: no prose and no code fence.`;
}

function problemsOf<T>(
  text: string,
  schema: JsonSchema,
  check: (value: T) => Problem[],
): { value?: T; problems: Problem[] } {
  const parsed = parseJsonText(text);
  if (!parsed.ok) return { problems: [{ path: '$', message: parsed.reason }] };
  const valid = validateSchema(schema, parsed.value);
  if (!valid.ok) return { problems: valid.issues };
  const problems = check(parsed.value as T);
  return problems.length === 0 ? { value: parsed.value as T, problems } : { problems };
}

export type AskRequest = {
  model: string;
  system: string;
  messages: readonly Message[];
  schema: JsonSchema;
  schemaName: string;
  effort?: LlmRequest['effort'] | undefined;
  maxOutputTokens?: number | undefined;
};

/** Call the model, check the answer, and repair once. `check` returns the problems of a schema-valid value. */
export async function askJson<T>(
  provider: LlmProvider,
  request: AskRequest,
  check: (value: T) => Problem[],
): Promise<Asked<T>> {
  const base = {
    model: request.model,
    system: request.system,
    schema: { name: request.schemaName, schema: request.schema },
    ...(request.effort === undefined ? {} : { effort: request.effort }),
    ...(request.maxOutputTokens === undefined ? {} : { maxOutputTokens: request.maxOutputTokens }),
  } satisfies Omit<LlmRequest, 'messages' | 'input'>;

  const first: LlmResult = await provider.complete({ ...base, messages: request.messages });
  const a = problemsOf(first.text, request.schema, check);
  if (a.problems.length === 0) return done(first, first, 1, a.value as T);

  const second: LlmResult = await provider.complete({
    ...base,
    messages: [
      ...request.messages,
      { role: 'assistant', content: first.text === '' ? '(empty)' : first.text },
      { role: 'user', content: repairPrompt(a.problems) },
    ],
  });
  const b = problemsOf(second.text, request.schema, check);
  if (b.problems.length === 0) return done(first, second, 2, b.value as T);
  const head = b.problems[0] as Problem;
  throw agentError(
    'OMNI_AGENT_BAD_STORYBOARD',
    `The model's storyboard is still invalid after one repair request: ${head.path} ${head.message}${b.problems.length > 1 ? ` (and ${b.problems.length - 1} more)` : ''}.`,
    { path: head.path, details: { issues: b.problems, attempts: 2, model: second.model, provider: second.provider } },
  );
}

function done<T>(one: LlmResult, last: LlmResult, attempts: 1 | 2, value: T): Asked<T> {
  return {
    value,
    attempts,
    usage: attempts === 1 ? one.usage : addUsage(one.usage, last.usage),
    cost: attempts === 1 ? one.cost : addCosts([one.cost, last.cost]),
    model: last.model,
    provider: last.provider,
  };
}
