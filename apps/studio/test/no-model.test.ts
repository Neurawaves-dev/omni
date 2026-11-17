/**
 * With no model in STUDIO_MODELS (the default), Omni's own engine and the model proxy are off: /api/llm and the hosted
 * chat route refuse with a clear error that names the setting, and nothing is sent to the model. Live lessons run on
 * the hosted platform's own model, which needs no model here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { signedIn, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start({ vars: { STUDIO_MODELS: '' } });
});
afterAll(() => studio.dispose());

describe('no model configured', () => {
  it('refuses /api/llm and says which setting to set', async () => {
    const { client } = await signedIn(studio, 'nm1');
    const res = await client.request('POST', '/api/llm/chat/completions', {
      messages: [{ role: 'user', content: 'Say hello.' }],
    });
    expect(res.status).toBe(503);
    const error = (
      (await res.json()) as { error: { code: string; message: string; hint: string; details: { missing: string } } }
    ).error;
    expect(error).toMatchObject({ code: 'OMNI_STUDIO_NOT_CONFIGURED', details: { missing: 'STUDIO_MODELS' } });
    expect(error.message).toContain('STUDIO_MODELS is empty');
    expect(error.hint).toContain('STUDIO_MODELS');
    expect(studio.ai.runs).toHaveLength(0);
  });

  it("still starts a hosted lesson on the platform's own model", async () => {
    const { client } = await signedIn(studio, 'nm2');
    const res = await client.request('POST', '/api/live/sessions', { engine: 'hosted', language: 'en' });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(studio.ai.runs).toHaveLength(0);
  });

  it("refuses a hosted lesson that needs the studio's model, before the platform is asked", async () => {
    const custom = await start({ vars: { STUDIO_MODELS: '', STUDIO_HOSTED_MODEL: 'custom' } });
    try {
      const { client } = await signedIn(custom, 'nm3');
      const res = await client.request('POST', '/api/live/sessions', { engine: 'hosted' });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: { details: { missing: string } } }).error.details.missing).toBe(
        'STUDIO_MODELS',
      );
      expect(custom.engine.requests).toHaveLength(0);
      const config = (await (await client.request('GET', '/api/config')).json()) as { engines: { hosted: boolean } };
      expect(config.engines.hosted).toBe(false);
    } finally {
      await custom.dispose();
    }
  });
});
