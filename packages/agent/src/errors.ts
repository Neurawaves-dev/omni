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
} as const satisfies Record<string, ErrorInfo>;

export type AgentErrorCode = keyof typeof AGENT_ERRORS;

/** An OmniError with the code's default hint. */
export function agentError(code: AgentErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { hint: AGENT_ERRORS[code].hint, ...options });
}
