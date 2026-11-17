/**
 * The Worker's bindings (wrangler.jsonc). Secrets are set with
 * `wrangler secret put` and never appear in the config, the code or a log.
 */
import type { AiBinding } from '@omni/llm';
import type { StudioVars } from './config.ts';
import type { LiveSession } from './live/session.ts';

export type Env = StudioVars & {
  /** The browser app: static files from dist/public (wrangler `assets`), served with the page's CSP. */
  ASSETS: Fetcher;
  /** Users, login sessions, login attempts, rate limits, the budget ledger, live sessions and render metadata. */
  DB: D1Database;
  /** Render files. */
  RENDERS: R2Bucket;
  /** One Durable Object per live session. */
  LIVE: DurableObjectNamespace<LiveSession>;
  /** Workers AI, routed through the AI Gateway in `AI_GATEWAY_ID`. */
  AI?: AiBinding;
  /** Secret: the Neurawaves developer key for the voice proxy. */
  NEURAWAVES_API_KEY?: string;
  /** Secrets for the hosted agent engine (T21b): its API base URL and key. Configured, never named. */
  AGENT_ENGINE_URL?: string;
  AGENT_ENGINE_KEY?: string;
};

/** Names of the Worker secrets. The bundle guard fails if a browser bundle mentions one. */
export const SECRET_NAMES = ['NEURAWAVES_API_KEY', 'AGENT_ENGINE_URL', 'AGENT_ENGINE_KEY'] as const;
