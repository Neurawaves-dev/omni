/**
 * The hosted engine's model endpoint (R15.8, design 15b):
 * `POST /api/engine/:id/chat/completions`, OpenAI-compatible and streaming,
 * called by the voice-agent platform, not by a page. The platform sends the
 * random per-session key the studio minted as its bearer; the route checks it
 * against the stored hash, meters the call for the session's user under the
 * studio, user and session caps (refused with 402 once the budget is spent),
 * gives the model the cue card with the scene summary the page last sent (and
 * a snapshot when a `snapshot` tool result asks for one), runs Muse Ember at
 * `minimal` effort by default, cuts the cues out of the stream and publishes
 * them, with their offsets in the spoken text, to the session's Durable
 * Object. The platform gets only speakable text.
 */

import { BUILTIN_ACTIONS, promptCard, type SceneSummary } from '@omni/live';
import {
  type ChatCompletionsHooks,
  createChatCompletionsHandler,
  EFFORTS,
  type Effort,
  type LlmRequest,
  type Message,
  workersAi,
} from '@omni/llm';
import { sha256Hex } from '../auth/password.ts';
import { Meter } from '../budget/meter.ts';
import { randomId } from '../db.ts';
import { errorResponse, studioError } from '../errors.ts';
import { readBytes } from '../http.ts';
import type { LiveSession } from '../live/session.ts';
import { meteredLlm } from '../proxy/metered-llm.ts';
import { noModel } from '../proxy/model.ts';
import type { Context } from '../router.ts';
import { cueFilter, EventPublisher } from './publish.ts';

/** Largest body the platform may send: the conversation and tool results, no inline media. */
export const MAX_ENGINE_BODY_BYTES = 1_000_000;

type HostedRow = {
  id: string;
  user_id: string;
  expires_at: number;
  engine: string;
  engine_key_hash: string | null;
};

const TOOL_RULE =
  'Tools: scene_state, snapshot, goto_step and reset_board act on the canvas. A tool call ends your spoken sentence, so visuals that belong to words stay inline cues.';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Constant-time comparison of two hex digests. */
function sameDigest(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const unauthenticated = () =>
  studioError('OMNI_STUDIO_UNAUTHENTICATED', 'The hosted engine key for this session is missing or wrong.', {
    hint: 'The platform must send the per-session key from session creation as `Authorization: Bearer <key>`.',
  });

export async function engineChat(ctx: Context): Promise<Response> {
  const { env, config, request } = ctx;
  const id = ctx.params.id ?? '';
  if (!/^[0-9a-f]{32}$/.test(id)) throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such live session.');
  const row = await env.DB.prepare(
    'SELECT id, user_id, expires_at, engine, engine_key_hash FROM live_sessions WHERE id = ?1',
  )
    .bind(id)
    .first<HostedRow>();
  if (row === null || row.engine !== 'hosted' || row.engine_key_hash === null) {
    throw studioError('OMNI_STUDIO_NOT_FOUND', 'No such hosted live session.');
  }
  const presented = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (presented === undefined || !sameDigest(await sha256Hex(presented), row.engine_key_hash)) throw unauthenticated();
  if (row.expires_at <= ctx.now) throw studioError('OMNI_STUDIO_SESSION_ENDED', 'This live session has expired.');
  const user = await env.DB.prepare('SELECT cap_micros, disabled FROM users WHERE id = ?1')
    .bind(row.user_id)
    .first<{ cap_micros: number | null; disabled: number }>();
  if (user === null || user.disabled !== 0) throw unauthenticated();
  if (config.models.length === 0) throw noModel();
  if (env.AI === undefined) {
    throw studioError('OMNI_STUDIO_NOT_CONFIGURED', 'The Workers AI binding (AI) is not configured.', {
      details: { missing: 'AI' },
    });
  }
  const body = await readBytes(request, MAX_ENGINE_BODY_BYTES);
  const extra = extraOf(body);
  if (typeof extra.omni_session === 'string' && extra.omni_session !== id) throw unauthenticated();
  const effort: Effort =
    typeof extra.omni_effort === 'string' && (EFFORTS as readonly string[]).includes(extra.omni_effort)
      ? (extra.omni_effort as Effort)
      : config.engineEffort;
  const lang =
    typeof extra.omni_lang === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(extra.omni_lang)
      ? extra.omni_lang
      : undefined;

  const stub = env.LIVE.get(env.LIVE.idFromName(id));
  const meter = new Meter({
    db: env.DB,
    limits: {
      capMicros: config.capMicros,
      userCapMicros: user.cap_micros ?? config.userCapMicros,
      sessionCapMicros: config.sessionCapMicros,
    },
    userId: row.user_id,
    sessionId: id,
    now: () => Date.now(),
    waitUntil: (p) => ctx.exec.waitUntil(p),
    onSessionSpend: async (spentMicros) => {
      await stub.meter({ spentMicros, capMicros: config.sessionCapMicros });
    },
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
  const reply = randomId();
  const publisher = new EventPublisher(
    (events) => stub.publish(events),
    (p) => ctx.exec.waitUntil(p),
  );
  const hooks: ChatCompletionsHooks = {
    beforeCall: async (h) => withContext(h.request, { stub, effort, ...(lang === undefined ? {} : { lang }) }),
    filterText: () => cueFilter(reply, publisher),
  };
  const forwarded = new Request(request.url, {
    method: 'POST',
    headers: request.headers,
    body,
    signal: request.signal,
  });
  // The platform names its own model; the studio serves its default (Muse Ember).
  const response = await createChatCompletionsHandler(provider, hooks, { model: () => config.models[0] ?? '' })(
    forwarded,
  );
  return refusal === undefined ? response : errorResponse(refusal);
}

/** `extra_body`, a platform's own `<name>_extra_body`, or the top-level fields where an SDK merged it. */
function extraOf(body: Uint8Array): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
    if (!isObject(parsed)) return {};
    if (isObject(parsed.extra_body)) return parsed.extra_body;
    const named = Object.keys(parsed).find((k) => k.endsWith('_extra_body') && isObject(parsed[k]));
    return named === undefined ? parsed : (parsed[named] as Record<string, unknown>);
  } catch {
    return {};
  }
}

const EMPTY_SUMMARY: SceneSummary = { width: 1280, height: 720, time: 0, nodes: [] };

function asSummary(value: unknown): SceneSummary {
  if (!isObject(value)) return EMPTY_SUMMARY;
  const { width, height, time, nodes } = value;
  if (typeof width !== 'number' || typeof height !== 'number' || !Array.isArray(nodes)) return EMPTY_SUMMARY;
  return { width, height, time: typeof time === 'number' ? time : 0, nodes: nodes as SceneSummary['nodes'] };
}

type Stub = Pick<DurableObjectStub<LiveSession>, 'summary' | 'snapshot'>;

/**
 * The request as the model gets it: the cue card with the scene the page last
 * sent, ahead of the platform's own instructions (its system messages stay
 * in the conversation); the session's effort; and the canvas snapshot when
 * the last message is a `snapshot` tool result. The platform's `stop` and
 * `seed` are dropped: the studio picks the model, and Muse Ember's endpoint
 * takes neither.
 */
export async function withContext(
  request: LlmRequest,
  o: { stub: Stub; effort: Effort; lang?: string },
): Promise<LlmRequest> {
  const summary = asSummary(await o.stub.summary());
  const card = promptCard({ actions: BUILTIN_ACTIONS, summary, ...(o.lang === undefined ? {} : { lang: o.lang }) });
  const system = [card, TOOL_RULE, request.system ?? ''].filter((s) => s !== '').join('\n\n');
  const messages = [...(request.messages ?? [])];
  const snap = snapshotId(messages);
  if (snap !== null) {
    const shot = (await o.stub.snapshot(snap)) as { mime: string; data: string } | null;
    if (shot !== null) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: `The ${snap} you asked for:` },
          { type: 'image', data: shot.data, mime: shot.mime },
        ],
      });
    }
  }
  const { stop: _stop, seed: _seed, ...rest } = request;
  return { ...rest, system, messages, effort: o.effort };
}

/** The snapshot id in the last message, when it is a tool result naming one. */
function snapshotId(messages: readonly Message[]): string | null {
  const last = messages[messages.length - 1];
  if (last?.role !== 'tool') return null;
  return /"snapshot"\s*:\s*\\?"(snap-\d{1,6})\\?"/.exec(last.content)?.[1] ?? null;
}
