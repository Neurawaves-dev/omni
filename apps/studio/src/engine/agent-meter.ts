/**
 * Metering a hosted call by time (T21d). With the platform's own model no
 * studio route sees a token, but the platform bills the call by the minute (its
 * speech recognition, model and voice together), so the studio meters the same
 * way: it reserves the call's longest duration at the per-minute rate when the
 * session is created, then settles by the real duration when the page ends it.
 * The call cannot run past its limit (the platform ends it there, see the
 * minting contract), so the reservation is an upper bound and the D7 cap holds
 * with the call still open. A call whose end the studio never hears about keeps
 * its reservation, which only over-counts.
 */
import type { StudioConfig } from '../config.ts';

/** The platform's call limit for a live session: whole minutes, from 1 to 60. */
export const callSeconds = (liveMs: number): number => Math.min(3600, Math.max(60, Math.floor(liveMs / 60_000) * 60));

/** Micro-dollars for `seconds` of a call at `rateMicrosPerMinute`, rounded up so it is never under-counted. */
export const callMicros = (seconds: number, rateMicrosPerMinute: number): number =>
  Math.ceil((seconds * rateMicrosPerMinute) / 60);

export type CallTerms = {
  /** The longest the call may run: the session's limit, cut to the whole minutes the per-session cap pays for (at least one). */
  seconds: number;
  /** Micro-dollars per minute. */
  rateMicros: number;
  /** What is reserved: the whole of `seconds`. */
  reserveMicros: number;
};

/** The terms of a new hosted call under this configuration. */
export function callTerms(
  config: Pick<StudioConfig, 'liveMs' | 'sessionCapMicros' | 'hostedMicrosPerMinute'>,
): CallTerms {
  const rateMicros = config.hostedMicrosPerMinute;
  const cappedMinutes = Math.floor(config.sessionCapMicros / rateMicros);
  const seconds = Math.max(60, Math.min(callSeconds(config.liveMs), cappedMinutes * 60));
  return { seconds, rateMicros, reserveMicros: callMicros(seconds, rateMicros) };
}

/** What a call that lasted from `startedAt` to `endedAt` costs: whole seconds, never more than the limit. */
export function callCost(
  terms: Pick<CallTerms, 'seconds' | 'rateMicros'>,
  startedAt: number,
  endedAt: number,
): { seconds: number; micros: number } {
  const seconds = Math.min(terms.seconds, Math.max(0, Math.ceil((endedAt - startedAt) / 1000)));
  return { seconds, micros: callMicros(seconds, terms.rateMicros) };
}
