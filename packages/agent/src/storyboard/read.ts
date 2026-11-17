/** Reading a storyboard file: JSON, checked against the generated schema, with every problem listed. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type JsonSchema, validateSchema } from '@omni/llm';
import { agentError } from '../errors.ts';
import type { Storyboard } from './types.ts';

export const STORYBOARD_SCHEMA_FILE = fileURLToPath(new URL('../../schema/storyboard.schema.json', import.meta.url));

/** Every problem of a storyboard value, as `path: message` lines. */
export function storyboardProblems(value: unknown): string[] {
  const schema = JSON.parse(readFileSync(STORYBOARD_SCHEMA_FILE, 'utf8')) as JsonSchema;
  const result = validateSchema(schema, value);
  const problems = result.ok ? [] : result.issues.map((i) => `${i.path}: ${i.message}`);
  if (result.ok) {
    const seen = new Set<string>();
    for (const [i, scene] of (value as Storyboard).scenes.entries()) {
      if (seen.has(scene.id)) problems.push(`$.scenes[${i}].id: "${scene.id}" is used twice.`);
      seen.add(scene.id);
    }
  }
  return problems;
}

/** Read and check a storyboard file. Throws OMNI_AGENT_BAD_STORYBOARD with every problem. */
export function readStoryboard(file: string, cwd: string): { path: string; storyboard: Storyboard } {
  const path = resolve(cwd, file);
  if (!existsSync(path)) throw agentError('OMNI_AGENT_BAD_STORYBOARD', `The storyboard file ${file} does not exist.`);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw agentError('OMNI_AGENT_BAD_STORYBOARD', `${file} is not JSON: ${(error as Error).message}`);
  }
  const problems = storyboardProblems(value);
  if (problems.length > 0) {
    throw agentError(
      'OMNI_AGENT_BAD_STORYBOARD',
      `${file} is not a valid storyboard: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? ` (and ${problems.length - 5} more)` : ''}`,
      { details: { issues: problems } },
    );
  }
  return { path, storyboard: value as Storyboard };
}
