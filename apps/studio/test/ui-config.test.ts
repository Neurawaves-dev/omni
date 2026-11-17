/** GET /api/config: the live page's view of what this studio can do. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { Client, signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start();
});
afterAll(() => studio.dispose());

describe('GET /api/config', () => {
  it('needs a session', async () => {
    const res = await new Client(studio).request('GET', '/api/config');
    expect(res.status).toBe(401);
  });

  it('tells a signed-in user which engines are set up, the model and the limits', async () => {
    const { client } = await signedIn(studio, 'cfg-judge');
    const res = await client.request('GET', '/api/config');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      model: 'meta/muse-ember-1.0',
      hostedModel: 'platform',
      languages: ['en', 'ar'],
      engines: { omni: true, hosted: true },
      limits: { lessonMinutes: 60, lessonCapUsd: 2 },
    });
  });

  it('says an engine is missing when its secrets are, and never prints a secret', async () => {
    const bare = await start({ vars: { NEURAWAVES_API_KEY: '', AGENT_ENGINE_URL: '', AGENT_ENGINE_KEY: '   ' } });
    try {
      const { client } = await signedIn(bare, 'cfg-bare');
      const text = await (await client.request('GET', '/api/config')).text();
      expect(JSON.parse(text).engines).toEqual({ omni: false, hosted: false });
      expect(text).not.toMatch(/key|token|secret|https?:/i);
    } finally {
      await bare.dispose();
    }
  });
});
