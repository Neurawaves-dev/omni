/** JSON paths, issue collection, and turning other packages' errors into OMNI_SCENE_* errors. */
import { closest, isOmniError, OmniError } from '@omni/core';
import { SCENE_ERRORS, type SceneErrorCode, sceneError } from '../errors.ts';

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** A child path: `a.b`, or `a["odd key"]` for keys that are not identifiers. */
export function at(base: string, key: string | number): string {
  if (typeof key === 'number') return `${base}[${key}]`;
  if (IDENT.test(key)) return base === '' ? key : `${base}.${key}`;
  return `${base}[${JSON.stringify(key)}]`;
}

export const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

export const show = (v: unknown): string => {
  if (v === undefined) return 'nothing';
  const text = JSON.stringify(v);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
};

/** Collects problems; never throws. Each problem has a scene code, a JSON path and a hint. */
export class Issues {
  readonly list: OmniError[] = [];
  readonly #seen = new Set<string>();

  add(
    code: SceneErrorCode,
    message: string,
    path: string,
    options: { hint?: string; details?: Record<string, unknown> } = {},
  ): void {
    const key = `${code}\u0000${path}\u0000${message}`;
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    this.list.push(
      sceneError(code, message, {
        path: path === '' ? '(scene)' : path,
        ...(options.hint === undefined ? {} : { hint: options.hint }),
        ...(options.details === undefined ? {} : { details: options.details }),
      }),
    );
  }

  /** An error from another package at a JSON path, under a scene code; its own code goes in details.source. */
  foreign(error: unknown, path: string): void {
    if (!isOmniError(error)) throw error;
    const nested = error.details?.issues;
    if (Array.isArray(nested) && nested.length > 1) {
      for (const issue of nested as { code: string; message: string; hint: string; path?: string }[]) {
        this.foreign(new OmniError(issue.code, issue.message, { hint: issue.hint }), path);
      }
      return;
    }
    const code = sceneCode(error.code);
    const details = { ...(error.details ?? {}), ...(error.code === code ? {} : { source: error.code }) };
    delete (details as { issues?: unknown }).issues;
    this.add(code, error.message, path, {
      hint: error.hint || SCENE_ERRORS[code].hint,
      ...(Object.keys(details).length === 0 ? {} : { details }),
    });
  }

  get count(): number {
    return this.list.length;
  }
}

const CODE_MAP: Record<string, SceneErrorCode> = {
  OMNI_CORE_UNKNOWN_PROP: 'OMNI_SCENE_UNKNOWN_PROP',
  OMNI_CORE_UNKNOWN_NODE_TYPE: 'OMNI_SCENE_UNKNOWN_TYPE',
  OMNI_CORE_BAD_VALUE: 'OMNI_SCENE_BAD_VALUE',
  OMNI_CORE_BAD_COLOR: 'OMNI_SCENE_BAD_VALUE',
  OMNI_CORE_BAD_EASING: 'OMNI_SCENE_BAD_ANIMATION',
  OMNI_CORE_BAD_TIME: 'OMNI_SCENE_BAD_TIME',
  OMNI_CORE_ANCHOR_SCOPE: 'OMNI_SCENE_BAD_TIME',
  OMNI_CORE_UNKNOWN_ANCHOR: 'OMNI_SCENE_UNKNOWN_ANCHOR',
  OMNI_CORE_UNRESOLVED_ANCHOR: 'OMNI_SCENE_UNRESOLVED_ANCHOR',
  OMNI_CORE_UNKNOWN_ASSET: 'OMNI_SCENE_UNKNOWN_ASSET',
  OMNI_CORE_ASSET_SIZE: 'OMNI_SCENE_UNKNOWN_ASSET',
  OMNI_CORE_UNKNOWN_NODE: 'OMNI_SCENE_UNKNOWN_NODE',
  OMNI_CORE_DUPLICATE_ID: 'OMNI_SCENE_DUPLICATE_ID',
  OMNI_CORE_BAD_ID: 'OMNI_SCENE_BAD_ID',
  OMNI_CORE_NEST_CONFLICT: 'OMNI_SCENE_DUPLICATE_ID',
};

/** The scene code for an error code from any package. */
export function sceneCode(code: string): SceneErrorCode {
  if (code in SCENE_ERRORS) return code as SceneErrorCode;
  const mapped = CODE_MAP[code];
  if (mapped !== undefined) return mapped;
  if (code.startsWith('OMNI_LAYOUT_')) return 'OMNI_SCENE_BAD_LAYOUT';
  if (code.startsWith('OMNI_AUDIO_')) return 'OMNI_SCENE_BAD_AUDIO';
  if (code.startsWith('OMNI_TEXT_')) return 'OMNI_SCENE_BAD_VALUE';
  if (code.startsWith('OMNI_SPEECH_')) return 'OMNI_SCENE_NARRATION';
  return 'OMNI_SCENE_INVALID';
}

/**
 * The nearest candidate: by edit distance (core's closest), else one the word
 * starts with, ends with or contains, ignoring case ("rectangle" gives "rect",
 * "fillColor" gives "fill").
 */
export function nearest(word: string, candidates: Iterable<string>): string | undefined {
  const list = [...candidates];
  const near = closest(word, list);
  if (near !== undefined) return near;
  const w = word.toLowerCase();
  const inside = list.filter((c) => c.length >= 3 && (w.startsWith(c.toLowerCase()) || w.includes(c.toLowerCase())));
  inside.sort((a, b) => b.length - a.length);
  const wider = list.filter((c) => w.length >= 3 && c.toLowerCase().startsWith(w));
  return inside[0] ?? wider[0];
}

/** " Did you mean "x"?" for the nearest candidate, or "". */
export function didYouMean(word: string, candidates: Iterable<string>): string {
  const match = nearest(word, candidates);
  return match === undefined ? '' : ` Did you mean "${match}"?`;
}

/** Report keys of an object that are not allowed, suggesting the nearest allowed one. */
export function checkKeys(
  issues: Issues,
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  what: string,
  code: SceneErrorCode = 'OMNI_SCENE_UNKNOWN_FIELD',
): void {
  for (const key of Object.keys(value)) {
    if (allowed.includes(key)) continue;
    issues.add(code, `${what} has no field "${key}".${didYouMean(key, allowed)}`, at(path, key), {
      details: { allowed: [...allowed] },
    });
  }
}
