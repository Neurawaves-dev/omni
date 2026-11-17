/** The folder an MCP server works in, and the rule that tool paths stay inside it. */
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { agentError } from '../errors.ts';

/** The real path of the nearest existing ancestor of `path` (a file may not exist yet). */
function realAncestor(path: string): string {
  let at = path;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return realpathSync(at);
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** `path` (relative to the project, or absolute) as an absolute path inside the project. Throws OMNI_AGENT_PROJECT_PATH. */
export function inProject(project: string, path: string): string {
  const abs = resolve(project, path);
  if (!inside(project, abs) || !inside(realpathSync(project), realAncestor(abs))) {
    throw agentError('OMNI_AGENT_PROJECT_PATH', `${path} is outside the project folder ${project}.`);
  }
  return abs;
}
