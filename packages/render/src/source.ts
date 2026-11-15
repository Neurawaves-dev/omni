/**
 * Where a composition comes from. Worker threads cannot receive functions,
 * so a composition with TS expressions travels as a module to import (each
 * worker runs it); one without expressions can travel as serialized JSON.
 */
import { pathToFileURL } from 'node:url';
import { type Composition, type Json, parse, serialize, subtreeHasExpressions } from '@omni/core';
import { renderError } from './errors.ts';

export type CompositionSource =
  | {
      kind: 'module';
      /** File URL or path of an ES module (TypeScript is fine on Node 22.18+). */
      url: string;
      /** The export to use. Default "default". */
      exportName?: string;
      /** Passed to the export when it is a function: preset, size, frame rate, or anything JSON. */
      params?: Json;
    }
  | { kind: 'json'; text: string };

/** What a module may export. */
export type CompositionFactory = (params: never) => Composition | Promise<Composition>;

function isComposition(value: unknown): value is Composition {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Partial<Composition>;
  return v.irVersion === 1 && typeof v.root === 'string' && typeof v.nodes === 'object' && v.nodes !== null;
}

/** A module source for a file path or URL. */
export function moduleSource(pathOrUrl: string, params?: Json, exportName?: string): CompositionSource {
  const url = /^[a-z]+:/i.test(pathOrUrl) ? pathOrUrl : pathToFileURL(pathOrUrl).href;
  return {
    kind: 'module',
    url,
    ...(params === undefined ? {} : { params }),
    ...(exportName === undefined ? {} : { exportName }),
  };
}

/** Load a composition from its source. */
export async function loadComposition(source: CompositionSource): Promise<Composition> {
  if (source.kind === 'json') return parse(source.text);
  let mod: Record<string, unknown>;
  try {
    mod = (await import(source.url)) as Record<string, unknown>;
  } catch (cause) {
    throw renderError(
      'OMNI_RENDER_BAD_SOURCE',
      `Could not import ${source.url}: ${(cause as Error)?.message ?? cause}`,
      {
        cause,
      },
    );
  }
  const name = source.exportName ?? 'default';
  const exported = mod[name];
  const value =
    typeof exported === 'function' ? await (exported as (p: unknown) => unknown)(source.params ?? {}) : exported;
  if (!isComposition(value)) {
    throw renderError(
      'OMNI_RENDER_BAD_SOURCE',
      `Export "${name}" of ${source.url} is not a composition${typeof exported === 'function' ? ' (the function returned something else)' : ''}.`,
    );
  }
  return value;
}

/** A source workers can load: JSON when the composition has no TS expressions. */
export function sourceFor(ir: Composition, given?: CompositionSource): CompositionSource {
  if (given !== undefined) return given;
  if (subtreeHasExpressions(ir, ir.root)) {
    throw renderError(
      'OMNI_RENDER_NEEDS_MODULE',
      `Composition "${ir.id}" has TS expressions, which cannot be sent to workers.`,
    );
  }
  return { kind: 'json', text: serialize(ir) };
}
