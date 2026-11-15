/**
 * One harness per provider configuration. Each starts its own mock (a node:http
 * server on 127.0.0.1, or a fake AI binding, or the scripted fake) and hands
 * the shared contract suite a provider that talks to it. The numbers a harness
 * declares are what that provider is documented to do; the suite checks them.
 */
import {
  anthropic,
  type Capabilities,
  cloudflareRest,
  type Effort,
  fakeLlm,
  type LlmProvider,
  meta,
  openaiCompatible,
  openrouter,
  type PreparedRequest,
  workersAi,
} from '../../src/index.ts';
import type { MockReply, Wire } from '../support/encoders.ts';
import { FakeAiBinding } from '../support/fake-binding.ts';
import { type Mock, MockServer } from '../support/mock-server.ts';
import { type RequestView, viewOf } from '../support/views.ts';

export type Running = {
  provider: LlmProvider;
  /** The credential the provider holds (a fake one); it must never appear in output. */
  secret: string;
  mock: Mock;
  views(): RequestView[];
  /** True when the first request carried the credential the way the vendor documents. */
  credentialSent(): boolean;
  stop(): Promise<void>;
};

export type Harness = {
  name: string;
  providerId: string;
  model: string;
  expectCaps: Partial<Capabilities>;
  image: boolean;
  audio: boolean;
  video: boolean;
  /** An effort the model takes, and how it is sent on the wire. */
  effort: Effort;
  /** An effort the model refuses. */
  badEffort: Effort;
  /** Does the wire report reasoning tokens. */
  reasoningTokens: boolean;
  /** The dollars a reply with the standard usage costs, and where the figure comes from. */
  cost: { usd: number; source: 'table' | 'provider' | 'free'; reported?: number };
  /** An HTTP provider: status errors and closed connections are observable. */
  http: boolean;
  /** `stop` and `seed` are accepted (else refused). */
  stopAndSeed: boolean;
  start(): Promise<Running>;
};

/** Standard usage of the suite's replies: 1000 in (200 cached), 500 out (100 reasoning). */
export const USAGE = { input: 1000, output: 500, cached: 200, reasoning: 100 } as const;

const ALL_FLAGS = { vision: true, audio: true, video: true, tools: true, jsonSchema: true } as const;
const EMBER_USD = (800 * 0.1 + 200 * 0.004 + 500 * 0.5) / 1_000_000;

async function http(
  wire: Wire,
  secret: string,
  make: (baseUrl: string) => LlmProvider,
  credentialSent: (headers: Record<string, unknown>) => boolean,
): Promise<Running> {
  const server = await MockServer.start(wire, secret);
  return {
    provider: make(server.url),
    secret,
    mock: server,
    views: () => server.requests.map((r) => viewOf(wire, r.body)),
    credentialSent: () =>
      credentialSent(server.requests[0]?.headers ?? {}) && !(server.requests[0]?.url ?? '').includes(secret),
    stop: () => server.stop(),
  };
}

function binding(wire: Wire, secret: string, make: (ai: FakeAiBinding) => LlmProvider): Running {
  const ai = new FakeAiBinding(wire, secret);
  return {
    provider: make(ai),
    secret,
    mock: ai,
    views: () => ai.requests.map((r) => viewOf(wire, r.body)),
    credentialSent: () => (ai.runs[0]?.options?.gateway as { id?: string } | undefined)?.id === 'omni-gw',
    stop: async () => undefined,
  };
}

const bearer = (secret: string) => (h: Record<string, unknown>) => h.authorization === `Bearer ${secret}`;

export const HARNESSES: Harness[] = [
  {
    name: 'openai-compatible (chat completions)',
    providerId: 'local',
    model: 'local-model',
    expectCaps: { ...ALL_FLAGS, efforts: ['low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'high',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: 0, source: 'free' },
    http: true,
    stopAndSeed: true,
    start: () => {
      const secret = 'zq9-local-secret-7d41e8a3c5';
      return http(
        'chat',
        secret,
        (url) =>
          openaiCompatible({
            id: 'local',
            baseUrl: `${url}/v1`,
            apiKey: secret,
            prices: 'free',
            capabilities: { ...ALL_FLAGS, efforts: ['low', 'high'] },
          }),
        bearer(secret),
      );
    },
  },
  {
    name: 'openai-compatible (responses)',
    providerId: 'local',
    model: 'local-model',
    expectCaps: { ...ALL_FLAGS, efforts: ['low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'high',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: 0, source: 'free' },
    http: true,
    stopAndSeed: false,
    start: () => {
      const secret = 'zq9-local-secret-7d41e8a3c5';
      return http(
        'responses',
        secret,
        (url) =>
          openaiCompatible({
            id: 'local',
            baseUrl: `${url}/v1`,
            apiKey: secret,
            format: 'responses',
            prices: 'free',
            capabilities: { ...ALL_FLAGS, efforts: ['low', 'high'] },
          }),
        bearer(secret),
      );
    },
  },
  {
    name: 'openrouter (chat)',
    providerId: 'openrouter',
    model: 'meta/muse-ember',
    expectCaps: { ...ALL_FLAGS, efforts: ['minimal', 'low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'minimal',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: 0.00042, source: 'provider', reported: 0.00042 },
    http: true,
    stopAndSeed: true,
    start: () => {
      const secret = 'orq4-router-secret-91be07c2d8';
      return http(
        'chat',
        secret,
        (url) =>
          openrouter({
            apiKey: secret,
            baseUrl: `${url}/api/v1`,
            referer: 'https://example.test',
            title: 'Omni test',
            capabilities: { efforts: ['minimal', 'low', 'high'] },
          }),
        bearer(secret),
      );
    },
  },
  {
    name: 'openrouter (responses)',
    providerId: 'openrouter',
    model: 'meta/muse-ember',
    expectCaps: { ...ALL_FLAGS, efforts: ['minimal', 'low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'minimal',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: 0.00042, source: 'provider', reported: 0.00042 },
    http: true,
    stopAndSeed: false,
    start: () => {
      const secret = 'orq4-router-secret-91be07c2d8';
      return http(
        'responses',
        secret,
        (url) =>
          openrouter({
            apiKey: secret,
            baseUrl: `${url}/api/v1`,
            format: 'responses',
            capabilities: { efforts: ['minimal', 'low', 'high'] },
          }),
        bearer(secret),
      );
    },
  },
  {
    name: 'cloudflare REST (chat completions)',
    providerId: 'cloudflare-rest',
    model: 'meta/muse-ember-1.0',
    expectCaps: { ...ALL_FLAGS, efforts: ['minimal', 'low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'low',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: EMBER_USD, source: 'table' },
    http: true,
    stopAndSeed: true,
    start: () => {
      const secret = 'cf9-rest-token-5a1d3e7b0c64';
      return http(
        'chat',
        secret,
        (url) =>
          cloudflareRest({
            accountId: 'acc123',
            apiToken: secret,
            gatewayId: 'omni-gw',
            baseUrl: `${url}/client/v4`,
            format: 'chat',
            capabilities: { efforts: ['minimal', 'low', 'high'] },
          }),
        (h) => h.authorization === `Bearer ${secret}` && h['cf-aig-gateway-id'] === 'omni-gw',
      );
    },
  },
  {
    name: 'cloudflare REST (responses)',
    providerId: 'cloudflare-rest',
    model: 'meta/muse-ember-1.0',
    expectCaps: { ...ALL_FLAGS, efforts: ['minimal', 'low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'low',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: EMBER_USD, source: 'table' },
    http: true,
    stopAndSeed: false,
    start: () => {
      const secret = 'cf9-rest-token-5a1d3e7b0c64';
      return http(
        'responses',
        secret,
        (url) =>
          cloudflareRest({
            accountId: 'acc123',
            apiToken: secret,
            gatewayId: 'omni-gw',
            baseUrl: `${url}/client/v4`,
            capabilities: { efforts: ['minimal', 'low', 'high'] },
          }),
        (h) => h.authorization === `Bearer ${secret}` && h['cf-aig-gateway-id'] === 'omni-gw',
      );
    },
  },
  {
    name: 'workers AI binding (chat completions)',
    providerId: 'workers-ai',
    model: 'meta/muse-ember-1.0',
    expectCaps: { ...ALL_FLAGS, efforts: ['minimal', 'low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'minimal',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: EMBER_USD, source: 'table' },
    http: false,
    stopAndSeed: true,
    start: async () =>
      binding('chat', 'wai-secret-never-used-3e8d', (ai) =>
        workersAi({
          binding: ai,
          gatewayId: 'omni-gw',
          format: 'chat',
          capabilities: { efforts: ['minimal', 'low', 'high'] },
        }),
      ),
  },
  {
    name: 'workers AI binding (responses)',
    providerId: 'workers-ai',
    model: 'meta/muse-ember-1.0',
    expectCaps: { ...ALL_FLAGS, efforts: ['minimal', 'low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'minimal',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: EMBER_USD, source: 'table' },
    http: false,
    stopAndSeed: false,
    start: async () =>
      binding('responses', 'wai-secret-never-used-3e8d', (ai) =>
        workersAi({ binding: ai, gatewayId: 'omni-gw', capabilities: { efforts: ['minimal', 'low', 'high'] } }),
      ),
  },
  {
    name: 'meta model API (responses)',
    providerId: 'meta',
    model: 'muse-ember-1.0',
    expectCaps: { ...ALL_FLAGS, efforts: ['minimal', 'low', 'high'] },
    image: true,
    audio: true,
    video: true,
    effort: 'minimal',
    badEffort: 'max',
    reasoningTokens: true,
    cost: { usd: EMBER_USD, source: 'table' },
    http: true,
    stopAndSeed: false,
    start: () => {
      const secret = 'mm7-model-api-key-b3c90f1a62';
      return http(
        'responses',
        secret,
        (url) => meta({ apiKey: secret, baseUrl: `${url}/v1`, capabilities: { efforts: ['minimal', 'low', 'high'] } }),
        bearer(secret),
      );
    },
  },
  {
    name: 'anthropic (messages)',
    providerId: 'anthropic',
    model: 'claude-sonnet-5-5',
    expectCaps: {
      vision: true,
      audio: false,
      video: false,
      tools: true,
      jsonSchema: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    image: true,
    audio: false,
    video: false,
    effort: 'xhigh',
    badEffort: 'minimal',
    reasoningTokens: false,
    cost: { usd: (800 * 2 + 200 * 0.1 + 500 * 10) / 1_000_000, source: 'table' },
    http: true,
    stopAndSeed: false,
    start: () => {
      const secret = 'an5-claude-key-0d6f2b9e41a7';
      return http(
        'anthropic',
        secret,
        (url) => anthropic({ apiKey: secret, baseUrl: url }),
        (h) => h['x-api-key'] === secret && h['anthropic-version'] === '2023-06-01',
      );
    },
  },
  {
    name: 'scripted fake',
    providerId: 'fake',
    model: 'fake-model',
    expectCaps: { ...ALL_FLAGS, efforts: ['minimal', 'max'] },
    image: true,
    audio: true,
    video: true,
    effort: 'max',
    badEffort: 'low',
    reasoningTokens: true,
    cost: { usd: 0, source: 'free' },
    http: false,
    stopAndSeed: true,
    start: async () => {
      const queue: MockReply[] = [];
      const requests: PreparedRequest[] = [];
      const fake = fakeLlm({
        capabilities: { efforts: ['minimal', 'max'] },
        script: (request) => {
          requests.push(request);
          const r = queue.shift() ?? { text: ['ok'], usage: { input: 3, output: 1 } };
          return {
            text: r.text,
            toolCalls: r.toolCalls?.map((c) => ({ id: c.id, name: c.name, arguments: c.args.join('') })),
            finishReason: r.finish,
            usage:
              r.usage === undefined
                ? undefined
                : {
                    inputTokens: r.usage.input,
                    outputTokens: r.usage.output,
                    cachedInputTokens: r.usage.cached ?? 0,
                    reasoningTokens: r.usage.reasoning ?? 0,
                  },
            error: r.errorEvent === undefined ? undefined : new Error(r.errorEvent),
            hang: r.hang,
          };
        },
      });
      const mock: Mock = { queue: (...r) => void queue.push(...r), requests: [], closed: () => 0 };
      return {
        provider: fake,
        secret: 'unused-fake-secret',
        mock,
        views: () => requests.map(fakeView),
        credentialSent: () => true,
        stop: async () => undefined,
      };
    },
  },
];

function fakeView(p: PreparedRequest): RequestView {
  const users = p.messages.filter((m) => m.role === 'user');
  const last = users[users.length - 1];
  const parts =
    last === undefined
      ? []
      : typeof last.content === 'string'
        ? [{ type: 'text' as const, text: last.content }]
        : last.content;
  const media = (kind: string) =>
    users.flatMap((m) => (typeof m.content === 'string' ? [] : m.content)).filter((x) => x.type === kind).length;
  return {
    model: p.model,
    system: p.system,
    lastUserText: parts.map((x) => (x.type === 'text' ? x.text : '')).join(''),
    effort: p.effort,
    schemaName: p.schema?.name,
    schema: p.schema?.schema,
    tools: p.tools.map((t) => t.name),
    toolResults: p.messages.flatMap((m) => (m.role === 'tool' ? [{ id: m.toolCallId, content: m.content }] : [])),
    assistantToolCalls: p.messages.flatMap((m) =>
      m.role === 'assistant'
        ? (m.toolCalls ?? []).map((c) => ({ id: c.id, name: c.name, arguments: JSON.stringify(c.arguments) }))
        : [],
    ),
    images: media('image'),
    audios: media('audio'),
    videos: media('video'),
    stream: true,
    maxTokens: p.maxOutputTokens,
  };
}
