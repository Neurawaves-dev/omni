/**
 * Values of the expression language: numbers, booleans, text, null, lists of
 * numbers (vectors and colors as [r, g, b, a] in 0..1), and opaque values
 * read from props or the theme (paints, objects) that can be passed along
 * but not computed with. Host values are copied in, never referenced, so no
 * expression can reach a host object or its prototype.
 */
import type { Json } from '@omni/core';

/** A prop or theme value the language cannot compute with (a paint object, a mixed list); it can only be passed on. */
export class Opaque {
  readonly value: Json;
  constructor(value: Json) {
    this.value = value;
    Object.freeze(this);
  }
}

export type Value = number | boolean | string | null | readonly number[] | Opaque;

export function kindOf(v: Value): string {
  if (v === null) return 'null';
  if (typeof v === 'number') return 'a number';
  if (typeof v === 'boolean') return 'a boolean';
  if (typeof v === 'string') return 'text';
  if (v instanceof Opaque) return 'an object';
  return `a list of ${v.length}`;
}

const isNumberList = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Copy a host value (a prop, a theme token) into the language. */
export function fromHost(v: unknown): Value {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  if (isNumberList(v)) return Object.freeze([...v]);
  try {
    return new Opaque(JSON.parse(JSON.stringify(v)) as Json);
  } catch {
    return null;
  }
}

/** The result handed back to core, which normalizes it for the prop. */
export function toHost(v: Value): unknown {
  if (v instanceof Opaque) return v.value;
  if (Array.isArray(v)) return [...v];
  return v;
}

/** Structural equality for == and !=. */
export function equal(a: Value, b: Value): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => x === b[i]);
  if (a instanceof Opaque && b instanceof Opaque) return JSON.stringify(a.value) === JSON.stringify(b.value);
  return a === b;
}
