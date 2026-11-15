/**
 * The model-call vocabulary every provider shares: requests, messages with
 * media parts, tools, streamed events, results and the provider interface.
 * Plain data only, so it works in Workers, browsers and Node.
 */

/** Reasoning effort, lowest to highest. A model lists the values it accepts in its capabilities. */
export const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export type MediaKind = 'image' | 'audio' | 'video';

/** A JSON schema (the subset validated by `validateSchema`). */
export type JsonSchema = { readonly [key: string]: unknown };

/** Raw bytes, or base64 text without a `data:` prefix. */
export type MediaData = Uint8Array | string;

export type TextPart = { type: 'text'; text: string };

/** An image, audio clip or video, by `url` (http, https or a data URL) or inline `data` with its `mime`. */
export type MediaPart = {
  type: MediaKind;
  url?: string | undefined;
  data?: MediaData | undefined;
  /** For example `image/png`, `audio/wav`, `video/mp4`. Needed with `data`. */
  mime?: string | undefined;
};

export type Part = TextPart | MediaPart;

/** A tool call the model made: `arguments` is the parsed JSON. */
export type ToolCall = { id: string; name: string; arguments: unknown };

export type Message =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | readonly Part[] }
  | { role: 'assistant'; content?: string | undefined; toolCalls?: readonly ToolCall[] | undefined }
  | { role: 'tool'; toolCallId: string; content: string; name?: string | undefined };

export type ToolSpec = {
  /** Letters, digits, `_` and `-`, at most 64. */
  name: string;
  description?: string | undefined;
  /** A JSON schema for the arguments. Default: an object without properties. */
  parameters?: JsonSchema | undefined;
};

export type ToolChoice = 'auto' | 'none' | 'required' | { name: string };

export type OutputSchema = {
  /** Letters, digits, `_` and `-`. Default `response`. */
  name?: string | undefined;
  schema: JsonSchema;
  description?: string | undefined;
  /** Ask the provider for strict constrained decoding where it has it. Default: leave unset. */
  strict?: boolean | undefined;
};

export type LlmRequest = {
  model: string;
  /** The conversation. Give `messages` or `input`, not both. */
  messages?: readonly Message[] | undefined;
  /** A prompt string (one user message) or messages. */
  input?: string | readonly Message[] | undefined;
  /** A system prompt, put before the conversation. */
  system?: string | undefined;
  tools?: readonly ToolSpec[] | undefined;
  toolChoice?: ToolChoice | undefined;
  /** Ask for JSON that matches this schema. */
  schema?: OutputSchema | undefined;
  effort?: Effort | undefined;
  maxOutputTokens?: number | undefined;
  temperature?: number | undefined;
  topP?: number | undefined;
  stop?: readonly string[] | undefined;
  seed?: number | undefined;
  signal?: AbortSignal | undefined;
};

export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'other';

/** Token counts. `inputTokens` includes the cached and cache-write tokens, `outputTokens` includes reasoning. */
export type Usage = {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  /** False when the provider sent no counts, so every number is 0. */
  reported: boolean;
};

export type CostSource = 'provider' | 'table' | 'free' | 'unknown';

/** What a call cost in US dollars. `known` is false when no price applies (`usd` is then 0). */
export type Cost = { usd: number; known: boolean; source: CostSource; row?: string | undefined };

/**
 * Streamed events. Text and tool-call deltas come first, in arrival order.
 * The stream ends with exactly one `usage` and then one `finish`.
 */
export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; index: number; id?: string | undefined; name?: string | undefined; argumentsDelta: string }
  | { type: 'usage'; usage: Usage; cost: Cost }
  | { type: 'finish'; reason: FinishReason };

export type LlmResult = {
  text: string;
  toolCalls: ToolCall[];
  finishReason: FinishReason;
  usage: Usage;
  cost: Cost;
  model: string;
  provider: string;
};

/** What a provider and model accept. Unsupported requests fail with OMNI_LLM_UNSUPPORTED. */
export type Capabilities = {
  vision: boolean;
  audio: boolean;
  video: boolean;
  tools: boolean;
  jsonSchema: boolean;
  /** Effort values the model accepts. Empty: the model has no effort control. */
  efforts: readonly Effort[];
};

export interface LlmProvider {
  readonly id: string;
  /** Capability flags for a model, after the provider's overrides. */
  capabilities(model: string): Capabilities;
  /** Stream a reply. Validation and provider errors are thrown on the first `next()`. */
  stream(request: LlmRequest): AsyncGenerator<StreamEvent, void, undefined>;
  /** Run a request to the end and collect text, tool calls, usage and cost. */
  complete(request: LlmRequest): Promise<LlmResult>;
}

export const EMPTY_USAGE: Usage = Object.freeze({
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  totalTokens: 0,
  reported: false,
});
