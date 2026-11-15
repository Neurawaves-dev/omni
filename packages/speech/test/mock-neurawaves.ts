/**
 * A local mock of the Neurawaves developer API, built from the contract
 * (docs/contracts/developer-api.md and tts-api.md in the Neurawaves repo):
 * POST /api/tts answers with the exact server-sent event format (meta, audio
 * chunks as base64 with seq, words with t/s/e, then done or error), and
 * POST /api/stt with the timestamps JSON. Key, browser and scope checks come
 * first, in the contract's order. It listens on 127.0.0.1 only, spends
 * nothing, and records every request for assertions.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type MockWord = { t: string; s: number; e: number };

/** What the mock speaks for a request body. */
export type MockSpeech = {
  audio: Uint8Array;
  format: 'mp3' | 'wav' | 'pcm' | 'opus';
  mime: string;
  sampleRate: number;
  words: MockWord[];
};

export type MockScenario =
  | { kind: 'ok'; speech?: MockSpeech }
  | {
      kind: 'refuse';
      status: number;
      code: string;
      message?: string;
      extra?: Record<string, unknown>;
      headers?: Record<string, string>;
    }
  | { kind: 'error-after-audio' }
  | { kind: 'cut' }
  | { kind: 'not-sse' };

export type RecordedRequest = { method: string; url: string; headers: IncomingMessage['headers']; body: Buffer };

export type MockOptions = {
  key: string;
  /** Scopes of the key. Default tts and stt. */
  scopes?: string[];
  /** Speech for a TTS body, when the scenario does not give one. */
  tts?: (body: Record<string, unknown>) => MockSpeech | Promise<MockSpeech>;
  /** Words for STT audio. */
  stt?: (audio: Buffer, fields: Record<string, string>) => MockWord[] | Promise<MockWord[]>;
  /** Bytes per SSE write, to split events across reads. Default 37. */
  writeBytes?: number;
};

const TTS_FIELDS = new Set([
  'text',
  'voiceId',
  'model',
  'speed',
  'lang',
  'wordTiming',
  'normalize',
  'normalizeLoudness',
  'volume',
  'expressiveness',
  'topP',
  'chunkLength',
  'latency',
  'format',
  'sampleRate',
  'mp3Bitrate',
]);

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

const refuse = (res: ServerResponse, status: number, code: string, message: string, extra = {}, headers = {}) =>
  json(res, status, { error: { code, message, ...extra } }, headers);

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const chunk of req) parts.push(chunk as Buffer);
  return Buffer.concat(parts);
}

/** Parse multipart/form-data into fields and files. */
function parseMultipart(
  body: Buffer,
  type: string,
): { fields: Record<string, string>; files: Record<string, { bytes: Buffer; filename: string; type: string }> } {
  const boundary = /boundary=([^;]+)/.exec(type)?.[1];
  const fields: Record<string, string> = {};
  const files: Record<string, { bytes: Buffer; filename: string; type: string }> = {};
  if (boundary === undefined) return { fields, files };
  const marker = Buffer.from(`--${boundary}`);
  let at = body.indexOf(marker);
  while (at >= 0) {
    const start = at + marker.length;
    if (body.subarray(start, start + 2).toString() === '--') break;
    const next = body.indexOf(marker, start);
    if (next < 0) break;
    const part = body.subarray(start + 2, next - 2);
    const split = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, split).toString('utf8');
    const content = part.subarray(split + 4);
    const name = /name="([^"]+)"/.exec(head)?.[1] ?? '';
    const filename = /filename="([^"]*)"/.exec(head)?.[1];
    if (filename === undefined) fields[name] = content.toString('utf8');
    else
      files[name] = { bytes: Buffer.from(content), filename, type: /Content-Type: ([^\r\n]+)/i.exec(head)?.[1] ?? '' };
    at = next;
  }
  return { fields, files };
}

export type Mock = {
  url: string;
  requests: RecordedRequest[];
  /** Scenarios for the next TTS or STT requests, in order; afterwards "ok". */
  queue(...scenarios: MockScenario[]): void;
  close(): Promise<void>;
};

export async function startMock(options: MockOptions): Promise<Mock> {
  const requests: RecordedRequest[] = [];
  const pending: MockScenario[] = [];
  const scopes = new Set(options.scopes ?? ['tts', 'stt']);
  const step = options.writeBytes ?? 37;

  async function sse(res: ServerResponse, events: [string, unknown][], close: 'end' | 'destroy') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
    const text = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('');
    const bytes = Buffer.from(text, 'utf8');
    for (let at = 0; at < bytes.length; at += step) {
      res.write(bytes.subarray(at, at + step));
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (close === 'destroy') res.destroy();
    else res.end();
  }

  async function tts(req: IncomingMessage, res: ServerResponse, body: Buffer): Promise<void> {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return refuse(res, 400, 'bad_request', 'Send JSON.');
    }
    if (body.length > 8192) return refuse(res, 400, 'invalid_body', 'The body is over 8 KB.');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
    } catch {
      return refuse(res, 400, 'bad_request', 'The body is not JSON.');
    }
    const unknown = Object.keys(parsed).filter((k) => !TTS_FIELDS.has(k));
    if (unknown.length > 0) return refuse(res, 400, 'invalid_body', `Unknown fields: ${unknown.join(', ')}.`);
    const text = parsed.text;
    if (typeof text !== 'string' || text.length === 0) return refuse(res, 400, 'invalid_body', 'text is required.');
    if (Buffer.byteLength(text, 'utf8') > 2000) return refuse(res, 413, 'text_too_long', 'text is over 2,000 bytes.');
    if (typeof parsed.voiceId !== 'string') return refuse(res, 404, 'voice_not_found', 'No such voice.');
    const scenario = pending.shift() ?? { kind: 'ok' };
    if (scenario.kind === 'refuse') {
      return refuse(
        res,
        scenario.status,
        scenario.code,
        scenario.message ?? 'Refused.',
        scenario.extra ?? {},
        scenario.headers ?? {},
      );
    }
    if (scenario.kind === 'not-sse') return json(res, 200, { ok: true });
    const speech =
      scenario.kind === 'ok' && scenario.speech !== undefined ? scenario.speech : await options.tts?.(parsed);
    if (speech === undefined) return refuse(res, 503, 'provider_key_missing', 'No speech configured.');
    const timing = parsed.wordTiming === true ? 'exact' : 'none';
    const events: [string, unknown][] = [
      [
        'meta',
        {
          id: `tts_${requests.length}`,
          model: parsed.model ?? 'standard',
          bytes: Buffer.byteLength(text, 'utf8'),
          timing,
          format: speech.format,
          mime: speech.mime,
          sampleRate: speech.sampleRate,
        },
      ],
    ];
    const chunk = 6000;
    const pieces = Math.max(1, Math.ceil(speech.audio.length / chunk));
    for (let seq = 0; seq < pieces; seq++) {
      const b64 = Buffer.from(speech.audio.subarray(seq * chunk, (seq + 1) * chunk)).toString('base64');
      events.push(['audio', { seq, mime: speech.mime, b64 }]);
      if (timing === 'exact') {
        // New words only, interleaved with the audio.
        const share = speech.words.slice(
          Math.floor((seq * speech.words.length) / pieces),
          Math.floor(((seq + 1) * speech.words.length) / pieces),
        );
        if (share.length > 0) events.push(['words', { words: share }]);
      }
      if (scenario.kind === 'error-after-audio' && seq === 0) {
        events.push(['error', { code: 'upstream_error', message: 'Speech generation failed.' }]);
        return sse(res, events, 'end');
      }
    }
    if (scenario.kind === 'cut') return sse(res, events, 'destroy');
    const durationMs = Math.round((speech.words[speech.words.length - 1]?.e ?? 0) * 1000);
    events.push([
      'done',
      {
        durationMs,
        allowance: { used: 10, limit: 1000, unit: 'bytes', resetsAt: '2026-11-16T00:00:00Z' },
        credits: {
          plan: 'studio',
          used: 3,
          limit: 5000,
          left: 4997,
          period: 'month',
          resetsAt: '2026-12-01T00:00:00Z',
        },
        charged: 3,
        wordTiming: timing === 'exact',
      },
    ]);
    return sse(res, events, 'end');
  }

  async function stt(req: IncomingMessage, res: ServerResponse, body: Buffer): Promise<void> {
    if (req.headers['content-length'] === undefined)
      return refuse(res, 400, 'bad_request', 'Content-Length is required.');
    const { fields, files } = parseMultipart(body, req.headers['content-type'] ?? '');
    const audio = files.audio;
    if (audio === undefined) return refuse(res, 400, 'invalid_body', 'audio is required.');
    const scenario = pending.shift() ?? { kind: 'ok' };
    if (scenario.kind === 'refuse') return refuse(res, scenario.status, scenario.code, scenario.message ?? 'Refused.');
    const words = (await options.stt?.(audio.bytes, fields)) ?? [];
    const timestamps = fields.timestamps === 'true';
    json(res, 200, {
      id: 'stt_1',
      durationMs: Math.round((words[words.length - 1]?.e ?? 0) * 1000),
      language: fields.language ?? 'en',
      text: words.map((w) => w.t).join(' '),
      speakers: timestamps ? 1 : 0,
      timestamps,
      turns: timestamps ? [{ speaker: 0, s: words[0]?.s ?? 0, e: words[words.length - 1]?.e ?? 0, words }] : [],
      allowance: { used: 8, limit: 900, unit: 'seconds', resetsAt: '2026-11-16T00:00:00Z' },
    });
  }

  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
    // The contract's order: browser headers first, then the key, then the scope.
    if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) {
      return refuse(res, 403, 'api_key_from_browser', 'Keys are for servers.');
    }
    const auth = req.headers.authorization ?? '';
    if (auth !== `Bearer ${options.key}`) {
      return refuse(res, 401, 'invalid_api_key', 'Invalid API key.', {}, { 'WWW-Authenticate': 'Bearer realm="api"' });
    }
    const scope = req.url === '/api/tts' ? 'tts' : req.url === '/api/stt' ? 'stt' : null;
    if (scope === null || req.method !== 'POST') return refuse(res, 404, 'not_found', 'No such route.');
    if (!scopes.has(scope)) {
      return refuse(
        res,
        403,
        'insufficient_scope',
        `The key lacks the ${scope} scope.`,
        { scope },
        {
          'WWW-Authenticate': 'Bearer realm="api", error="insufficient_scope"',
        },
      );
    }
    if (scope === 'tts') await tts(req, res, body);
    else await stt(req, res, body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    queue: (...scenarios) => pending.push(...scenarios),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
