# @omni/llm

Model adapters: one request and event vocabulary over Cloudflare Workers AI (binding and REST), OpenRouter, the Meta Model API, Anthropic, any OpenAI-compatible endpoint and a scripted fake. Prices with sources, capability flags, structured output, an OpenAI-compatible `/chat/completions` handler, and the model-backed re-voicing translator. Runtime-agnostic: only `fetch` and Web Streams in `@omni/llm`; it never reads the environment. Errors: [errors.md](errors.md#models-omnillm). Re-voicing: [speech.md](speech.md#re-voicing).

## Quick start
```ts
import { cloudflareRest, completeStructured, fakeLlm, workersAi } from '@omni/llm';

// In a Worker: the AI binding and a gateway. Muse Ember at minimal effort is the live default.
const ember = workersAi({ binding: env.AI, gatewayId: 'omni' });
// On a server or the CLI: account id and token come from the caller's environment.
const rest = cloudflareRest({ accountId: env.CLOUDFLARE_ACCOUNT_ID, apiToken: env.CLOUDFLARE_API_TOKEN, gatewayId: 'omni' });

for await (const e of ember.stream({ model: 'meta/muse-ember-1.0', input: 'Explain a triangle in two sentences.', effort: 'minimal' })) {
  if (e.type === 'text') process(e.text);                 // text deltas
  if (e.type === 'usage') console.log(e.usage, e.cost);   // tokens and dollars
}
const result = await ember.complete({ model: 'meta/muse-ember-1.0', input: 'Hi' }); // text, toolCalls, usage, cost, finishReason
const { value } = await completeStructured<{ title: string }>(ember, { model: 'meta/muse-ember-1.0', input: 'Title this lesson.', schema: { schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } } });
```

## Requests
`{ model, messages | input, system, tools, toolChoice, schema, effort, maxOutputTokens, temperature, topP, stop, seed, signal }`.
- `input` is a string (one user message) or a message list; give it or `messages`, not both. `system` goes first; `{ role: 'system' }` messages are joined after it.
- Messages: `user` (text, or parts), `assistant` (`content` and `toolCalls`), `tool` (`toolCallId`, `content`). A tool message must match an earlier assistant tool call.
- Parts: `{ type: 'text', text }` and media `{ type: 'image' | 'audio' | 'video', url }` or `{ data, mime }` (bytes or base64). Audio must be inline (`data`, `mime`) where the endpoint takes it as base64 (every one here).
- `tools`: `{ name, description, parameters }` with a JSON schema. `toolChoice`: `auto`, `none`, `required` or `{ name }`.
- `effort`: `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. Sent as `reasoning.effort` (Responses, Meta, OpenRouter), `reasoning_effort` (Chat Completions) or `output_config.effort` (Anthropic).
- A request is checked before anything is sent: malformed input is `OMNI_LLM_BAD_REQUEST`; something the model lacks (media kind, tools, schema, an effort value, `stop` or `seed` where the endpoint has no field) is `OMNI_LLM_UNSUPPORTED`. A part is never dropped silently.

## Events and results
`provider.stream(request)` yields `{ type: 'text', text }`, `{ type: 'tool_call', index, id?, name?, argumentsDelta }`, then exactly one `{ type: 'usage', usage, cost }` and one `{ type: 'finish', reason }` (`stop`, `length`, `tool_calls`, `content_filter`, `other`). A stream that ends without the provider's terminal event throws `OMNI_LLM_STREAM`. `complete()` returns `{ text, toolCalls: [{ id, name, arguments }], finishReason, usage, cost, model, provider }` with the tool arguments parsed (`OMNI_LLM_BAD_TOOL_CALL` when they are not JSON). `usage`: `inputTokens` (cached and cache-write tokens included), `cachedInputTokens`, `cacheWriteTokens`, `outputTokens` (reasoning included), `reasoningTokens`, `totalTokens`, `reported`. Stopping the loop early, or aborting `signal`, closes the upstream request.

## Providers
| factory | endpoint and shape | credentials |
|---|---|---|
| `workersAi({ binding, gatewayId, gateway, format })` | `env.AI.run(model, inputs, { gateway: { id } })`; Responses for `muse-*` models, else Chat Completions (`format` overrides); a ReadableStream of events, or a complete body | the binding |
| `cloudflareRest({ accountId, apiToken, gatewayId, baseUrl, format })` | `POST https://api.cloudflare.com/client/v4/accounts/{id}/ai/v1/chat/completions` or `/responses`; `cf-aig-gateway-id` header | `Authorization: Bearer` token (Account, Workers AI, Read) |
| `openrouter({ apiKey, referer, title, format })` | `https://openrouter.ai/api/v1/chat/completions` (`reasoning: { effort }`, `video_url`, `input_audio`) or `/responses`; reports `usage.cost` | `Authorization: Bearer` |
| `meta({ apiKey })` | `https://api.meta.ai/v1/responses` (stateless, `store: false`); `muse-ember-1.0`, `muse-spark-1.3`, `muse-wonder-1.0` | `Authorization: Bearer` (`MODEL_API_KEY` in Meta's docs) |
| `anthropic({ apiKey, version, defaultMaxTokens })` | `https://api.anthropic.com/v1/messages`; effort and schema in `output_config`; images only | `x-api-key` |
| `openaiCompatible({ baseUrl, apiKey, id, format, capabilities, prices })` | any `/chat/completions` or `/responses`: hosted gateways and local servers (llama.cpp, vLLM, Ollama, LM Studio) | optional bearer key |
| `fakeLlm({ script, capabilities, chunkSize })` | scripted replies: strings, `{ text: ['exact', 'chunks'], toolCalls, usage, error, hang }` or a function of the checked request; records `requests` | none |

Every factory takes `fetch` (HTTP ones), `capabilities` (overrides) and `prices`. Credentials are required where the table lists them; a missing one is `OMNI_LLM_NO_CREDENTIALS` with `details.missing`. Keys live in closures: they are not on the provider object, not in the request URL, and masked in every error message, detail and stack (the library logs nothing). Streams ignore unknown fields and event types, so a provider can add them.

## Bring your own model

Rendering needs no model. Writing does: live narration and visuals, storyboards and generated themes need a paid key or a model on your machine. `byok({ preset, baseUrl?, apiKey? }, env)` returns the provider for one of 16 presets, with its key read from `env` (never from a file):

| Kind | Presets | Key |
|---|---|---|
| Local | `ollama` (127.0.0.1:11434), `lmstudio` (:1234), `llamacpp` (:8080), `vllm` (:8000) | none; `baseUrl` moves them to another host |
| Agent | `acp` (127.0.0.1:8790, served by `omni-acp serve -- <agent command>` from `@omni/acp`) | optional `OMNI_ACP_TOKEN` |
| Cloud | `openai`, `groq`, `together`, `mistral`, `deepseek`, `gemini`, `xai` (OpenAI-compatible), `anthropic`, `openrouter`, `cloudflare` (own adapters) | `<NAME>_API_KEY`; Cloudflare also `CLOUDFLARE_ACCOUNT_ID` |
| Custom | any OpenAI-compatible base URL | optional `OMNI_MODEL_API_KEY` |

Local endpoints are priced as free. `byokFromEnv(env)` reads `OMNI_MODEL_PRESET` (or `OMNI_MODEL_BASE_URL`) and `OMNI_MODEL`. The CLI takes the same names: `omni storyboard --provider ollama --model qwen3:8b`.

`realtimeVerdict({ firstTextSeconds, charsPerSecond, spokenShare })` says whether a model keeps up with live narration. Speech runs at about 15 characters a second, so the factor is the spoken characters the model writes per second divided by 15; 1 or more keeps up. `examples/live-agent/bench.ts` measures it for an ACP agent's models; the README has the numbers from 2026-11-18.

## Capabilities
`provider.capabilities(model)` gives `{ vision, audio, video, tools, jsonSchema, efforts }`. Known models:

| model | image | audio | video | efforts |
|---|---|---|---|---|
| `muse-ember-1.0`, `meta/muse-ember-1.0`, `meta/muse-ember` | yes | yes | yes | minimal to max (default `max`) |
| `muse-spark-1.3` and `muse-wonder-1.0` | yes | yes | yes | minimal to max |
| other `muse-spark-1.x` and `-contributor` | yes | yes | yes | minimal to xhigh |
| `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` | yes | no | no | low to max |
| anything else | no | no | no | none (tools and JSON schema on) |

An unknown model is text only until you say otherwise: `openaiCompatible({ ..., capabilities: { vision: true, efforts: ['low', 'high'] } })` (or a function of the model id). Every provider takes the same option.

## Prices and cost
`PRICES` is the table, one row per `{ provider, model }` with `source` (the page it was read from) and `checked` (the date). `findPrice(provider, model)`, `costFor(provider, model, usage, { prices, providerUsd })` and `costFromRow`. Every `usage` event and result carries `cost: { usd, known, source: 'provider' | 'table' | 'free' | 'unknown', row }`: the provider's own figure (OpenRouter) wins, then the table, else `known: false` with `usd: 0`. Pass `prices: 'free'` for local servers.

| row | input | cached input | output | per million tokens |
|---|---|---|---|---|
| Muse Ember `muse-ember-1.0` (Meta API) | $0.10 | $0.004 | $0.50 | up to 200K input tokens; above it all tokens bill at $0.30, $0.012 and $1.50 |
| Muse Ember `meta/muse-ember-1.0` (Cloudflare) | $0.10 | $0.004 | $0.50 | one tier on the page |
| Muse Wonder, Spark 1.3 / 1.2 / 1.1, Spark contributor | see `PRICES` | | | Meta pricing page |
| Claude Opus 5.5 / Sonnet 5.5 / Haiku 5.5 | $4 / $2 / $0.10 | $0.20 / $0.10 / $0.01 | $20 / $10 / $0.50 | cache writes (5 minute) priced separately; Haiku has a tier above 100K |

Sources: <https://dev.meta.ai/docs/pricing-rate-limits>, <https://developers.cloudflare.com/ai/models/meta/muse-ember-1.0>, <https://openrouter.ai/meta/muse-ember>, <https://platform.claude.com/docs/en/about-claude/pricing>. Read on 2026-11-15; check them before billing anyone.

## Structured output
`completeStructured<T>(provider, { ...request, schema: { name?, schema, strict? } })` sends the schema in the provider's place for it (`response_format`, `text.format`, `output_config.format`), parses the answer (plain, fenced or the outermost `{...}`), validates it, and on a mismatch sends one repair request that lists each problem by JSON path. Result: `{ value, text, attempts: 1 | 2, usage, cost }` with usage and cost summed over both calls. A second mismatch is `OMNI_LLM_SCHEMA_INVALID`. It takes no `tools`. The validator (`validateSchema`) is Omni's own, with no `eval`: type, enum, const, properties, required, additionalProperties, items, prefixItems, length and range limits, uniqueItems, anyOf, oneOf, allOf, not, local `$ref`. Any other keyword is `OMNI_LLM_BAD_SCHEMA`.

## The chat-completions handler
```ts
import { createChatCompletionsHandler } from '@omni/llm';
const handler = createChatCompletionsHandler(provider, {
  beforeCall: (ctx) => ({ ...ctx.request, system: `${sceneSummary(ctx.extra)}\n\n${ctx.request.system ?? ''}` }),
  filterText: (ctx) => makeCueStripper(ctx.extra),   // a { push(text), flush() } per request
}, { model: 'meta/muse-ember-1.0' });
export default { fetch: (req: Request) => handler(req) };   // answers POST .../chat/completions
```
- Serves `POST` on any path ending in `/chat/completions`: SSE chunks (`chat.completion.chunk` with a role chunk, `content` deltas, `tool_calls` deltas, a `finish_reason` chunk, a usage chunk when `stream_options.include_usage` is true, `data: [DONE]`), or a `chat.completion` JSON object when `stream` is not true. Other paths are 404, other methods 405.
- Reads messages (`system`, `developer`, `user` with `image_url`, `input_audio` and `video_url` parts, `assistant` with `tool_calls`, `tool`), `tools`, `tool_choice`, `response_format: json_schema`, `reasoning_effort` (`none` becomes `minimal`) or `reasoning.effort`, `max_tokens` or `max_completion_tokens`, `temperature`, `top_p`, `stop`, `seed`. Unknown fields are ignored. A known field Omni cannot honour (`n` above 1, `json_object`, an unknown part type) is a 400.
- `beforeCall(ctx)` runs first and may return a changed `LlmRequest`. `filterText(ctx)` runs next and returns one `TextFilter` per request; every text delta goes through `push`, and `flush` runs at the end, so a filter can hold back a token split across chunks. `ctx` has `http` (the Request, for headers), `body` (parsed JSON), `extra` (`body.extra_body`, else the fields that are not Chat Completions fields) and `request`.
- The options `model` (a fixed id or a function of the requested one), `now` and `id` make output reproducible in tests.
- Errors answer in OpenAI's shape `{ error: { message, type, code, hint } }` with the `OMNI_LLM_*` code: 400 for bad requests and unsupported input, 429 with `Retry-After`, 502 for provider failures, 500 for a throwing hook. An error after the stream started is sent as a final `data:` error frame, then `[DONE]`. The first provider event is awaited before the response starts, so refusals and provider errors are real HTTP statuses.
- When the client stops reading or disconnects, the provider request is aborted. The handler does no authentication: do that in the route around it.

## Re-voicing translator
```ts
import { revoice } from '@omni/speech';
import { modelTranslator } from '@omni/llm/speech';
const out = await revoice(script, { provider: voice, from: 'en', to: 'ar',
  translator: modelTranslator({ provider: ember, model: 'meta/muse-ember-1.0', effort: 'minimal' }) });
```
`modelTranslator({ provider, model, effort, instructions, maxOutputTokens, signal, onResult })` asks the model to translate the narration only, keeping every `{...}` token and `@speaker:` turn. It checks the answer with `@omni/speech`'s validator (`revoiceProblem`); on a parse error or a changed token it sends one repair request that quotes the problem and lists the expected tokens, and a second failure throws `OMNI_SPEECH_REVOICE_CUES` (or the parse error) with `details.attempts: 2`. It makes no call for a script without narration or when the languages are equal. `@omni/llm/speech` loads `@omni/speech`, so it is Node-only for now.

## Tests and limits
- One contract suite (`test/contract/`) runs every provider (and each wire format it speaks) against a mock on 127.0.0.1 or a fake AI binding: streaming and chunk boundaries, usage and cost, tools and tool results, structured output and the repair, effort, media, refusals before sending, HTTP and stream failures, cancellation, and that no credential reaches an error, a detail, a stack, the provider object or the console. No test touches a real network.
- Real calls need credentials that this repository does not have (Cloudflare AI Gateway credits for Ember, and keys for the others). The first real-provider check is blocked on the owner's credentials.
- Not covered: PDF input, several choices per request (`n`), `json_object` mode, retries (callers retry `retryable` errors), and Anthropic or Meta features beyond text, tools, images, audio, video, effort and JSON schema.
