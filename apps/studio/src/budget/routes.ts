/** GET /api/budget: the caller's spend and what is left, for the studio and for them. */
import { authed, usd } from '../auth/routes.ts';
import { json } from '../http.ts';
import type { Context } from '../router.ts';
import { liveSessionOf } from './for-request.ts';
import { spend } from './ledger.ts';

export async function budget(ctx: Context): Promise<Response> {
  const session = await authed(ctx);
  const liveId = ctx.url.searchParams.get('session');
  const live = liveId === null ? null : await liveSessionOf(ctx, session.user.id, liveId);
  const s = await spend(ctx.env.DB, session.user.id, live?.id ?? null);
  const { config } = ctx;
  const userCap = session.user.capMicros ?? config.userCapMicros;
  const scope = (spent: number, cap: number) => ({
    spentUsd: usd(spent),
    capUsd: usd(cap),
    remainingUsd: usd(Math.max(0, cap - spent)),
  });
  return json({
    studio: scope(s.studio, config.capMicros),
    user: scope(s.user, userCap),
    ...(live === null || s.session === null
      ? {}
      : { session: { id: live.id, ...scope(s.session, config.sessionCapMicros) } }),
  });
}
