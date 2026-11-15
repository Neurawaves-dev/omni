/**
 * A meter binds the ledger to one caller: who pays (user and, for a live
 * lesson, the session), under which limits, and what to do after a call
 * settles (tell the session's Durable Object, keep the Worker alive until the
 * write lands). Both proxies charge through it, and T21b's hosted-engine route
 * can build one for the platform's calls.
 */
import { microsToUsd } from '../config.ts';
import { type Db, randomId } from '../db.ts';
import { studioError } from '../errors.ts';
import { type Limits, type Reservation, reserve, settle, spend } from './ledger.ts';

export type MeterOptions = {
  db: Db;
  limits: Limits;
  userId: string;
  sessionId: string | null;
  now: () => number;
  /** Keep the Worker running until `promise` settles (`ctx.waitUntil`). */
  waitUntil: (promise: Promise<unknown>) => void;
  /** Called after each settlement with the session's committed spend. */
  onSessionSpend?: (spentMicros: number) => Promise<void>;
};

export type Ticket = {
  id: string;
  micros: number;
  /** Settle with the actual cost in micro-dollars, or null when it is unknown (the reservation is kept). */
  settle(actualMicros: number | null): Promise<void>;
};

export class Meter {
  readonly #o: MeterOptions;

  constructor(options: MeterOptions) {
    this.#o = options;
  }

  get sessionId(): string | null {
    return this.#o.sessionId;
  }

  /** Reserve a call's estimate, or throw OMNI_STUDIO_BUDGET (status 402) naming the cap it would cross. */
  async reserve(kind: Reservation['kind'], detail: string, micros: number): Promise<Ticket> {
    const o = this.#o;
    const id = randomId();
    const result = await reserve(
      o.db,
      o.limits,
      { id, userId: o.userId, sessionId: o.sessionId, kind, detail, micros },
      o.now(),
    );
    if (!result.ok) {
      const remaining = Math.max(0, result.capMicros - result.spentMicros);
      const label = result.scope === 'studio' ? 'the studio spend cap' : `the ${result.scope} spend limit`;
      throw studioError(
        'OMNI_STUDIO_BUDGET',
        `This call (up to $${microsToUsd(micros).toFixed(6)}) would cross ${label} ($${microsToUsd(result.capMicros).toFixed(2)}).`,
        {
          details: {
            status: 402,
            scope: result.scope,
            neededUsd: microsToUsd(micros),
            spentUsd: microsToUsd(result.spentMicros),
            capUsd: microsToUsd(result.capMicros),
            remainingUsd: microsToUsd(remaining),
          },
        },
      );
    }
    let done: Promise<void> | undefined;
    return {
      id,
      micros,
      settle: (actual) => {
        done ??= this.#settle(id, actual);
        return done;
      },
    };
  }

  async #settle(id: string, actual: number | null): Promise<void> {
    const o = this.#o;
    const work = (async () => {
      await settle(o.db, id, actual === null ? null : Math.max(0, Math.ceil(actual)), o.now());
      if (o.sessionId !== null && o.onSessionSpend !== undefined) {
        const s = await spend(o.db, o.userId, o.sessionId);
        await o.onSessionSpend(s.session ?? 0).catch(() => undefined);
      }
    })();
    o.waitUntil(work);
    await work;
  }
}
