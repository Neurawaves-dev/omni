/**
 * LiveSession, one Durable Object per live lesson (design 21 and 15b). It
 * holds the session's state: who owns it and until when, the scene summary the
 * page last sent, the budget meter, and a numbered log of the events the
 * server published (cues cut out of a hosted engine's stream, in T21b). Pages
 * connect over a WebSocket (hibernatable, so idle sessions cost nothing) and
 * get every event in order, with a replay from `?after=<seq>` on reconnect.
 *
 * Only the studio Worker reaches it: the Worker checks the login, the origin
 * and that the session is the user's before it forwards the upgrade.
 *
 * Server to page: `hello` { session, seq, expiresAt, budget }, `cue` and other
 * published events { seq, type, ... }, `budget` { spentUsd, capUsd,
 * remainingUsd }, `pong`, `error` { code, message }, `ended`.
 * Page to server: `ping`, `summary` { summary } (at most 64 KB), `snapshot`
 * { id, mime, data } (a canvas picture for the hosted engine's `snapshot`
 * tool, base64, at most 120 KB; the last four are kept).
 */
import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env.ts';

export type LiveMeta = { id: string; userId: string; createdAt: number; expiresAt: number; capMicros: number };
export type MeterState = { spentMicros: number; capMicros: number };
/** A published event: a `type` and its JSON fields. The object adds `seq`. */
export type LiveEvent = { type: string; [field: string]: unknown };

/** Events kept for replay, and the limits on what may be published or sent. */
export const KEEP_EVENTS = 256;
export const MAX_EVENT_BYTES = 16_384;
export const MAX_PUBLISH = 64;
export const MAX_SUMMARY_BYTES = 65_536;
/** A canvas snapshot from the page (base64 text), and how many are kept. */
export const MAX_SNAPSHOT_CHARS = 120_000;
export const KEEP_SNAPSHOTS = 4;
const SNAPSHOT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const pad = (seq: number) => String(seq).padStart(12, '0');
const usd = (micros: number) => Math.round(micros) / 1_000_000;

function budgetOf(m: MeterState) {
  return {
    spentUsd: usd(m.spentMicros),
    capUsd: usd(m.capMicros),
    remainingUsd: usd(Math.max(0, m.capMicros - m.spentMicros)),
  };
}

export class LiveSession extends DurableObject<Env> {
  /** Set up a new session. Called once by the Worker when it creates the session. */
  async init(meta: LiveMeta): Promise<void> {
    await this.ctx.storage.put({
      meta,
      seq: 0,
      meter: { spentMicros: 0, capMicros: meta.capMicros } satisfies MeterState,
    });
    await this.ctx.storage.setAlarm(meta.expiresAt);
  }

  async info(): Promise<{
    meta: LiveMeta | null;
    seq: number;
    budget: ReturnType<typeof budgetOf> | null;
    sockets: number;
    hasSummary: boolean;
  }> {
    const got = await this.ctx.storage.get<LiveMeta | number | MeterState | unknown>([
      'meta',
      'seq',
      'meter',
      'summary',
    ]);
    const meter = got.get('meter') as MeterState | undefined;
    return {
      meta: (got.get('meta') as LiveMeta | undefined) ?? null,
      seq: (got.get('seq') as number | undefined) ?? 0,
      budget: meter === undefined ? null : budgetOf(meter),
      sockets: this.ctx.getWebSockets().length,
      hasSummary: got.get('summary') !== undefined,
    };
  }

  /** The scene summary the page last sent, for the model's context (T21b), or null. */
  async summary(): Promise<unknown> {
    return (await this.ctx.storage.get('summary')) ?? null;
  }

  /** A canvas snapshot the page sent for the `snapshot` tool, or null. */
  async snapshot(id: string): Promise<{ mime: string; data: string } | null> {
    if (typeof id !== 'string' || !/^snap-\d{1,6}$/.test(id)) return null;
    return (await this.ctx.storage.get<{ mime: string; data: string }>(`snapshot:${id}`)) ?? null;
  }

  /** Number events, keep the last KEEP_EVENTS for replay, and send them to every page. Returns their seqs. */
  async publish(events: LiveEvent[]): Promise<number[]> {
    if (!Array.isArray(events) || events.length === 0 || events.length > MAX_PUBLISH) {
      throw new RangeError(`publish takes 1 to ${MAX_PUBLISH} events`);
    }
    const texts: string[] = [];
    const entries: Record<string, string> = {};
    let seq = (await this.ctx.storage.get<number>('seq')) ?? 0;
    const seqs: number[] = [];
    for (const event of events) {
      if (typeof event?.type !== 'string' || event.type === '' || event.type === 'hello')
        throw new TypeError('An event needs a type.');
      const text = JSON.stringify({ ...event, seq: ++seq });
      if (text.length > MAX_EVENT_BYTES) throw new RangeError(`An event is over ${MAX_EVENT_BYTES} bytes.`);
      entries[`event:${pad(seq)}`] = text;
      texts.push(text);
      seqs.push(seq);
    }
    await this.ctx.storage.put({ ...entries, seq });
    const oldest = seq - KEEP_EVENTS;
    if (oldest >= 1) {
      const stale = await this.ctx.storage.list({ prefix: 'event:', end: `event:${pad(oldest + 1)}` });
      if (stale.size > 0) await this.ctx.storage.delete([...stale.keys()]);
    }
    for (const text of texts) this.#broadcast(text);
    return seqs;
  }

  /** Record the session's committed spend and tell the pages. */
  async meter(state: MeterState): Promise<void> {
    await this.ctx.storage.put('meter', state);
    this.#broadcast(JSON.stringify({ type: 'budget', ...budgetOf(state) }));
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== '/ws' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade.', { status: 426 });
    }
    const got = await this.ctx.storage.get<unknown>(['meta', 'seq', 'meter']);
    const meta = got.get('meta') as LiveMeta | undefined;
    if (meta === undefined) return new Response('Unknown session.', { status: 404 });
    if (meta.expiresAt <= Date.now()) return new Response('Session ended.', { status: 410 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    const seq = (got.get('seq') as number | undefined) ?? 0;
    const meter = got.get('meter') as MeterState | undefined;
    server.send(
      JSON.stringify({
        type: 'hello',
        session: meta.id,
        seq,
        expiresAt: meta.expiresAt,
        budget: meter === undefined ? null : budgetOf(meter),
      }),
    );
    const after = Number(url.searchParams.get('after') ?? Number.NaN);
    if (Number.isInteger(after) && after >= 0 && after < seq) {
      const missed = await this.ctx.storage.list<string>({ prefix: 'event:', start: `event:${pad(after + 1)}` });
      for (const text of missed.values()) server.send(text);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const reply = (body: unknown) => ws.send(JSON.stringify(body));
    if (typeof message !== 'string' || message.length > MAX_SNAPSHOT_CHARS + 1024) {
      reply({
        type: 'error',
        code: 'OMNI_STUDIO_BAD_REQUEST',
        message: 'Send JSON text of at most 64 KB (snapshots: 120 KB).',
      });
      return;
    }
    let data: { type?: unknown; summary?: unknown; id?: unknown; mime?: unknown; data?: unknown };
    try {
      data = JSON.parse(message) as typeof data;
    } catch {
      reply({ type: 'error', code: 'OMNI_STUDIO_BAD_REQUEST', message: 'The message is not JSON.' });
      return;
    }
    if (data?.type === 'ping') reply({ type: 'pong' });
    else if (data?.type === 'summary' && typeof data.summary === 'object' && data.summary !== null) {
      if (message.length > MAX_SUMMARY_BYTES) {
        reply({ type: 'error', code: 'OMNI_STUDIO_BAD_REQUEST', message: 'Send JSON text of at most 64 KB.' });
        return;
      }
      await this.ctx.storage.put('summary', data.summary);
      reply({ type: 'summary-saved' });
    } else if (
      data?.type === 'snapshot' &&
      typeof data.id === 'string' &&
      /^snap-\d{1,6}$/.test(data.id) &&
      typeof data.mime === 'string' &&
      SNAPSHOT_TYPES.has(data.mime) &&
      typeof data.data === 'string' &&
      data.data.length <= MAX_SNAPSHOT_CHARS &&
      /^[A-Za-z0-9+/]*={0,2}$/.test(data.data)
    ) {
      await this.#saveSnapshot(data.id, data.mime, data.data);
      reply({ type: 'snapshot-saved', id: data.id });
    } else reply({ type: 'error', code: 'OMNI_STUDIO_BAD_REQUEST', message: 'Unknown message type.' });
  }

  /** Keep the last KEEP_SNAPSHOTS snapshots: the endpoint attaches the one a tool result names. */
  async #saveSnapshot(id: string, mime: string, data: string): Promise<void> {
    const ids = ((await this.ctx.storage.get<string[]>('snapshots')) ?? []).filter((s) => s !== id);
    ids.push(id);
    const stale = ids.splice(0, Math.max(0, ids.length - KEEP_SNAPSHOTS));
    await this.ctx.storage.put({ [`snapshot:${id}`]: { mime, data }, snapshots: ids });
    if (stale.length > 0) await this.ctx.storage.delete(stale.map((s) => `snapshot:${s}`));
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // Already closed.
    }
  }

  /** The session's end: tell the pages and close their sockets. */
  override async alarm(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(JSON.stringify({ type: 'ended' }));
        ws.close(1000, 'session ended');
      } catch {
        // Gone already.
      }
    }
  }

  #broadcast(text: string): void {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // A socket that is closing; the runtime removes it.
      }
    }
  }
}
