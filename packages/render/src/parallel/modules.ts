/**
 * Worker modules: the ES modules every render worker imports before it loads
 * its composition. A worker thread starts with nothing registered, so a
 * package that registers node types, drawers, a layout pass, an expression
 * language or asset loaders adds the module that does it (its entry) here,
 * when it is imported:
 *
 *   registerWorkerModule(import.meta.url);
 *
 * Importing the package is then enough for parallel renders. Browser-safe:
 * browsers have no render workers, so there the list is kept and never read.
 */
import { renderError } from '../errors.ts';

const modules: string[] = [];

/** Make every render worker import this module (an absolute URL, normally `import.meta.url`) first. Repeats are ignored. */
export function registerWorkerModule(url: string): void {
  // A bundle without import.meta.url passes undefined; only browsers run bundles, and they have no render workers.
  if (typeof url !== 'string' || url === '') return;
  if (!URL.canParse(url)) {
    throw renderError('OMNI_RENDER_BAD_OPTIONS', `Worker module "${url}" is not an absolute URL.`, {
      hint: 'Pass import.meta.url of the module that registers your node types or drawers; bare package names do not resolve from the worker.',
    });
  }
  if (!modules.includes(url)) modules.push(url);
}

/** The registered worker modules, in registration order. */
export function workerModules(): string[] {
  return [...modules];
}
