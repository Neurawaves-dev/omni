/**
 * A client shaped like the OpenAI SDK, written for the tests (the `openai`
 * package is not a dependency): `client.chat.completions.create({ stream })`
 * returns the parsed JSON for a plain call, or an async iterable of chunks for
 * a streaming one, reading the response like the SDK does (server-sent events,
 * `data: [DONE]` ends the stream, an `error` object inside a frame throws).
 */

type Obj = Record<string, unknown>;

export class APIError extends Error {
  readonly status: number | undefined;
  readonly body: Obj;
  constructor(message: string, status: number | undefined, body: Obj) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export type Chunk = {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: {
    index: number;
    delta: { role?: string; content?: string | null; tool_calls?: Obj[] };
    finish_reason: string | null;
  }[];
  usage?: Obj;
};

export type Stream = AsyncIterable<Chunk> & { cancel(): Promise<void> };

interface Completions {
  create(params: Obj & { stream: true }): Promise<Stream>;
  create(params: Obj & { stream?: false | undefined }): Promise<Obj>;
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export class OpenAiShapedClient {
  readonly #baseURL: string;
  readonly #apiKey: string;
  readonly #fetch: FetchFn;

  constructor(options: { baseURL: string; apiKey: string; fetch: FetchFn }) {
    this.#baseURL = options.baseURL;
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch;
  }

  readonly chat: { completions: Completions } = {
    completions: { create: ((params: Obj) => this.#create(params)) as Completions['create'] },
  };

  async #create(params: Obj & { stream?: boolean }): Promise<unknown> {
    const res = await this.#fetch(`${this.#baseURL}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.#apiKey}` },
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as Obj;
      const message = (body.error as Obj | undefined)?.message;
      throw new APIError(typeof message === 'string' ? message : `HTTP ${res.status}`, res.status, body);
    }
    if (params.stream !== true) return res.json();
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    return {
      cancel: () => reader.cancel(),
      async *[Symbol.asyncIterator](): AsyncGenerator<Chunk> {
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          buffer += decoder.decode(value, { stream: true });
          let at = buffer.indexOf('\n\n');
          while (at >= 0) {
            const frame = buffer.slice(0, at);
            buffer = buffer.slice(at + 2);
            for (const line of frame.split('\n')) {
              if (!line.startsWith('data:')) continue;
              const data = line.slice(5).trim();
              if (data === '[DONE]') return;
              const json = JSON.parse(data) as Obj;
              if (json.error !== undefined) throw new APIError(String((json.error as Obj).message), undefined, json);
              yield json as unknown as Chunk;
            }
            at = buffer.indexOf('\n\n');
          }
        }
      },
    };
  }
}

export type Accumulated = {
  content: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  finishReason: string | null;
  usage: Obj | undefined;
  roles: string[];
  chunks: number;
};

/** What the SDK's stream helpers build from chunks: joined text, tool calls by index, finish reason, usage. */
export async function accumulate(stream: AsyncIterable<Chunk>): Promise<Accumulated> {
  const out: Accumulated = { content: '', toolCalls: [], finishReason: null, usage: undefined, roles: [], chunks: 0 };
  for await (const chunk of stream) {
    out.chunks++;
    if (chunk.usage !== undefined) out.usage = chunk.usage;
    for (const choice of chunk.choices) {
      if (choice.delta.role !== undefined) out.roles.push(choice.delta.role);
      if (typeof choice.delta.content === 'string') out.content += choice.delta.content;
      for (const call of choice.delta.tool_calls ?? []) {
        const index = Number(call.index);
        const at = out.toolCalls[index] ?? { id: '', name: '', arguments: '' };
        const fn = (call.function ?? {}) as Obj;
        if (typeof call.id === 'string') at.id = call.id;
        if (typeof fn.name === 'string') at.name = fn.name;
        if (typeof fn.arguments === 'string') at.arguments += fn.arguments;
        out.toolCalls[index] = at;
      }
      if (choice.finish_reason !== null) out.finishReason = choice.finish_reason;
    }
  }
  return out;
}
