/**
 * @omni/llm: model adapters for Omni. One request vocabulary (messages with
 * image, audio and video parts, tools, a JSON schema, a reasoning effort), one
 * streamed event vocabulary (text deltas, tool-call deltas, usage with cost,
 * a finish reason), and providers for Cloudflare Workers AI (binding and
 * REST), OpenRouter, the Meta Model API, Anthropic and any OpenAI-compatible
 * endpoint, plus a scripted fake. Runtime-agnostic: only `fetch` and Web
 * Streams, no Node built-ins. The model-backed re-voicing translator is in
 * `@omni/llm/speech`.
 */
export {
  BYOK_PRESETS,
  type ByokChoice,
  type ByokKind,
  type ByokPreset,
  type ByokSpec,
  byok,
  byokFromEnv,
  realtimeVerdict,
} from './byok.ts';
export {
  assertSupported,
  type CapabilityOverride,
  resolveCapabilities,
  TEXT_ONLY,
} from './capabilities.ts';
export { LLM_ERRORS, type LlmErrorCode, llmError } from './errors.ts';
export {
  type ChatCompletionsHandler,
  type ChatCompletionsHooks,
  type ChatCompletionsOptions,
  createChatCompletionsHandler,
  type HandlerContext,
  type TextFilter,
} from './handler/handler.ts';
export type { FetchLike } from './http.ts';
export { checkSchema, deepEqual, type SchemaIssue, type ValidationResult, validateSchema } from './json-schema.ts';
export {
  addCosts,
  addUsage,
  type CostOptions,
  costFor,
  costFromRow,
  findPrice,
  PRICES,
  type PriceRow,
  type PriceTier,
} from './pricing.ts';
export { collect, defineProvider, type ProviderSpec, type RunContext } from './provider.ts';
export { type AnthropicOptions, anthropic } from './providers/anthropic.ts';
export { type CloudflareRestOptions, cloudflareRest } from './providers/cloudflare-rest.ts';
export {
  type FakeLlm,
  type FakeOptions,
  type FakeReply,
  type FakeScript,
  type FakeToolCall,
  fakeLlm,
} from './providers/fake.ts';
export { type MetaOptions, meta } from './providers/meta.ts';
export { type OpenAiCompatibleOptions, openaiCompatible } from './providers/openai-compatible.ts';
export { type OpenRouterOptions, openrouter } from './providers/openrouter.ts';
export { type AiBinding, type GatewayOptions, type WorkersAiOptions, workersAi } from './providers/workers-ai.ts';
export { messageOf, type Redactor, redactor } from './redact.ts';
export { type PreparedRequest, prepareRequest } from './request.ts';
export { type SseEvent, SseParser, sseEvents } from './sse.ts';
export { completeStructured, parseJsonText, type StructuredResult } from './structured.ts';
export {
  type Capabilities,
  type Cost,
  type CostSource,
  EFFORTS,
  type Effort,
  EMPTY_USAGE,
  type FinishReason,
  type JsonSchema,
  type LlmProvider,
  type LlmRequest,
  type LlmResult,
  type MediaData,
  type MediaKind,
  type MediaPart,
  type Message,
  type OutputSchema,
  type Part,
  type StreamEvent,
  type TextPart,
  type ToolCall,
  type ToolChoice,
  type ToolSpec,
  type Usage,
} from './types.ts';
