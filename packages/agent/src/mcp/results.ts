/** Helpers the MCP tools share: running a CLI command in memory, reading its JSON, and attaching images. */
import { readFile } from 'node:fs/promises';
import { OmniError } from '@omni/core';
import { agentError } from '../errors.ts';
import type { Io } from '../framework/types.ts';
import type { RunCli, ToolResult } from './types.ts';

/** An Io that keeps what a command writes. Nothing reaches the server's own stdout, which belongs to the protocol. */
export function captureIo(cwd: string): Io & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    cwd,
    isTTY: false,
    stdout: (text: string) => {
      io.out += text;
    },
    stderr: (text: string) => {
      io.err += text;
    },
  };
  return io;
}

type ErrorJson = { code: string; message: string; hint: string; docAnchor: string };

/** The text of an error object, as the CLI prints it. */
export function errorText(error: ErrorJson): string {
  return `error ${error.code}: ${error.message}\nhint: ${error.hint}\nsee ${error.docAnchor}`;
}

/** Run `omni <argv> --json` and return its parsed result, or throw the error it reported. */
export async function runJson(run: RunCli, cwd: string, argv: readonly string[]): Promise<Record<string, unknown>> {
  const io = captureIo(cwd);
  const code = await run([...argv, '--json'], io);
  let parsed: unknown;
  try {
    parsed = JSON.parse(io.out);
  } catch {
    throw agentError('OMNI_AGENT_INTERNAL', `omni ${argv[0]} printed no JSON: ${(io.err || io.out).slice(0, 300)}`);
  }
  if (code !== 0) {
    const error = (parsed as { error?: ErrorJson }).error;
    if (error !== undefined) {
      throw new OmniError(error.code, error.message, { hint: error.hint });
    }
    return parsed as Record<string, unknown>;
  }
  return Array.isArray(parsed) ? { result: parsed } : (parsed as Record<string, unknown>);
}

/** PNG files as MCP image parts. */
export async function pngImages(paths: readonly string[]): Promise<NonNullable<ToolResult['images']>> {
  return Promise.all(
    paths.map(async (path) => ({ data: (await readFile(path)).toString('base64'), mimeType: 'image/png' })),
  );
}
