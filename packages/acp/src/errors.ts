/** OMNI_ACP_* errors, each with a hint for the fix. */
import { OmniError, type OmniErrorOptions } from '@omni/core';

export const ACP_ERRORS = {
  OMNI_ACP_BAD_OPTIONS: {
    summary: 'An ACP option is missing or invalid (no command, a bad port).',
    hint: 'Give the agent command line, for example `kiro-cli acp --model claude-haiku-5.5`.',
  },
  OMNI_ACP_EXITED: {
    summary: 'The ACP agent process is not running: it failed to start or exited.',
    hint: 'Run the agent command by hand to see its error. A CLI agent usually needs you to log in first.',
  },
  OMNI_ACP_PROTOCOL: {
    summary: 'The agent answered with an error or with something the protocol does not allow.',
    hint: 'Check the agent supports ACP protocol version 1 and that you are logged in. The message holds its error.',
  },
  OMNI_ACP_TIMEOUT: {
    summary: 'The agent did not answer `initialize` or `session/new` in time.',
    hint: 'A first start can be slow while the agent loads its tools. Raise `startTimeout`, or give the agent fewer MCP servers.',
  },
} as const;

export type AcpErrorCode = keyof typeof ACP_ERRORS;

export function acpError(code: AcpErrorCode, message: string, options: OmniErrorOptions = {}): OmniError {
  return new OmniError(code, message, { ...options, hint: options.hint ?? ACP_ERRORS[code].hint });
}
