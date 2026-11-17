/** GET /api/config: the live page's view of what this studio can do. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { Client, signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  // A fixed price, so the answer does not change on the day the launch price ends.
  studio = await start({ vars: { STUDIO_HOSTED_USD_PER_MINUTE: '0.05' } });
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
      languages: ['en', 'ar'],
      engines: { omni: true, hosted: true },
      // 60 minutes were allowed, and the $2 session cap pays for 40 of them at $0.05.
      hosted: { model: 'platform', usdPerMinute: 0.05, callMinutes: 40, holdUsd: 2 },
      limits: { lessonMinutes: 60, lessonCapUsd: 2 },
    });
  });

  it("offers only the hosted agent when no model is set for Omni's own engine, and takes its price from the config", async () => {
    const none = await start({ vars: { STUDIO_MODELS: '', STUDIO_HOSTED_USD_PER_MINUTE: '0.07' } });
    try {
      const { client } = await signedIn(none, 'cfg-none');
      const body = (await (await client.request('GET', '/api/config')).json()) as Record<string, unknown>;
      expect(body.model).toBeNull();
      expect(body.engines).toEqual({ omni: false, hosted: true });
      expect(body.hosted).toMatchObject({ model: 'platform', usdPerMinute: 0.07, callMinutes: 28 });
    } finally {
      await none.dispose();
    }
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
