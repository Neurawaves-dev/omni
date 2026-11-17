/**
 * The model proxy: POST /api/llm/chat/completions, OpenAI-compatible, served
 * by @omni/llm's createChatCompletionsHandler over Workers AI (the AI binding
 * with the gateway id), behind the session, CSRF and the budget ledger.
 */
import { createChatCompletionsHandler, workersAi } from '@omni/llm';
import { authed } from '../auth/routes.ts';
import { meterFor } from '../budget/for-request.ts';
import { errorResponse, studioError } from '../errors.ts';
import { readBytes } from '../http.ts';
import type { Context } from '../router.ts';
import { meteredLlm, resolveModel } from './metered-llm.ts';

/** No model is set: Omni's own engine and this proxy are off, and live lessons run on the hosted platform's own model. */
export const noModel = () =>
  studioError(
    'OMNI_STUDIO_NOT_CONFIGURED',
    "No model is configured for the studio's model proxy (STUDIO_MODELS is empty).",
    {
      details: { missing: 'STUDIO_MODELS' },
      hint: "Set `STUDIO_MODELS` to a model with a price row to turn on Omni's own engine; live lessons on the hosted platform need none.",
    },
  );

/** Largest chat-completions body: text and a few inline images. */
export const MAX_BODY_BYTES = 4_000_000;

export async function modelProxy(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const { env, config } = ctx;
  if (config.models.length === 0) throw noModel();
  if (env.AI === undefined) {
    throw studioError('OMNI_STUDIO_NOT_CONFIGURED', 'The Workers AI binding (AI) is not configured.', {
      details: { missing: 'AI' },
    });
  }
  const meter = await meterFor(ctx, session);
  // The handler reads the body itself; cap it first (inline images make bodies large, nothing else should).
  const body = await readBytes(ctx.request, MAX_BODY_BYTES);
  const request = new Request(ctx.request.url, {
    method: 'POST',
    headers: ctx.request.headers,
    body,
    signal: ctx.request.signal,
  });
  let refusal: unknown;
  const provider = meteredLlm(workersAi({ binding: env.AI, gatewayId: config.gatewayId }), {
    meter,
    models: config.models,
    defaultOutputTokens: config.defaultOutputTokens,
    maxOutputTokens: config.maxOutputTokens,
    onRefusal: (error) => {
      refusal ??= error;
    },
  });
  const response = await createChatCompletionsHandler(
    provider,
    {},
    {
      model: (requested) => {
        try {
          return resolveModel(requested, config.models);
        } catch (error) {
          refusal ??= error;
          throw error;
        }
      },
    },
  )(request);
  // The handler maps errors it does not know to 502; a budget or model refusal keeps its own status.
  return refusal === undefined ? response : errorResponse(refusal);
}
