/**
 * Kiro as an ACP agent. `kiro-cli acp` speaks ACP; a local agent config
 * (`<cwd>/.kiro/agents/<name>.json`) gives it its initial knowledge (the
 * `prompt`), the only tools it may use, and keeps it from loading the MCP
 * servers of your global config (`includeMcpJson: false`), which also makes
 * the session start faster. Models are Kiro's: `kiro-cli chat --list-models`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type KiroAgentOptions = {
  /** Agent name; the file is `<cwd>/.kiro/agents/<name>.json`. */
  name: string;
  /** The agent's standing instructions: what it knows before the first message. */
  prompt: string;
  description?: string;
  /** MCP servers the agent starts, by name. */
  mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }>;
  /** Tools it may see, for example ["@omni-live"]. Default: none. */
  tools?: string[];
  /** Tools it may run without asking. Default: the same as `tools`. */
  allowedTools?: string[];
  model?: string;
};

/** Write the agent config into `cwd` and return its path. */
export function writeKiroAgent(cwd: string, options: KiroAgentOptions): string {
  const dir = join(cwd, '.kiro', 'agents');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${options.name}.json`);
  const tools = options.tools ?? [];
  const config = {
    name: options.name,
    description: options.description ?? 'Omni live agent',
    prompt: options.prompt,
    mcpServers: options.mcpServers ?? {},
    tools,
    toolAliases: {},
    allowedTools: options.allowedTools ?? tools,
    resources: [],
    toolsSettings: {},
    includeMcpJson: false,
    ...(options.model === undefined ? {} : { model: options.model }),
  };
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  return file;
}

/** The command line for `kiro-cli acp` with an agent and a model. */
export function kiroCommand(options: { agent?: string; model?: string; bin?: string } = {}): string[] {
  return [
    options.bin ?? 'kiro-cli',
    'acp',
    ...(options.agent === undefined ? [] : ['--agent', options.agent]),
    ...(options.model === undefined ? [] : ['--model', options.model]),
  ];
}
