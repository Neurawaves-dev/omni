/**
 * The hosted engine in platform mode (the default): the platform's own model answers, so the studio mints a session
 * with no model endpoint and no per-session key, offers only the tools that act on the page alone, and sets the call's
 * time limit. Nothing here reaches a chat route.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAKE_ENGINE_KEY, type LocalStudio } from '../scripts/local-runtime.ts';
import { readConfig } from '../src/config.ts';
import { callSeconds } from '../src/live/routes.ts';
import { signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start({ vars: { STUDIO_LIVE_MINUTES: '2' } });
});
afterAll(() => studio.dispose());

type Created = {
  id: string;
  engine: string;
  connection?: { url: string; token: string; expiresAt: number };
};

type MintBody = {
  llm?: unknown;
  tools: { type: string; function: { name: string } }[];
  language: string;
  voice?: string;
  instructions: string;
  maxDurationSeconds?: number;
};

describe('hosted engine, platform mode', () => {
  it('mints with no model endpoint, only goto_step, and a call limit from the session limit', async () => {
    const { client, id: userId } = await signedIn(studio, 'p1');
    const before = studio.engine.requests.length;
    const res = await client.request('POST', '/api/live/sessions', {
      engine: 'hosted',
      title: 'Triangles',
      language: 'ar',
      voice: 'voice-7',
      instructions: 'Teach the area of a triangle.',
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const created = (await res.json()) as Created;
    expect(created.engine).toBe('hosted');
    expect(created.connection).toMatchObject({ url: 'wss://room.engine.test', token: expect.stringMatching(/^join-/) });
    expect(studio.engine.requests).toHaveLength(before + 1);
    const minted = studio.engine.requests.at(-1) as (typeof studio.engine.requests)[number];
    expect(minted.headers.authorization).toBe(`Bearer ${FAKE_ENGINE_KEY}`);
    const body = minted.body as MintBody;
    expect(Object.keys(body).sort()).toEqual(['instructions', 'language', 'maxDurationSeconds', 'tools', 'voice']);
    expect(body).not.toHaveProperty('llm');
    expect(body.tools.map((t) => t.function.name)).toEqual(['goto_step']);
    expect(body).toMatchObject({
      language: 'ar',
      voice: 'voice-7',
      instructions: 'Teach the area of a triangle.',
      maxDurationSeconds: 120,
    });
    // No key exists for the chat route, and the page gets only what it needs to join.
    const row = await studio.db
      .prepare('SELECT user_id, engine, engine_key_hash, engine_session FROM live_sessions WHERE id = ?1')
      .bind(created.id)
      .first();
    expect(row).toEqual({ user_id: userId, engine: 'hosted', engine_key_hash: null, engine_session: 'call-1' });
    expect(JSON.stringify(created)).not.toContain(FAKE_ENGINE_KEY);
  });

  it('has no chat route for its sessions', async () => {
    const { client } = await signedIn(studio, 'p2');
    const created = (await (
      await client.request('POST', '/api/live/sessions', { engine: 'hosted' })
    ).json()) as Created;
    const res = await studio.fetch(`/api/engine/${created.id}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer anything-at-all-but-not-a-key' },
      body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('OMNI_STUDIO_NOT_FOUND');
    expect(studio.ai.runs.length).toBe(0);
  });
});

describe('STUDIO_HOSTED_MODEL and the call limit', () => {
  it('defaults to the platform model and accepts only platform or custom', () => {
    expect(readConfig({}).hostedModel).toBe('platform');
    expect(readConfig({ STUDIO_HOSTED_MODEL: 'custom' }).hostedModel).toBe('custom');
    expect(() => readConfig({ STUDIO_HOSTED_MODEL: 'both' })).toThrow(/platform or custom/);
  });

  it('limits the call to whole minutes between 1 and 60', () => {
    expect(callSeconds(2 * 60_000)).toBe(120);
    expect(callSeconds(90_000)).toBe(60);
    expect(callSeconds(30_000)).toBe(60);
    expect(callSeconds(60 * 60_000)).toBe(3600);
    expect(callSeconds(600 * 60_000)).toBe(3600);
  });
});
