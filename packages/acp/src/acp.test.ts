import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from '@omni/llm';
import { afterEach, describe, expect, it } from 'vitest';
import { AcpClient, allowTools } from './client.ts';
import { kiroCommand, writeKiroAgent } from './kiro.ts';
import { acpProvider } from './provider.ts';
import { serveOpenAi } from './serve.ts';

const FAKE = fileURLToPath(new URL('../test/fake-agent.mjs', import.meta.url));
const command = ['node', FAKE];
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

describe('AcpClient', () => {
  it('starts an agent, opens a session and streams a prompt to its stop reason', async () => {
    const client = new AcpClient({ command, cwd: tmpdir() });
    cleanup.push(() => client.close());
    await client.start();
    const { sessionId } = await client.newSession();
    const chunks: string[] = [];
    const gen = client.prompt(sessionId, 'hello');
    let step = await gen.next();
    while (step.done !== true) {
      if (step.value.kind === 'text') chunks.push(step.value.text);
      step = await gen.next();
    }
    expect(step.value).toBe('end_turn');
    expect(chunks.join('')).toBe('heard 1: hello.');
  });

  it('answers permission requests with the policy: allowed tools pass, others are refused', async () => {
    for (const [names, status] of [
      [['omni-live'], 'completed'],
      [['other'], 'failed'],
    ] as const) {
      const client = new AcpClient({ command, cwd: tmpdir(), permission: allowTools(names) });
      cleanup.push(() => client.close());
      await client.start();
      const { sessionId } = await client.newSession();
      const statuses: string[] = [];
      for await (const u of client.prompt(sessionId, 'use a tool'))
        if (u.kind === 'tool_update') statuses.push(u.status);
      expect(statuses).toEqual([status]);
    }
  });

  it('cancels the turn when the consumer stops early', async () => {
    const client = new AcpClient({ command, cwd: tmpdir() });
    cleanup.push(() => client.close());
    await client.start();
    const { sessionId } = await client.newSession();
    for await (const u of client.prompt(sessionId, 'slow one')) {
      if (u.kind === 'text') break;
    }
    // The session still answers the next prompt.
    let text = '';
    for await (const u of client.prompt(sessionId, 'again')) if (u.kind === 'text') text += u.text;
    expect(text).toContain('again');
  });
});

describe('acpProvider', () => {
  it('primes once, then sends only what the session has not seen, and sums metering', async () => {
    const provider = acpProvider({ command, cwd: tmpdir(), prime: 'You know about waves.' });
    cleanup.push(() => provider.close());
    const first = await collect(
      provider.stream({ model: 'm', system: 'card v1', messages: [{ role: 'user', content: 'first question' }] }),
    );
    expect(first.text).toBe('heard 2: first question.');
    const second = await collect(
      provider.stream({
        model: 'm',
        system: 'card v1',
        messages: [
          { role: 'user', content: 'first question' },
          { role: 'assistant', content: first.text },
          { role: 'user', content: 'second question' },
        ],
      }),
    );
    expect(second.text).toBe('heard 3: second question.');
    expect(provider.metering.units.credit).toBeCloseTo(0.75, 6);
    expect(provider.metering.turns).toBe(3);
  });

  it('serves the agent as an OpenAI-compatible endpoint on 127.0.0.1', async () => {
    const provider = acpProvider({ command, cwd: tmpdir() });
    cleanup.push(() => provider.close());
    const served = await serveOpenAi({ provider, model: 'agent', port: 0, token: 't0ken' });
    cleanup.push(() => served.close());
    expect(served.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    const refused = await fetch(`${served.url}/models`);
    expect(refused.status).toBe(401);
    const headers = { authorization: 'Bearer t0ken', 'content-type': 'application/json' };
    const models = (await (await fetch(`${served.url}/models`, { headers })).json()) as { data: { id: string }[] };
    expect(models.data[0]?.id).toBe('agent');
    const res = await fetch(`${served.url}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: 'agent', stream: false, messages: [{ role: 'user', content: 'ping' }] }),
    });
    const body = (await res.json()) as { choices: { message: { content: string } }[] };
    expect(body.choices[0]?.message.content).toBe('heard 2: ping.');
  });
});

describe('kiro helpers', () => {
  it('writes a local agent config that loads no global MCP servers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kiro-agent-'));
    const file = writeKiroAgent(dir, { name: 'omni-live', prompt: 'Know this.', tools: ['@omni-live'] });
    const config = JSON.parse(readFileSync(file, 'utf8'));
    expect(config).toMatchObject({
      name: 'omni-live',
      prompt: 'Know this.',
      includeMcpJson: false,
      allowedTools: ['@omni-live'],
    });
    expect(kiroCommand({ agent: 'omni-live', model: 'claude-haiku-5.5' })).toEqual([
      'kiro-cli',
      'acp',
      '--agent',
      'omni-live',
      '--model',
      'claude-haiku-5.5',
    ]);
  });
});
