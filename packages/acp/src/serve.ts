/**
 * Serve any @omni/llm provider (an ACP agent included) as an OpenAI-compatible
 * endpoint on 127.0.0.1: `POST /v1/chat/completions` (streamed or not) and
 * `GET /v1/models`. Anything that takes a base URL, Omni's studio and CLI
 * included, can then use the agent as its model. Bound to the loopback
 * interface only, with an optional bearer token.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createChatCompletionsHandler, type LlmProvider } from '@omni/llm';
import { acpError } from './errors.ts';

export type ServeOptions = {
  provider: LlmProvider;
  /** The model id clients see and send. */
  model: string;
  /** Port on 127.0.0.1; 0 picks a free one. Default 8790. */
  port?: number;
  /** When set, requests must send `Authorization: Bearer <token>`. */
  token?: string;
  /** Largest request body in bytes. Default 4 MB. */
  maxBody?: number;
};

export type Served = { url: string; port: number; server: Server; close(): Promise<void> };

async function body(req: IncomingMessage, max: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new Error('body too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};

export async function serveOpenAi(options: ServeOptions): Promise<Served> {
  const port = options.port ?? 8790;
  if (!(Number.isInteger(port) && port >= 0 && port < 65536)) {
    throw acpError('OMNI_ACP_BAD_OPTIONS', `port must be 0 to 65535, got ${port}.`);
  }
  const handler = createChatCompletionsHandler(options.provider, {}, { model: () => options.model });
  const max = options.maxBody ?? 4 * 1024 * 1024;
  const server = createServer(async (req, res) => {
    try {
      if (options.token !== undefined && req.headers.authorization !== `Bearer ${options.token}`) {
        json(res, 401, {
          error: { message: 'Missing or wrong bearer token.', type: 'invalid_request_error', code: 'unauthorized' },
        });
        return;
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && /\/models\/?$/.test(url.pathname)) {
        json(res, 200, {
          object: 'list',
          data: [{ id: options.model, object: 'model', owned_by: options.provider.id }],
        });
        return;
      }
      const text = req.method === 'POST' ? await body(req, max) : '';
      const response = await handler(
        new Request(url, {
          method: req.method ?? 'GET',
          headers: { 'content-type': String(req.headers['content-type'] ?? 'application/json') },
          ...(req.method === 'POST' ? { body: text } : {}),
        }),
      );
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      if (response.body === null) {
        res.end();
        return;
      }
      const reader = response.body.getReader();
      req.once('close', () => void reader.cancel().catch(() => {}));
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      res.end();
    } catch (error) {
      if (!res.headersSent)
        json(res, 400, { error: { message: (error as Error).message, type: 'invalid_request_error' } });
      else res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const address = server.address();
  const actual = typeof address === 'object' && address !== null ? address.port : port;
  return {
    url: `http://127.0.0.1:${actual}/v1`,
    port: actual,
    server,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
