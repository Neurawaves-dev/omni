/**
 * The Omni MCP server: ten tools over stdio on the official MCP TypeScript
 * SDK. Tool calls run one at a time (a render must not race another for the
 * machine), every path stays inside the project folder, and tools that spend
 * money need `confirm: true`. stdout belongs to the protocol: nothing else
 * writes to it.
 */
import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CallToolRequestSchema, type CallToolResult, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { isOmniError } from '@omni/core';
import { AGENT_ERRORS, agentError } from '../errors.ts';
import { errorText } from './results.ts';
import { validate } from './schema.ts';
import { TOOLS } from './tools.ts';
import type { RunCli, ToolResult } from './types.ts';

export type McpOptions = {
  /** The folder the tools work in. */
  project: string;
  /** Runs an omni command line (the CLI's `main`). */
  run: RunCli;
};

const INSTRUCTIONS =
  'Omni makes motion graphics, video and audio from code. Start with omni_docs for the index, omni_project to see the project, then omni_exec to try a scene, omni_check and omni_inspect to read it as text, omni_stills and omni_sheet to look at it, omni_render to write the video. Paths are relative to the project folder. omni_voice spends money: ask the person, then pass confirm: true.';

function version(): string {
  try {
    return (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string })
      .version;
  } catch {
    return '0.0.0';
  }
}

function toResult(result: ToolResult): CallToolResult {
  return {
    content: [
      { type: 'text', text: result.text },
      ...(result.images ?? []).map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })),
    ],
    ...(result.data === undefined ? {} : { structuredContent: result.data }),
    ...(result.isError === true ? { isError: true } : {}),
  };
}

function failure(code: string, message: string, hint: string): CallToolResult {
  const error = { code, message, hint, docAnchor: `docs/agents/errors.md#${code.toLowerCase()}` };
  return toResult({ text: errorText(error), data: { ok: false, error }, isError: true });
}

/** One tool call: check the arguments, then run the tool, turning every failure into an error result. */
export async function callTool(name: string, rawArgs: unknown, options: McpOptions): Promise<CallToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (tool === undefined) {
    return failure(
      'OMNI_AGENT_USAGE',
      `There is no tool "${name}". Tools: ${TOOLS.map((t) => t.name).join(', ')}.`,
      AGENT_ERRORS.OMNI_AGENT_USAGE.hint,
    );
  }
  const args = (rawArgs ?? {}) as Record<string, unknown>;
  if (typeof rawArgs === 'object' && rawArgs !== null && !Array.isArray(rawArgs)) {
    if (tool.confirm !== undefined && args.confirm !== true) {
      const error = agentError(
        'OMNI_AGENT_CONFIRM',
        `${tool.confirm(args)} Ask the person, then call ${tool.name} again with confirm: true.`,
      );
      return failure(error.code, error.message, error.hint);
    }
  }
  const problems = validate(tool.inputSchema, rawArgs ?? {});
  if (problems.length > 0) {
    return failure(
      'OMNI_AGENT_USAGE',
      `${tool.name}: ${problems.join('; ')}.`,
      `Fix the arguments to match the input schema of ${tool.name} (tools/list shows it).`,
    );
  }
  try {
    return toResult(await tool.run(args, { project: options.project, run: options.run }));
  } catch (error) {
    if (isOmniError(error)) return failure(error.code, error.message, error.hint);
    return failure(
      'OMNI_AGENT_INTERNAL',
      (error as Error)?.message ?? String(error),
      AGENT_ERRORS.OMNI_AGENT_INTERNAL.hint,
    );
  }
}

/** An MCP server with the ten tools, not yet connected to a transport. */
export function createMcpServer(options: McpOptions): Server {
  const server = new Server(
    { name: 'omni', version: version() },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );
  let queue: Promise<unknown> = Promise.resolve();
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }));
  server.setRequestHandler(CallToolRequestSchema, (request) => {
    const run = queue.then(() => callTool(request.params.name, request.params.arguments, options));
    queue = run.catch(() => undefined);
    return run;
  });
  return server;
}

/** Serve over a transport until it closes. Without one, serve stdio: the server ends when stdin does, and library output goes to stderr. */
export async function serveMcp(options: McpOptions, transport?: Transport): Promise<void> {
  const server = createMcpServer(options);
  const closed = new Promise<void>((resolve) => {
    server.onclose = resolve;
  });
  if (transport === undefined) {
    // stdout belongs to the protocol: libraries that print would corrupt it.
    const toStderr = (...parts: unknown[]): void => console.error(...parts);
    console.log = toStderr;
    console.info = toStderr;
    console.debug = toStderr;
    process.stdin.once('end', () => void server.close());
  }
  await server.connect(transport ?? new StdioServerTransport());
  await closed;
}
