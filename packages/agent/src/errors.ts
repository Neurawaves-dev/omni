/**
 * Agent-surface errors. Codes are OMNI_AGENT_<NAME>; each has a fix hint and
 * an entry in docs/agents/errors.md (the error-catalog test checks it).
 */
import { type ErrorInfo, OmniError, type OmniErrorOptions } from '@omni/core';

export const AGENT_ERRORS = {
  OMNI_AGENT_USAGE: {
    summary: 'The command line is wrong: an unknown command or flag, a missing argument, or a value out of range.',
    hint: 'Run `omni <command> --help` for the usage and every flag.',
  },
  OMNI_AGENT_INTERNAL: {
    summary: 'A command failed with an error that is not an Omni error.',
    hint: 'Run the command again without --json to see the stack, and report it with the command line.',
  },
  OMNI_AGENT_BAD_SOURCE: {
    summary: 'The scene file is missing or is not a .ts, .mts, .js, .mjs or .json file.',
    hint: 'Pass the path of a scene module that default-exports a composition, or of a JSON scene.',
  },
  OMNI_AGENT_BAD_TIME: {
    summary: 'A time list could not be read, or a time is after the end of the scene.',
    hint: 'Give seconds separated by commas, for example `--at 0,1.5,3`, each inside the scene duration.',
  },
  OMNI_AGENT_UNKNOWN_NODE: {
    summary: 'The scene has no node with that id.',
    hint: 'Run `omni inspect <scene> --at <t>` to list the node ids.',
  },
  OMNI_AGENT_UNKNOWN_TOPIC: {
    summary: 'There is no docs topic or error entry with that name.',
    hint: 'Run `omni docs` to list the topics, then `omni docs <topic>`.',
  },
  OMNI_AGENT_UNKNOWN_THEME: {
    summary: 'The theme id is not registered, or the theme file is missing or not JSON.',
    hint: 'Run `omni theme list` for the ids, or pass the path of a theme JSON file.',
  },
  OMNI_AGENT_EXISTS: {
    summary: 'The target files already exist, and Omni will not overwrite them.',
    hint: 'Pick another folder or name, or pass --force to overwrite the files Omni writes.',
  },
  OMNI_AGENT_UNKNOWN_KIND: {
    summary: '`omni new` does not know that kind.',
    hint: 'Use node, effect, transition, check, theme, sound or pack.',
  },
  OMNI_AGENT_BAD_NAME: {
    summary:
      'A name for `omni new` is not valid: it has characters outside lower case letters, digits and hyphens, is a JavaScript keyword, or is already a node type.',
    hint: 'Use lower case letters, digits and hyphens, starting with a letter, for example `my-card`.',
  },
  OMNI_AGENT_CONFIRM: {
    summary: 'An MCP tool that spends money or calls a paid model was called without `confirm: true`.',
    hint: 'Ask the person first, then call the tool again with `confirm: true`.',
  },
  OMNI_AGENT_EXEC_TIMEOUT: {
    summary: 'A scene ran longer than its time limit in the sandbox worker of omni_exec.',
    hint: 'Remove loops that do not end, or raise `timeoutMs` (default 20000, at most 60000).',
  },
  OMNI_AGENT_EXEC_LIMIT: {
    summary: 'A scene used more memory than the sandbox worker of omni_exec allows.',
    hint: 'Build smaller compositions (fewer nodes, smaller arrays), or raise `memoryMb` (default 512, at most 2048).',
  },
  OMNI_AGENT_PROJECT_PATH: {
    summary: 'A path given to an MCP tool is outside the project folder.',
    hint: 'Use paths inside the project folder (relative paths resolve against it); the server never touches files elsewhere.',
  },
  OMNI_AGENT_BAD_BRIEF: {
    summary: 'The brief file is missing or is not a JSON object.',
    hint: 'Run `omni brief init` to write a template, then `omni brief check brief.json`.',
  },
  OMNI_AGENT_BAD_STORYBOARD: {
    summary:
      "The storyboard file is missing or invalid, or a model's storyboard still did not match after one repair request.",
    hint: 'Run `omni storyboard <brief>` again, or fix the paths the message lists; the schema is packages/agent/schema/storyboard.schema.json.',
  },
  OMNI_AGENT_NO_MODEL: {
    summary:
      'No model provider could be built: none was chosen, a credential is missing from the environment, or a required flag is missing.',
    hint: 'Pass --provider (cloudflare, openrouter, meta, anthropic, openai-compatible or fake) and set its environment variables; the message names them.',
  },
  OMNI_AGENT_COST: {
    summary:
      'The estimate of a paid or heavy step is over the limits (USD 0.50 or 10 minutes of render time by default), or a paid part has no known price.',
    hint: 'Ask the person, then pass --yes (MCP: confirm: true), or raise --max-usd or --max-render-minutes (environment: OMNI_MAX_USD, OMNI_MAX_RENDER_MINUTES). Nothing was sent or rendered.',
  },
} as const satisfies Record<string, ErrorInfo>;

export type AgentErrorCode = keyof typeof AGENT_ERRORS;

/** An OmniError with the code's default hint. */
export function agentError(code: AgentErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { hint: AGENT_ERRORS[code].hint, ...options });
}
