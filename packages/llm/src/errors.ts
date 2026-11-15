/**
 * Model adapter errors. Codes are OMNI_LLM_<NAME>; each has a fix hint and an
 * anchor in docs/agents/errors.md (a test checks both). Messages and details
 * never contain an API key: provider text goes through `redactor` first.
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const LLM_ERRORS = {
  OMNI_LLM_BAD_REQUEST: {
    summary: 'A model request is malformed: no messages, a bad role, tool or media part, or an out-of-range number.',
    hint: 'Give `messages` (or `input`) with roles system, user, assistant or tool, tools with unique names, media parts with a `url` or `data` plus `mime`, and numbers in range. `details.issues` lists every problem.',
  },
  OMNI_LLM_BAD_SCHEMA: {
    summary: 'A JSON schema uses a keyword the validator does not implement, or is not a schema.',
    hint: 'Use type, enum, const, properties, required, additionalProperties, items, prefixItems, length and range limits, anyOf, oneOf, allOf, not and local $ref (#/$defs/name). Rewrite anything else or validate it yourself.',
  },
  OMNI_LLM_UNSUPPORTED: {
    summary: 'The provider or model does not support something the request asks for.',
    hint: 'Read `details.capability` and `details.supported`: remove the image, audio or video part, the tools, the JSON schema or the effort value, pick another model, or override the flag with the provider’s `capabilities` option if you know the model supports it.',
  },
  OMNI_LLM_NO_CREDENTIALS: {
    summary: 'A provider was created without the credentials, binding or URL it needs.',
    hint: 'Pass the API key (or account id and token, or the AI binding) from the environment of the server or CLI, never from browser code. `details.missing` names the options.',
  },
  OMNI_LLM_AUTH: {
    summary: 'The provider rejected the credentials (HTTP 401 or 403).',
    hint: 'Check the key or token and its permissions (for Cloudflare: Account, Workers AI, Read). The key is never included in this error.',
  },
  OMNI_LLM_RATE_LIMITED: {
    summary: 'The provider answered HTTP 429: a rate limit or quota was reached.',
    hint: 'Wait `details.retryAfterSeconds` (when given) and retry, or lower the request rate.',
  },
  OMNI_LLM_PROVIDER: {
    summary: 'The provider answered with an error status or an error event.',
    hint: '`details.status` and `details.providerMessage` have what the provider said. Retry 5xx and 408 answers; fix the request for other 4xx answers.',
  },
  OMNI_LLM_NETWORK: {
    summary: 'The request could not reach the provider.',
    hint: 'Check the base URL, DNS and connectivity (for a local server, that it is running). `details.reason` has the redacted reason.',
  },
  OMNI_LLM_STREAM: {
    summary: 'A response stream was malformed or ended before the provider said it was done.',
    hint: 'The text received so far is incomplete. Retry the request; if it repeats, check that the endpoint speaks the wire format the provider expects (chat completions, responses or messages).',
  },
  OMNI_LLM_ABORTED: {
    summary: 'The request was cancelled through its abort signal.',
    hint: 'Nothing to fix. A cancelled request may still be billed for the tokens already generated.',
  },
  OMNI_LLM_BAD_TOOL_CALL: {
    summary: 'The model produced a tool call whose arguments are not valid JSON.',
    hint: 'The arguments are in `details.raw`. This happens when the output is cut by `maxOutputTokens` (check `finishReason`); raise the limit or retry.',
  },
  OMNI_LLM_SCHEMA_INVALID: {
    summary: 'The model output did not match the JSON schema, even after one repair attempt.',
    hint: '`details.issues` lists where the last answer differs and `details.text` has it. Loosen the schema, add descriptions to its fields, or use a stronger model or higher effort.',
  },
  OMNI_LLM_HOOK: {
    summary: 'A hook passed to createChatCompletionsHandler threw.',
    hint: 'Fix the hook named in `details.hook` (`beforeCall` or `filterText`). Hooks should throw OmniError (or any Error) only for real failures.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type LlmErrorCode = keyof typeof LLM_ERRORS;

/** An LLM error with its catalog hint (or a more specific one). */
export function llmError(code: LlmErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? LLM_ERRORS[code].hint });
}
