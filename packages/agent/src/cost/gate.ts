/**
 * The threshold behind the cost preview: below it a command runs as it always
 * did; above it the command stops before it sends or renders anything, and
 * goes on only with `--yes` (CLI) or `confirm: true` (MCP).
 */
import { agentError } from '../errors.ts';
import type { Io } from '../framework/types.ts';
import { type Estimate, estimateLine } from './estimate.ts';

export const DEFAULT_MAX_USD = 0.5;
export const DEFAULT_MAX_RENDER_MINUTES = 10;
/** A render this long is worth an estimate line even under the limit. */
export const HEAVY_RENDER_SECONDS = 60;

export type Threshold = { usd: number; renderMinutes: number };

/** The flags every costly command takes. */
export const COST_FLAGS = {
  yes: {
    type: 'boolean',
    short: 'y',
    description: 'Go on when the estimate is over the limits (MCP: confirm: true).',
  },
  'max-usd': {
    type: 'number',
    min: 0,
    value: 'usd',
    description: `Stop and ask above this many US dollars (default ${DEFAULT_MAX_USD}, or OMNI_MAX_USD).`,
  },
  'max-render-minutes': {
    type: 'number',
    min: 0,
    value: 'min',
    description: `Stop and ask above this many minutes of render time (default ${DEFAULT_MAX_RENDER_MINUTES}, or OMNI_MAX_RENDER_MINUTES).`,
  },
} as const;

export type CostFlags = { yes: boolean; 'max-usd'?: number | undefined; 'max-render-minutes'?: number | undefined };

function fromEnv(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** The limits: a flag, else the environment variable, else the default. */
export function thresholdFor(
  flags: CostFlags,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Threshold {
  return {
    usd: flags['max-usd'] ?? fromEnv(env.OMNI_MAX_USD) ?? DEFAULT_MAX_USD,
    renderMinutes: flags['max-render-minutes'] ?? fromEnv(env.OMNI_MAX_RENDER_MINUTES) ?? DEFAULT_MAX_RENDER_MINUTES,
  };
}

/** Why an estimate is over the limits, one sentence each; empty when it is within them. */
export function exceeds(e: Estimate, t: Threshold): string[] {
  const reasons: string[] = [];
  if (e.usd > t.usd) reasons.push(`USD ${e.usd.toFixed(e.usd < 0.01 ? 4 : 2)} is over the limit of USD ${t.usd}`);
  if (!e.priced) reasons.push('a paid part has no known price, so the cost cannot be checked');
  if (e.renderSeconds > t.renderMinutes * 60) {
    reasons.push(`${(e.renderSeconds / 60).toFixed(1)} minutes of render time is over the limit of ${t.renderMinutes}`);
  }
  return reasons;
}

/**
 * Show the estimate and stop when it is over the limits. Paid steps always
 * print it (to stderr, so `--json` stdout stays clean: JSON carries it as
 * `estimate`); a render prints it when it is heavy. Throws OMNI_AGENT_COST
 * unless `flags.yes`. Returns the estimate.
 */
export function previewCost(
  io: Pick<Io, 'stderr'>,
  json: boolean,
  e: Estimate,
  flags: CostFlags,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Estimate {
  const threshold = thresholdFor(flags, env);
  const reasons = exceeds(e, threshold);
  if (reasons.length > 0 && !flags.yes) {
    throw agentError(
      'OMNI_AGENT_COST',
      `${estimateLine(e)}. Stopped before anything was sent or rendered: ${reasons.join('; ')}.`,
      { details: { estimate: e, threshold, reasons } },
    );
  }
  const show = e.step !== 'render' || e.renderSeconds >= HEAVY_RENDER_SECONDS || reasons.length > 0;
  if (show && !json) io.stderr(`${estimateLine(e)}\n`);
  return e;
}
