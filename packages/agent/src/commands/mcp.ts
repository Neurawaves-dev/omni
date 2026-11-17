/** `omni mcp`: the MCP server on stdio, for agents that speak the Model Context Protocol. */
import { resolve } from 'node:path';
import { defineCommand } from '../framework/types.ts';
import { serveMcp } from '../mcp/server.ts';
import { TOOLS } from '../mcp/tools.ts';
import type { RunCli } from '../mcp/types.ts';

/** The `mcp` command. It needs the CLI's `main` (to run render and voice the way the CLI does), so cli.ts passes it in. */
export function mcpCommand(run: RunCli) {
  return defineCommand({
    name: 'mcp',
    summary:
      'Run the MCP server on stdio: ten tools for docs, exec, render, stills, sheet, check, inspect, voice, assets and project.',
    usage: 'omni mcp [--project <folder>] [--tools] [--json]',
    details: `Speaks the Model Context Protocol on stdin and stdout (nothing else is written to stdout). Add it to an MCP client as a stdio server:\n  { "command": "omni", "args": ["mcp", "--project", "/path/to/project"] }\nEvery path a tool takes stays inside the project folder (default: the current folder). omni_voice and nothing else spends money, and needs confirm: true.\n\nTools: ${TOOLS.map((t) => t.name).join(', ')}. --tools prints them with their input schemas and exits.`,
    args: [],
    flags: {
      project: {
        type: 'string',
        value: 'folder',
        description: 'The folder the tools work in (default: the current folder).',
      },
      tools: { type: 'boolean', description: 'Print the tools and their input schemas, then exit instead of serving.' },
    },
    examples: ['omni mcp --project .', 'omni mcp --tools --json'],
    run: async ({ flags, io, print }) => {
      if (flags.tools) {
        const list = TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
        print({ tools: list }, `${TOOLS.map((t) => `${t.name}\n  ${t.description}`).join('\n')}\n`);
        return 0;
      }
      await serveMcp({ project: resolve(io.cwd, flags.project ?? '.'), run });
      return 0;
    },
  });
}
