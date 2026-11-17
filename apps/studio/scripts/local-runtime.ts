/**
 * The studio on the local Workers runtime (Miniflare, workerd), with fakes
 * for what cannot run locally: a scripted Workers AI binding, and the voice
 * API as a Node handler behind the Worker's outbound fetch. D1, R2, the
 * Durable Object and its WebSockets are the runtime's own. Used by the tests
 * and by `pnpm dev:fake`. Nothing here touches a Cloudflare account or the
 * network: workerd listens on 127.0.0.1 and every outbound fetch goes to the
 * fake.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { hashPassword } from '../src/auth/password.ts';
import type { Db } from '../src/db.ts';
import type { FakeReply } from '../test/fixtures/fake-ai.ts';
import { buildAll, DIST, PUBLIC, STUDIO } from './build.ts';

export const ORIGIN = 'https://studio.test';
export const VOICE_URL = 'https://voice.test';
export const FAKE_VOICE_KEY = 'fake-voice-key-for-tests';
/** The mock platform behind the hosted-engine minting contract. */
export const ENGINE_URL = 'https://engine.test';
export const FAKE_ENGINE_KEY = 'fake-engine-key-for-tests';

/** wrangler.jsonc without its comments. */
export function wranglerConfig(): {
  compatibility_date: string;
  compatibility_flags?: string[];
  vars: Record<string, string>;
} {
  const text = readFileSync(join(STUDIO, 'wrangler.jsonc'), 'utf8');
  const stripped = text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*/g, (_m, s: string | undefined) => s ?? '');
  return JSON.parse(stripped);
}

/** The statements of every migration, in order. */
export function migrationStatements(): string[] {
  const dir = join(STUDIO, 'migrations');
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .flatMap((f) =>
      readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n')
        .split(/;\s*\n/)
        .map((s) => s.trim())
        .filter((s) => s !== ''),
    );
}

export type VoiceRequest = { method: string; path: string; headers: Record<string, string>; body: Uint8Array };

/** What the fake voice API does with the next speech request. */
export type VoiceBehaviour = 'ok' | 'refuse' | 'error-event' | 'cut';

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** A valid WAV of silence at 8 kHz, 16-bit mono: 0.1 s unless told otherwise. */
function silentWav(seconds = 0.1): Uint8Array {
  const samples = Math.max(800, Math.round(8000 * seconds));
  const b = new Uint8Array(44 + samples * 2);
  const v = new DataView(b.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) b[at + i] = s.charCodeAt(i);
  };
  tag(0, 'RIFF');
  v.setUint32(4, 36 + samples * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, samples * 2, true);
  return b;
}

export class FakeVoice {
  readonly requests: VoiceRequest[] = [];
  next: VoiceBehaviour[] = [];
  /** The audio lasts as long as its words do (0.3 s a word), like a real voice. Tests keep the short clip. */
  paced = false;

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => {
      headers[k] = v;
    });
    const body = new Uint8Array(await request.arrayBuffer());
    this.requests.push({ method: request.method, path: url.pathname, headers, body });
    if (url.origin !== VOICE_URL)
      return new Response('The test network only reaches the fake voice API.', { status: 502 });
    if (headers.authorization !== `Bearer ${FAKE_VOICE_KEY}`) {
      return Response.json({ error: { code: 'invalid_api_key', message: 'bad key' } }, { status: 401 });
    }
    if (url.pathname === '/api/tts') {
      const behaviour = this.next.shift() ?? 'ok';
      if (behaviour === 'refuse') {
        return Response.json({ error: { code: 'credits_exhausted', message: 'No credits.' } }, { status: 402 });
      }
      const { text } = JSON.parse(new TextDecoder().decode(body)) as { text: string };
      const words = text
        .split(/\s+/)
        .filter(Boolean)
        .map((t, i) => ({ t, s: i * 0.3, e: i * 0.3 + 0.25 }));
      const wav = this.paced ? silentWav(words.length * 0.3 + 0.1) : silentWav();
      const parts = [
        sse('meta', {
          id: 'req_fake',
          timing: 'exact',
          format: 'wav',
          mime: 'audio/wav',
          sampleRate: 8000,
          model: 'standard',
        }),
        sse('audio', { seq: 0, mime: 'audio/wav', b64: Buffer.from(wav).toString('base64') }),
        sse('words', { words }),
      ];
      if (behaviour === 'error-event')
        parts.push(sse('error', { code: 'generation_failed', message: 'Upstream failed.' }));
      else if (behaviour !== 'cut') parts.push(sse('done', { durationMs: words.length * 300, charged: 1 }));
      return new Response(parts.join(''), { headers: { 'content-type': 'text/event-stream' } });
    }
    if (url.pathname === '/api/stt') {
      return Response.json({
        text: 'hello there',
        language: 'en',
        durationMs: 1500,
        turns: [
          {
            speaker: 0,
            words: [
              { t: 'hello', s: 0.1, e: 0.4 },
              { t: 'there', s: 0.5, e: 0.9 },
            ],
          },
        ],
      });
    }
    return Response.json({ error: { code: 'not_found', message: 'no route' } }, { status: 404 });
  }
}

/** What the mock platform does with the next minting request. */
export type EngineBehaviour = 'ok' | 'refuse' | 'bad-shape' | 'redirect';

/** A mock platform: it implements the minting contract (docs/contracts/hosted-engine.md) and records requests. */
export class FakeEngine {
  readonly requests: { method: string; path: string; headers: Record<string, string>; body: unknown }[] = [];
  next: EngineBehaviour[] = [];
  #count = 0;

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => {
      headers[k] = v;
    });
    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    this.requests.push({ method: request.method, path: url.pathname, headers, body });
    if (headers.authorization !== `Bearer ${FAKE_ENGINE_KEY}`) {
      return Response.json({ error: { code: 'unauthorized', message: 'bad key' } }, { status: 401 });
    }
    if (request.method !== 'POST' || url.pathname !== '/v1/sessions') {
      return Response.json({ error: { code: 'not_found', message: 'no route' } }, { status: 404 });
    }
    const behaviour = this.next.shift() ?? 'ok';
    if (behaviour === 'refuse') return Response.json({ error: { code: 'quota_exceeded' } }, { status: 429 });
    if (behaviour === 'redirect')
      return new Response(null, { status: 307, headers: { location: 'https://elsewhere.test/' } });
    const n = ++this.#count;
    if (behaviour === 'bad-shape') return Response.json({ id: `call-${n}`, url: 'http://insecure.test', token: 't' });
    return Response.json({
      id: `call-${n}`,
      url: 'wss://room.engine.test',
      token: `join-token-${n}-for-tests`,
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    });
  }
}

export class FakeAiControl {
  readonly runs: { model: string; inputs: Record<string, unknown>; gateway: unknown }[] = [];
  readonly replies: FakeReply[] = [];
  fallback: FakeReply = { text: ['Hello', ' from the fake model.'], usage: { input: 12, output: 6 } };

  queue(...replies: FakeReply[]): void {
    this.replies.push(...replies);
  }

  async handle(request: Request): Promise<Response> {
    const run = (await request.json()) as FakeAiControl['runs'][number];
    this.runs.push(run);
    return Response.json(this.replies.shift() ?? this.fallback);
  }
}

export type LocalStudio = {
  mf: Miniflare;
  url: URL;
  ai: FakeAiControl;
  voice: FakeVoice;
  engine: FakeEngine;
  db: Db;
  /** Request a studio path (the host is ignored). */
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** Insert a user with a PBKDF2 hash, as the seeding script does. Returns the id. */
  addUser(username: string, password: string, options?: { role?: 'judge' | 'owner'; capUsd?: number }): Promise<string>;
  dispose(): Promise<void>;
};

let built: Promise<unknown> | undefined;

export type LocalOptions = {
  /** Extra or changed vars. */
  vars?: Record<string, string>;
  /** Skip the build when dist/test-worker.js is fresh (the test setup builds once). */
  prebuilt?: boolean;
  port?: number;
  /**
   * A real hosted-engine adapter on loopback (`pnpm dev:hosted`): the Worker's requests to this origin go to it over
   * the network, in place of the mock platform. Only a 127.0.0.1 origin is accepted; every other outbound request
   * still goes to a fake, so nothing but the adapter on this machine is reached from the Worker.
   */
  engineUrl?: string;
  /** The key the Worker sends the adapter (AGENT_ENGINE_KEY). Default: the mock platform's. */
  engineKey?: string;
};

export async function startLocalStudio(options: LocalOptions = {}): Promise<LocalStudio> {
  if (options.prebuilt !== true) {
    built ??= buildAll({ test: true });
    await built;
  }
  const cfg = wranglerConfig();
  const loopback = options.engineUrl === undefined ? null : new URL(options.engineUrl);
  if (loopback !== null && loopback.hostname !== '127.0.0.1') {
    throw new Error('A real hosted-engine adapter is reached on 127.0.0.1 only.');
  }
  const ai = new FakeAiControl();
  const voice = new FakeVoice();
  const engine = new FakeEngine();
  // Miniflare 5 takes a new options shape; the documented v4 shape converts to it.
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: options.port ?? 0,
      workers: [
        {
          name: 'studio',
          modules: true,
          scriptPath: join(DIST, 'test-worker.js'),
          compatibilityDate: cfg.compatibility_date,
          compatibilityFlags: cfg.compatibility_flags ?? [],
          // The browser app, as wrangler's `assets` config sets it up: the Worker runs first and asks for files.
          assets: {
            directory: PUBLIC,
            binding: 'ASSETS',
            run_worker_first: true,
            routerConfig: { has_user_worker: true },
          },
          d1Databases: { DB: 'omni-studio' },
          r2Buckets: { RENDERS: 'omni-studio-renders' },
          durableObjects: { LIVE: { className: 'LiveSession', useSQLite: true } },
          bindings: {
            ...cfg.vars,
            // Omni's own engine and the model proxy need a model; the fake Workers AI binding serves this one.
            STUDIO_MODELS: 'meta/muse-ember-1.0',
            NEURAWAVES_BASE_URL: VOICE_URL,
            STUDIO_ORIGIN: ORIGIN,
            STUDIO_VOICE: 'test-voice',
            NEURAWAVES_API_KEY: FAKE_VOICE_KEY,
            AGENT_ENGINE_URL: loopback === null ? ENGINE_URL : loopback.origin,
            AGENT_ENGINE_KEY: options.engineKey ?? FAKE_ENGINE_KEY,
            ...options.vars,
          },
          serviceBindings: { FAKE_CONTROL: (request: Request) => ai.handle(request) },
          // Every outbound fetch goes to a fake: the mock platform, or the voice API (which refuses other hosts).
          outboundService: async (request: Request) => {
            const origin = new URL(request.url).origin;
            if (loopback !== null && origin === loopback.origin) {
              // The adapter on this machine: forwarded as it is, redirects left to the caller.
              const body =
                request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
              return fetch(request.url, {
                method: request.method,
                headers: request.headers,
                ...(body === undefined ? {} : { body }),
                redirect: 'manual',
              });
            }
            return origin === ENGINE_URL ? engine.handle(request) : voice.handle(request);
          },
        },
      ],
    }),
  );
  const url = await mf.ready;
  const db = (await mf.getD1Database('DB', 'studio')) as unknown as Db;
  for (const statement of migrationStatements()) await db.prepare(statement).run();
  return {
    mf,
    url,
    ai,
    voice,
    engine,
    db,
    fetch: (path, init) =>
      mf.dispatchFetch(new URL(path, url).toString(), init as never) as unknown as Promise<Response>,
    async addUser(username, password, o = {}) {
      const id = crypto.randomUUID().replace(/-/g, '');
      await db
        .prepare(
          'INSERT INTO users (id, username, password_hash, role, cap_micros, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
        )
        .bind(
          id,
          username,
          await hashPassword(password),
          o.role ?? 'judge',
          o.capUsd === undefined ? null : Math.round(o.capUsd * 1e6),
          Date.now(),
        )
        .run();
      return id;
    },
    dispose: () => mf.dispose(),
  };
}
