/**
 * The live agent's tools as a stdio MCP server (the agent starts it). Each
 * call is relayed to the session's control server on 127.0.0.1, named by
 * OMNI_LIVE_URL and guarded by OMNI_LIVE_TOKEN. A minimal MCP: initialize,
 * tools/list and tools/call, one JSON message per line.
 */
import { createInterface } from 'node:readline';

const URL_BASE = process.env.OMNI_LIVE_URL ?? '';
const TOKEN = process.env.OMNI_LIVE_TOKEN ?? '';

const TOOLS = [
  {
    name: 'speak',
    description:
      'Queue the next 2 to 4 sentences of narration with cues in braces; they are voiced at once and each cue draws on the canvas at its word. Returns what is playing, how far ahead you are, cue problems to fix, and any interruption by the viewer.',
    inputSchema: {
      type: 'object',
      properties: { script: { type: 'string', description: 'Narration in the cue language.' } },
      required: ['script'],
    },
  },
  {
    name: 'look',
    description: 'The nodes on the canvas now: ids, kinds, positions and sizes.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const out = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);

async function call(name: string, args: Record<string, unknown>) {
  const res = await fetch(`${URL_BASE}/${name}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  return { content: [{ type: 'text', text }], isError: !res.ok };
}

createInterface({ input: process.stdin }).on('line', (line) => void handle(line));

async function handle(line: string): Promise<void> {
  let msg: { id?: number | string; method?: string; params?: Record<string, unknown> };
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = msg;
  if (method === 'initialize') {
    out({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: (params.protocolVersion as string | undefined) ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'omni-live', version: '0.0.0' },
      },
    });
  } else if (method === 'tools/list') {
    out({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  } else if (method === 'tools/call') {
    const name = String(params.name ?? '');
    try {
      if (!TOOLS.some((t) => t.name === name)) throw new Error(`unknown tool ${name}`);
      out({ jsonrpc: '2.0', id, result: await call(name, (params.arguments ?? {}) as Record<string, unknown>) });
    } catch (error) {
      out({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: (error as Error).message }], isError: true },
      });
    }
  } else if (method === 'ping') {
    out({ jsonrpc: '2.0', id, result: {} });
  } else if (id !== undefined && method !== undefined) {
    out({ jsonrpc: '2.0', id, error: { code: -32601, message: `${method} not supported` } });
  }
}
