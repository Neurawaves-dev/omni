/**
 * A mock provider on 127.0.0.1 (node:http). It records every request, answers
 * from a queue of wire-neutral replies in the wire format under test, and
 * counts connections that were closed before the answer finished. No real
 * network is involved anywhere in the test suite.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encode, errorBody, type MockReply, type Wire } from './encoders.ts';

export type RecordedRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
};

export type Mock = {
  /** Replies for the next requests, in order. When the queue is empty a short "ok" is sent. */
  queue(...replies: MockReply[]): void;
  readonly requests: RecordedRequest[];
  /** Connections closed by the client before the reply finished. */
  closed(): number;
};

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

export class MockServer implements Mock {
  readonly requests: RecordedRequest[] = [];
  #replies: MockReply[] = [];
  #closed = 0;
  #server: Server;
  readonly url: string;
  readonly wire: Wire;
  readonly secret: string;

  private constructor(server: Server, url: string, wire: Wire, secret: string) {
    this.#server = server;
    this.url = url;
    this.wire = wire;
    this.secret = secret;
  }

  static async start(wire: Wire, secret: string): Promise<MockServer> {
    let self: MockServer | undefined;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        void self?.answer(req, res, Buffer.concat(chunks).toString('utf8'));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    self = new MockServer(server, `http://127.0.0.1:${port}`, wire, secret);
    return self;
  }

  queue(...replies: MockReply[]): void {
    this.#replies.push(...replies);
  }

  closed(): number {
    return this.#closed;
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  async answer(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    text: string,
  ): Promise<void> {
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Keep the empty object; the tests that care check the recorded body.
    }
    this.requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
    const reply = this.#replies.shift() ?? { text: ['ok'], usage: { input: 3, output: 1 } };
    let ended = false;
    res.on('close', () => {
      if (!ended) this.#closed++;
    });
    if (reply.status !== undefined) {
      res.writeHead(reply.status, {
        'content-type': 'application/json',
        ...(reply.retryAfter === undefined ? {} : { 'retry-after': String(reply.retryAfter) }),
      });
      ended = true;
      res.end(JSON.stringify(errorBody(this.wire, reply.status, this.secret)));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    for (const frame of encode(this.wire, reply)) {
      // Split each frame in two so every parser path sees a frame cut mid-line.
      const cut = Math.max(1, Math.floor(frame.length / 2));
      res.write(frame.slice(0, cut));
      await tick();
      res.write(frame.slice(cut));
      await tick();
    }
    if (reply.hang === true) return;
    ended = true;
    res.end();
  }
}
