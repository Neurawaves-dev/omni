#!/usr/bin/env node
/**
 * omni-acp serve: an ACP agent as an OpenAI-compatible model on 127.0.0.1.
 *
 *   omni-acp serve [--port 8790] [--model <id clients send>] [--prime <file.md>] -- kiro-cli acp --model claude-haiku-5.5
 *
 * Then point any OpenAI-compatible client at http://127.0.0.1:8790/v1 (Omni:
 * OMNI_MODEL_PRESET=acp). OMNI_ACP_TOKEN, when set, is required as the bearer
 * token. The agent runs in a scratch folder with no tools allowed.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acpProvider } from '../src/provider.ts';
import { serveOpenAi } from '../src/serve.ts';

const argv = process.argv.slice(2);
const split = argv.indexOf('--');
const own = split < 0 ? argv : argv.slice(0, split);
const command = split < 0 ? [] : argv.slice(split + 1);
const flag = (name: string) => {
  const i = own.indexOf(name);
  return i < 0 ? undefined : own[i + 1];
};

if (own[0] !== 'serve' || command.length === 0) {
  process.stderr.write('Usage: omni-acp serve [--port 8790] [--model <id>] [--prime <file>] -- <agent command...>\n');
  process.exit(2);
}
const prime = flag('--prime');
const cwd = mkdtempSync(join(tmpdir(), 'omni-acp-'));
const provider = acpProvider({
  command,
  cwd,
  ...(prime === undefined ? {} : { prime: readFileSync(prime, 'utf8') }),
  onStderr: (line) => process.env.OMNI_ACP_DEBUG === '1' && process.stderr.write(`[agent] ${line}\n`),
});
const t0 = performance.now();
await provider.warm();
const token = process.env.OMNI_ACP_TOKEN;
const served = await serveOpenAi({
  provider,
  model: flag('--model') ?? 'acp-agent',
  port: Number(flag('--port') ?? 8790),
  ...(token === undefined || token === '' ? {} : { token }),
});
process.stdout.write(`agent ready in ${Math.round(performance.now() - t0)} ms; serving ${served.url}\n`);
const stop = async () => {
  await served.close();
  await provider.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
