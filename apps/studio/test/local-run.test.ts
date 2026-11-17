/** The local run: the studio on workerd serves the page, a login and one proxied chat call against the fake model. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { Client, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start();
});
afterAll(() => studio.dispose());

describe('local run', () => {
  it('serves the studio page and its script with a strict CSP', async () => {
    const page = await studio.fetch('/');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    const html = await page.text();
    expect(html).toContain('<div id="app">');
    const script = /src="(\/assets\/main-[^"]+\.js)"/.exec(html)?.[1] as string;
    const app = await studio.fetch(script);
    expect(app.headers.get('content-type')).toContain('javascript');
    // The sign-in call lives in a chunk the entry imports, so read the entry and what it imports.
    const entry = await app.text();
    const imported = [...entry.matchAll(/from"\.\/([\w-]+\.js)"/g)].map((m) => m[1] as string);
    const code = [entry];
    for (const name of imported) code.push(await (await studio.fetch(`/assets/${name}`)).text());
    expect(code.join('\n')).toContain('/api/auth/login');
    expect((await studio.fetch('/api/health')).status).toBe(200);
  });

  it('signs in and proxies one chat call to the fake model', async () => {
    await studio.addUser('judge', 'a-long-judge-password');
    const client = new Client(studio);
    const login = await client.login('judge', 'a-long-judge-password');
    expect(login.status).toBe(200);
    const chat = await client.request('POST', '/api/llm/chat/completions', {
      messages: [{ role: 'user', content: 'Say hello.' }],
    });
    expect(chat.status).toBe(200);
    const body = (await chat.json()) as { choices: { message: { content: string } }[]; model: string; usage: unknown };
    expect(body.choices[0]?.message.content).toBe('Hello from the fake model.');
    expect(body.model).toBe('meta/muse-ember-1.0');
    expect(studio.ai.runs).toHaveLength(1);
    expect(studio.ai.runs[0]?.gateway).toEqual({ id: 'omni' });
  });
});
