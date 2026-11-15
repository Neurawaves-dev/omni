# @omni/llm

Model adapters for Omni. One request and event vocabulary over Cloudflare Workers AI (binding and REST), OpenRouter, the Meta Model API, Anthropic and any OpenAI-compatible endpoint, plus a scripted fake for tests.

- `provider.stream(request)` yields text deltas, tool-call deltas, one `usage` event (tokens and cost in dollars) and a finish reason; `provider.complete(request)` collects them. Requests carry `messages` or `input`, tools, a JSON schema, a reasoning effort (`minimal` to `max`) and image, audio or video parts.
- Capability flags per provider and model; a request the model cannot take fails with `OMNI_LLM_UNSUPPORTED` before anything is sent, and no part is dropped silently.
- A price table with a cited source per row (Muse Ember: $0.10 input, $0.004 cached, $0.50 output per million tokens) and a cost on every result.
- `completeStructured` validates output against a JSON schema and makes one repair attempt.
- `createChatCompletionsHandler(provider, hooks)` serves an OpenAI-compatible streaming `POST /chat/completions` from any provider. Hooks add context before the call and filter streamed text after it.
- `@omni/llm/speech`: `modelTranslator`, a model-backed translator for `@omni/speech` re-voicing that keeps every cue token.
- Runtime-agnostic: only `fetch` and Web Streams. It never reads the environment, never logs, and keeps API keys out of every error.

```ts
import { createChatCompletionsHandler, workersAi } from '@omni/llm';
import { modelTranslator } from '@omni/llm/speech';

const ember = workersAi({ binding: env.AI, gatewayId: 'omni' });          // in a Worker
const reply = await ember.complete({ model: 'meta/muse-ember-1.0', input: 'Hello', effort: 'minimal' });
console.log(reply.text, reply.cost.usd);

const handler = createChatCompletionsHandler(ember, {
  beforeCall: (ctx) => ({ ...ctx.request, system: `Scene: ${summary}\n\n${ctx.request.system ?? ''}` }),
  filterText: () => makeCueStripper(),
});
```

Docs: [docs/agents/llm.md](../../docs/agents/llm.md) and [docs/agents/errors.md](../../docs/agents/errors.md#models-omnillm).
