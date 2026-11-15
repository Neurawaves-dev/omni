/**
 * Serve a fetch handler on 127.0.0.1 with node:http, so a test can talk to it
 * over a real socket: the body streams in network-sized pieces, and a client
 * that disconnects is seen by the handler.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Served = { url: string; stop(): Promise<void> };

export async function serve(handler: (request: Request) => Promise<Response>): Promise<Served> {
  const server: Server = createServer((req, res) => {
    void (async () => {
      const abort = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) abort.abort();
      });
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const url = `http://${req.headers.host}${req.url}`;
      const request = new Request(url, {
        method: req.method ?? 'GET',
        headers: req.headers as Record<string, string>,
        ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body: Buffer.concat(chunks) }),
        signal: abort.signal,
      });
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      const reader = response.body?.getReader();
      if (reader === undefined) return void res.end();
      res.on('close', () => void reader.cancel().catch(() => undefined));
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
        res.end();
      } catch {
        res.end();
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
