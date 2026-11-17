/**
 * GET /api/config: what the live lesson page needs to know before it offers a
 * lesson, so it can say "not set up here" instead of failing on the first turn.
 * Booleans and public settings only: no secret, no key, no URL of a provider.
 */
import { requireSession } from '../auth/session.ts';
import { MICROS_PER_USD } from '../config.ts';
import { callTerms } from '../engine/agent-meter.ts';
import { json } from '../http.ts';
import type { Context } from '../router.ts';

const set = (value: string | undefined): boolean => value !== undefined && value.trim() !== '';

export async function uiConfig(ctx: Context): Promise<Response> {
  await requireSession(ctx.env.DB, ctx.request, ctx.now);
  const { env, config } = ctx;
  const model = config.models[0] ?? null;
  const call = callTerms(config);
  return json({
    /** The model Omni's own engine asks for (the first of STUDIO_MODELS), or null: none is set and only the hosted agent is offered. */
    model,
    languages: ['en', 'ar'],
    engines: {
      /** Omni's own engine needs a model in STUDIO_MODELS, the model binding and the voice key. */
      omni: model !== null && env.AI !== undefined && set(env.NEURAWAVES_API_KEY),
      /** The hosted agent needs its adapter's URL and key (and, when the studio writes its replies, a model). */
      hosted:
        set(env.AGENT_ENGINE_URL) &&
        set(env.AGENT_ENGINE_KEY) &&
        (config.hostedModel === 'platform' || (model !== null && env.AI !== undefined)),
    },
    hosted: {
      /** Who writes a hosted lesson's replies: the platform's own model, or the studio's chat route. */
      model: config.hostedModel,
      /** What a minute of the hosted call costs, from STUDIO_HOSTED_USD_PER_MINUTE (or the platform's price of the day). */
      usdPerMinute: config.hostedMicrosPerMinute / MICROS_PER_USD,
      /** The longest a call runs, in minutes, and what is held against the budget while it does. */
      callMinutes: call.seconds / 60,
      holdUsd: call.reserveMicros / MICROS_PER_USD,
    },
    limits: {
      lessonMinutes: Math.round(config.liveMs / 60_000),
      lessonCapUsd: config.sessionCapMicros / MICROS_PER_USD,
    },
  });
}
