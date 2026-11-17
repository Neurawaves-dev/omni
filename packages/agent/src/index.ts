/** @omni/agent: the omni CLI and its command framework. */

export { type BriefFinding, type BriefReport, checkBrief } from './brief/check.ts';
export { briefTemplate } from './brief/template.ts';
export type { Brief, BriefLayer } from './brief/types.ts';
export { type AudioReport, COMMANDS, type Io, main, parseRenderArgs, type RenderArgs, summary, USAGE } from './cli.ts';
export { AGENT_ERRORS, type AgentErrorCode, agentError } from './errors.ts';
export { type Command, defineCommand, UsageError } from './framework/types.ts';
export { parseSpeechArgs } from './speech-commands.ts';
export type { Storyboard, StoryboardScene } from './storyboard/types.ts';
