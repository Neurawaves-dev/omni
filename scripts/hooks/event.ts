/**
 * Shared by the Kiro hook scripts. A command hook gets the event as JSON on
 * STDIN (hook_event_name, cwd, session_id, and for file triggers the saved
 * file). Kiro's docs say a file hook "receives the saved file path" but do
 * not name the field, so every plausible name is read (see eventFiles).
 */
import { resolve } from 'node:path';

export type HookEvent = Record<string, unknown>;

/** The event on STDIN as an object; {} for a terminal, empty or invalid input. */
export async function readEvent(
  stream: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
): Promise<HookEvent> {
  if (stream.isTTY === true) return {};
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as HookEvent) : {};
  } catch {
    return {};
  }
}

const PATH_KEYS = ['file_path', 'filePath', 'path', 'file', 'filename'];
const LIST_KEYS = ['files', 'file_paths', 'paths'];

function pick(source: unknown, out: string[]): void {
  if (typeof source !== 'object' || source === null) return;
  const record = source as Record<string, unknown>;
  for (const key of PATH_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') out.push(value);
  }
  for (const key of LIST_KEYS) {
    const value = record[key];
    if (Array.isArray(value)) for (const item of value) if (typeof item === 'string' && item !== '') out.push(item);
  }
}

/** The files an event names, as absolute paths (relative ones resolve against the event's `cwd`). */
export function eventFiles(event: HookEvent): string[] {
  const found: string[] = [];
  pick(event, found);
  pick(event.tool_input, found);
  pick(event.tool_response, found);
  const base = typeof event.cwd === 'string' && event.cwd !== '' ? event.cwd : process.cwd();
  return [...new Set(found.map((f) => resolve(base, f)))];
}
