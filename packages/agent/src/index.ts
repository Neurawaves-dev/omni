/** @omni/agent: the omni CLI and its command framework. */
export { type AudioReport, COMMANDS, type Io, main, parseRenderArgs, type RenderArgs, summary, USAGE } from './cli.ts';
export { AGENT_ERRORS, type AgentErrorCode, agentError } from './errors.ts';
export { type Command, defineCommand, UsageError } from './framework/types.ts';
export { parseSpeechArgs } from './speech-commands.ts';
