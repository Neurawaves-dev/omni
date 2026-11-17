/**
 * GET /api/config: what the live lesson page needs to know before it offers a
 * lesson, so it can say "not set up here" instead of failing on the first turn.
 * Booleans and public settings only: no secret, no key, no URL of a provider.
 */
import { requireSession } from '../auth/session.ts';
import { MICROS_PER_USD } from '../config.ts';
import { json } from '../http.ts';
import type { Context } from '../router.ts';

const set = (value: string | undefined): boolean => value !== undefined && value.trim() !== '';

export async function uiConfig(ctx: Context): Promise<Response> {
  await requireSession(ctx.env.DB, ctx.request, ctx.now);
  const { env, config } = ctx;
  return json({
    /** The model the lesson page asks for (the first of STUDIO_MODELS). */
    model: config.models[0],
    languages: ['en', 'ar'],
    engines: {
      /** Omni's own engine needs the model binding and the voice key. */
      omni: env.AI !== undefined && set(env.NEURAWAVES_API_KEY),
      /** The hosted agent needs its adapter's URL and key. */
      hosted: set(env.AGENT_ENGINE_URL) && set(env.AGENT_ENGINE_KEY),
    },
    /** Who writes a hosted lesson's replies: the platform's own model, or the studio's chat route. */
    hostedModel: config.hostedModel,
    limits: {
      lessonMinutes: Math.round(config.liveMs / 60_000),
      lessonCapUsd: config.sessionCapMicros / MICROS_PER_USD,
    },
  });
}
