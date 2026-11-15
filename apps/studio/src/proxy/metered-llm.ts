/**
 * A model provider that charges the ledger: before the inner provider is
 * called it checks the model against the allowlist, clamps the output tokens,
 * prices the call as an upper bound and reserves it; when the stream ends it
 * settles with the cost the provider reported. When that cost is unknown (the
 * client went away, the stream broke) the reservation stands, so the ledger
 * never under-counts. Refusals before anything is sent cost nothing.
 */
import { isOmniError } from '@omni/core';
import type { LlmProvider, LlmRequest, LlmResult, StreamEvent } from '@omni/llm';
import { collect } from '@omni/llm';
import { estimateModel, priceRow } from '../budget/estimate.ts';
import type { Meter, Ticket } from '../budget/meter.ts';
import { usdToMicros } from '../config.ts';
import { studioError } from '../errors.ts';

export type MeteredOptions = {
  meter: Meter;
  /** Models the studio serves; the first is used when the client names none. */
  models: readonly string[];
  defaultOutputTokens: number;
  maxOutputTokens: number;
  /** Receives the first studio error (budget, model) so the route can answer with its own status. */
  onRefusal: (error: unknown) => void;
};

/** Errors raised before a request reaches the model, or refused by it outright: nothing was generated. */
const NOT_CHARGED = new Set([
  'OMNI_LLM_BAD_REQUEST',
  'OMNI_LLM_BAD_SCHEMA',
  'OMNI_LLM_UNSUPPORTED',
  'OMNI_LLM_NO_CREDENTIALS',
  'OMNI_LLM_AUTH',
  'OMNI_LLM_RATE_LIMITED',
]);

export function resolveModel(requested: string | undefined, models: readonly string[]): string {
  const want = requested === undefined || requested === '' || requested === 'default' ? models[0] : requested;
  if (want === undefined || !models.includes(want)) {
    throw studioError('OMNI_STUDIO_MODEL_NOT_ALLOWED', `The studio does not serve ${requested ?? 'that model'}.`, {
      details: { model: requested ?? null, allowed: [...models] },
    });
  }
  return want;
}

export function meteredLlm(inner: LlmProvider, options: MeteredOptions): LlmProvider {
  async function* stream(request: LlmRequest): AsyncGenerator<StreamEvent, void, undefined> {
    let ticket: Ticket;
    let call: LlmRequest;
    try {
      const model = resolveModel(request.model, options.models);
      const row = priceRow(model);
      const outputTokens = Math.min(request.maxOutputTokens ?? options.defaultOutputTokens, options.maxOutputTokens);
      call = { ...request, model, maxOutputTokens: outputTokens };
      const estimate = estimateModel(call, row, outputTokens);
      ticket = await options.meter.reserve('model', model, estimate.micros);
    } catch (error) {
      options.onRefusal(error);
      throw error;
    }
    let actual: number | null = null;
    let started = false;
    try {
      for await (const event of inner.stream(call)) {
        started = true;
        if (event.type === 'usage' && event.cost.known) actual = usdToMicros(event.cost.usd);
        yield event;
      }
    } catch (error) {
      if (!started && isOmniError(error) && NOT_CHARGED.has(error.code)) actual = 0;
      throw error;
    } finally {
      await ticket.settle(actual);
    }
  }
  return {
    id: inner.id,
    capabilities: (model) => inner.capabilities(model),
    stream,
    complete: async (request): Promise<LlmResult> => ({
      ...(await collect(stream(request))),
      model: request.model,
      provider: inner.id,
    }),
  };
}
