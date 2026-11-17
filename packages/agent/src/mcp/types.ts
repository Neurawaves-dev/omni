/** Types shared by the MCP tools and the server. */
import type { Io } from '../framework/types.ts';
import type { JsonSchema } from './schema.ts';

/** What a tool hands back: text for the reader, data for programs, optional images. */
export type ToolResult = {
  text: string;
  data?: Record<string, unknown>;
  images?: { data: string; mimeType: string }[];
  isError?: boolean;
};

/** Runs an `omni` command line, as the CLI would, and returns its exit code. */
export type RunCli = (argv: readonly string[], io: Io) => Promise<number>;

export type ToolContext = {
  /** The project folder: every path a tool takes stays inside it. */
  project: string;
  run: RunCli;
};

export type Tool = {
  name: string;
  /** Short: what it does and when to use it. */
  description: string;
  inputSchema: JsonSchema & { type: 'object' };
  /** Set for tools that spend money or call a paid model: the call needs `confirm: true`, and this says what it would cost. */
  confirm?: (args: Record<string, unknown>) => string;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
};
