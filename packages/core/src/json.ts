import { OmniError } from './errors.ts';

/** A JSON value. */
export type Json = null | boolean | number | string | Json[] | JsonObject;
export type JsonObject = { [key: string]: Json };

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Canonical JSON: keys sorted by UTF-16 code units, no whitespace, numbers in
 * ECMAScript shortest round-trip form with -0 written as 0 (RFC 8785 style).
 * Object keys whose value is undefined are skipped. Anything that is not JSON
 * (functions, NaN, Infinity, class instances, cycles) throws
 * OMNI_CORE_NOT_SERIALIZABLE.
 */
export function canonicalJson(value: unknown): string {
  const parts: string[] = [];
  write(value, parts, '$', new Set());
  return parts.join('');
}

function write(value: unknown, out: string[], path: string, seen: Set<object>): void {
  if (value === null) {
    out.push('null');
    return;
  }
  switch (typeof value) {
    case 'boolean':
      out.push(value ? 'true' : 'false');
      return;
    case 'number':
      if (!Number.isFinite(value)) {
        throw new OmniError('OMNI_CORE_NOT_SERIALIZABLE', `${String(value)} is not a JSON number.`, {
          path,
        });
      }
      out.push(Object.is(value, -0) ? '0' : JSON.stringify(value));
      return;
    case 'string':
      out.push(JSON.stringify(value));
      return;
    case 'object':
      break;
    default:
      throw new OmniError('OMNI_CORE_NOT_SERIALIZABLE', `A ${typeof value} is not JSON.`, { path });
  }
  const object = value as object;
  if (seen.has(object)) {
    throw new OmniError('OMNI_CORE_NOT_SERIALIZABLE', 'The value contains a cycle.', { path });
  }
  seen.add(object);
  if (Array.isArray(object)) {
    out.push('[');
    for (let i = 0; i < object.length; i++) {
      if (i > 0) out.push(',');
      const item: unknown = object[i];
      if (item === undefined) {
        throw new OmniError('OMNI_CORE_NOT_SERIALIZABLE', 'Arrays cannot hold undefined.', {
          path: `${path}[${i}]`,
        });
      }
      write(item, out, `${path}[${i}]`, seen);
    }
    out.push(']');
  } else {
    if (!isPlainObject(object)) {
      throw new OmniError(
        'OMNI_CORE_NOT_SERIALIZABLE',
        `A ${object.constructor?.name ?? 'non-plain'} object is not JSON.`,
        { path },
      );
    }
    const record = object as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    out.push('{');
    let first = true;
    for (const key of keys) {
      const item = record[key];
      if (item === undefined) continue;
      if (!first) out.push(',');
      first = false;
      out.push(JSON.stringify(key), ':');
      write(item, out, `${path}.${key}`, seen);
    }
    out.push('}');
  }
  seen.delete(object);
}

/** Parse JSON text, throwing OMNI_CORE_PARSE with the parser's message on bad input. */
export function parseJson(text: string): Json {
  try {
    return JSON.parse(text) as Json;
  } catch (error) {
    throw new OmniError('OMNI_CORE_PARSE', (error as Error).message, { cause: error });
  }
}

/** Freeze a JSON-like value and everything inside it. Functions are left as they are. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

/** Structural equality of JSON values; numbers compare with ===, so 0 equals -0. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!jsonEqual(a[i], b[i])) return false;
    return true;
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const key of ka) if (!jsonEqual(ra[key], rb[key])) return false;
  return true;
}
