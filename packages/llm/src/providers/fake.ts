/**
 * A scripted model for tests and offline runs. It replays replies you give it
 * (a list, or a function of the checked request), streams text in chunks you
 * choose, and records every request it receives. It supports everything by
 * default, so a test can stand it in for any provider and still switch a
 * capability off to exercise the refusal paths.
 */

import { resolveCapabilities } from '../capabilities.ts';
import { llmError } from '../errors.ts';
import { abortedError } from '../http.ts';
import type { PriceRow } from '../pricing.ts';
import { defineProvider } from '../provider.ts';
import type { PreparedRequest } from '../request.ts';
import { type Capabilities, EFFORTS, type FinishReason, type LlmProvider, type Usage } from '../types.ts';
import type { RawEvent } from '../wire/shared.ts';

export type FakeToolCall = { id?: string | undefined; name: string; arguments?: unknown };

export type FakeReply = {
  /** Text to stream. A list is streamed as exactly those chunks (to test tokens split across chunks). */
  text?: string | readonly string[] | undefined;
  toolCalls?: readonly FakeToolCall[] | undefined;
  /** Default `tool_calls` when there are tool calls, else `stop`. */
  finishReason?: FinishReason | undefined;
  /** Default: about one token per 4 characters of prompt and reply. */
  usage?: Partial<Omit<Usage, 'reported'>> | undefined;
  /** Thrown after the text and tool calls have streamed, to simulate a stream that fails. */
  error?: Error | undefined;
  /** A cost the "provider" reports in dollars, like OpenRouter does. */
  usd?: number | undefined;
  /** After the text and tool calls, wait until the request is aborted, then fail with OMNI_LLM_ABORTED. */
  hang?: boolean | undefined;
};

export type FakeScript =
  | readonly (FakeReply | string)[]
  | ((request: PreparedRequest, call: number) => FakeReply | string | Promise<FakeReply | string>);

export type FakeOptions = {
  /** Provider id. Default `fake`. */
  id?: string | undefined;
  script: FakeScript;
  /** Flags to change from "everything on". */
  capabilities?: Partial<Capabilities> | undefined;
  /** Characters per streamed chunk when `text` is a string. Default 5. */
  chunkSize?: number | undefined;
  prices?: readonly PriceRow[] | 'free' | undefined;
};

export type FakeLlm = LlmProvider & {
  /** Every checked request the fake received, in order. */
  readonly requests: PreparedRequest[];
  /** How many replies have been used. */
  readonly calls: () => number;
};

const EVERYTHING: Capabilities = {
  vision: true,
  audio: true,
  video: true,
  tools: true,
  jsonSchema: true,
  efforts: EFFORTS,
};

function chunksOf(text: string | readonly string[], size: number): string[] {
  if (typeof text !== 'string') return text.filter((c) => c !== '');
  const chars = Array.from(text);
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(''));
  return out;
}

function promptLength(p: PreparedRequest): number {
  let n = p.system?.length ?? 0;
  for (const m of p.messages) {
    if (m.role === 'user') {
      n +=
        typeof m.content === 'string'
          ? m.content.length
          : m.content.reduce((a, part) => a + (part.type === 'text' ? part.text.length : 16), 0);
    } else if (m.role === 'tool') n += m.content.length;
    else n += m.content?.length ?? 0;
  }
  return n;
}

export function fakeLlm(options: FakeOptions): FakeLlm {
  const requests: PreparedRequest[] = [];
  let used = 0;
  const size = Math.max(1, Math.floor(options.chunkSize ?? 5));
  const id = options.id ?? 'fake';
  const provider = defineProvider({
    id,
    family: id,
    capabilities: (model) => resolveCapabilities(model, { ...EVERYTHING, ...options.capabilities }),
    secrets: [],
    prices: options.prices ?? 'free',
    async *run(request, { signal }): AsyncGenerator<RawEvent, void, undefined> {
      requests.push(request);
      const call = used++;
      let reply: FakeReply | string | undefined;
      if (typeof options.script === 'function') reply = await options.script(request, call);
      else reply = options.script[call];
      if (reply === undefined) {
        throw llmError('OMNI_LLM_PROVIDER', `The fake provider has no scripted reply for call ${call + 1}.`, {
          details: { provider: id, fake: true, call },
        });
      }
      const r: FakeReply = typeof reply === 'string' ? { text: reply } : reply;
      let outChars = 0;
      for (const chunk of chunksOf(r.text ?? '', size)) {
        if (signal.aborted) throw abortedError(id);
        outChars += chunk.length;
        yield { type: 'text', text: chunk };
      }
      const calls = r.toolCalls ?? [];
      for (const [index, c] of calls.entries()) {
        if (signal.aborted) throw abortedError(id);
        const args = typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments ?? {});
        outChars += args.length;
        yield { type: 'tool_call', index, id: c.id ?? `call_${index}`, name: c.name, argumentsDelta: '' };
        const third = Math.max(1, Math.ceil(args.length / 3));
        for (let at = 0; at < args.length; at += third) {
          yield { type: 'tool_call', index, argumentsDelta: args.slice(at, at + third) };
        }
      }
      if (r.error !== undefined) throw r.error;
      if (r.hang === true) {
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          else signal.addEventListener('abort', () => resolve(), { once: true });
        });
        throw abortedError(id);
      }
      const input = Math.ceil(promptLength(request) / 4);
      const output = Math.ceil(outChars / 4);
      yield { type: 'usage', usage: { inputTokens: input, outputTokens: output, ...r.usage }, providerUsd: r.usd };
      yield { type: 'finish', reason: r.finishReason ?? (calls.length > 0 ? 'tool_calls' : 'stop') };
    },
  });
  return Object.assign(provider, { requests, calls: () => used }) as FakeLlm;
}
