/**
 * defineProvider: the pipeline every provider runs through. It checks the
 * request and its capabilities before anything is sent, merges usage, prices
 * the call, maps failures to OMNI_LLM_* errors without credentials, cancels
 * the upstream request when the consumer stops, and offers `complete`.
 */
import { isOmniError } from '@omni/core';
import { llmError } from './errors.ts';
import { abortedError, isAbort } from './http.ts';
import { costFor, type PriceRow } from './pricing.ts';
import { messageOf, type Redactor, redactor } from './redact.ts';
import { type PreparedRequest, prepareFor } from './request.ts';
import {
  type Capabilities,
  EMPTY_USAGE,
  type FinishReason,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type StreamEvent,
  type ToolCall,
  type Usage,
} from './types.ts';
import type { RawEvent } from './wire/shared.ts';

export type RunContext = { signal: AbortSignal; redact: Redactor };

export type ProviderSpec = {
  id: string;
  /** The price-table family (`meta`, `cloudflare`, `openrouter`, `anthropic`), or the id for providers without prices. */
  family: string;
  capabilities: (model: string) => Capabilities;
  /** Every credential the provider holds, for redaction. */
  secrets: readonly (string | undefined)[];
  prices?: readonly PriceRow[] | 'free' | undefined;
  /** Send the checked request and decode the answer. Throw OmniErrors; anything else is mapped. */
  run: (request: PreparedRequest, ctx: RunContext) => AsyncIterable<RawEvent>;
};

function mergeUsage(into: Usage, part: Partial<Omit<Usage, 'reported'>>): Usage {
  const next = { ...into, ...part, reported: true };
  if (part.totalTokens === undefined) next.totalTokens = next.inputTokens + next.outputTokens;
  return next;
}

/** Anything thrown while a request runs, as an OMNI_LLM_* error that carries no credential. */
function mapError(error: unknown, spec: ProviderSpec, redact: Redactor, signal: AbortSignal) {
  if (isOmniError(error)) return error;
  if (signal.aborted || isAbort(error)) return abortedError(spec.id);
  const reason = redact(messageOf(error));
  return llmError('OMNI_LLM_PROVIDER', `${spec.id} failed: ${reason}`, { details: { provider: spec.id, reason } });
}

/** Build a provider from its capability table, its secrets and its `run` function. */
export function defineProvider(spec: ProviderSpec): LlmProvider {
  const redact = redactor(spec.secrets);

  async function* stream(request: LlmRequest): AsyncGenerator<StreamEvent, void, undefined> {
    const prepared = prepareFor(spec.id, request, spec.capabilities);
    const controller = new AbortController();
    const outer = request.signal;
    const onAbort = () => controller.abort(outer?.reason);
    if (outer?.aborted) throw abortedError(spec.id);
    outer?.addEventListener('abort', onAbort, { once: true });
    let usage: Usage = EMPTY_USAGE;
    let providerUsd: number | undefined;
    let finish: FinishReason | undefined;
    try {
      for await (const raw of spec.run(prepared, { signal: controller.signal, redact })) {
        if (raw.type === 'usage') {
          usage = mergeUsage(usage, raw.usage);
          if (raw.providerUsd !== undefined) providerUsd = raw.providerUsd;
        } else if (raw.type === 'finish') {
          finish = raw.reason;
        } else yield raw;
      }
    } catch (error) {
      throw mapError(error, spec, redact, controller.signal);
    } finally {
      outer?.removeEventListener('abort', onAbort);
      controller.abort();
    }
    if (finish === undefined) {
      throw llmError(
        'OMNI_LLM_STREAM',
        `${spec.id} stream ended before the provider said it was done. The text so far is incomplete.`,
        {
          details: { provider: spec.id },
        },
      );
    }
    const cost = costFor(spec.family, prepared.model, usage, { prices: spec.prices, providerUsd });
    yield { type: 'usage', usage, cost };
    yield { type: 'finish', reason: finish };
  }

  async function complete(request: LlmRequest): Promise<LlmResult> {
    const result = await collect(stream(request));
    return { ...result, model: request.model, provider: spec.id };
  }

  return { id: spec.id, capabilities: spec.capabilities, stream, complete };
}

type Collected = Omit<LlmResult, 'model' | 'provider'>;

/** Read a stream to its end: text, tool calls (arguments parsed), usage, cost and finish reason. */
export async function collect(events: AsyncIterable<StreamEvent>): Promise<Collected> {
  let text = '';
  const calls = new Map<number, { id?: string | undefined; name?: string | undefined; args: string }>();
  let usage: Usage = EMPTY_USAGE;
  let cost: LlmResult['cost'] = { usd: 0, known: false, source: 'unknown' };
  let finishReason: FinishReason = 'other';
  for await (const event of events) {
    if (event.type === 'text') text += event.text;
    else if (event.type === 'tool_call') {
      const call = calls.get(event.index) ?? { args: '' };
      if (event.id !== undefined) call.id = event.id;
      if (event.name !== undefined) call.name = event.name;
      call.args += event.argumentsDelta;
      calls.set(event.index, call);
    } else if (event.type === 'usage') {
      usage = event.usage;
      cost = event.cost;
    } else finishReason = event.reason;
  }
  return { text, toolCalls: assembleToolCalls(calls), finishReason, usage, cost };
}

function assembleToolCalls(
  calls: ReadonlyMap<number, { id?: string | undefined; name?: string | undefined; args: string }>,
): ToolCall[] {
  return [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, call]) => {
      if (call.name === undefined || call.name === '') {
        throw llmError('OMNI_LLM_STREAM', `A streamed tool call (index ${index}) has no name.`, { details: { index } });
      }
      let args: unknown = {};
      if (call.args.trim() !== '') {
        try {
          args = JSON.parse(call.args);
        } catch {
          throw llmError('OMNI_LLM_BAD_TOOL_CALL', `The arguments of tool call "${call.name}" are not valid JSON.`, {
            details: { name: call.name, raw: call.args.slice(0, 2000) },
          });
        }
      }
      return { id: call.id ?? `call_${index}`, name: call.name, arguments: args };
    });
}
