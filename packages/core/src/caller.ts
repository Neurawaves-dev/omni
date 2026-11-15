/**
 * Which module called into a registry, read from the call stack. Used only to
 * name the package behind a registration in error messages (render workers
 * report the package that forgot to add itself to the worker modules), so it
 * is best effort: undefined when the stack does not say.
 */

/** A stack frame's location: a URL (file:, http:, ...) or an absolute path, then line and column. */
const LOCATION = /((?:[a-z][a-z0-9+.-]*:\/\/|\/)[^\s()]*?):\d+:\d+\)?$/i;

function pathOf(location: string): string {
  if (!location.includes('://')) return location;
  try {
    return decodeURIComponent(new URL(location).pathname);
  } catch {
    return location;
  }
}

/**
 * The first module on the current call stack other than this file and `skip` (the registry's own file, as its
 * import.meta.url), as a URL. Plain paths (some test runners print them) come back as file: URLs.
 */
export function callerModule(skip: string): string | undefined {
  const stack = new Error().stack;
  if (stack === undefined) return undefined;
  const skipped = new Set([pathOf(import.meta.url), pathOf(skip)]);
  for (const line of stack.split('\n').slice(1)) {
    const match = LOCATION.exec(line.trim());
    if (match === null) continue;
    const location = match[1] as string;
    if (skipped.has(pathOf(location))) continue;
    return location.startsWith('/') ? `file://${encodeURI(location)}` : location;
  }
  return undefined;
}
