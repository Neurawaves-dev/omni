/**
 * A small JSON Schema validator for structured model output. It runs in
 * Workers and browsers (no `new Function`, no dependency) and implements the
 * keywords that structured-output APIs accept. A keyword it does not
 * implement is an error (OMNI_LLM_BAD_SCHEMA), never silently ignored, so a
 * schema that validates here means what it says.
 */
import { llmError } from './errors.ts';
import type { JsonSchema } from './types.ts';

export type SchemaIssue = { path: string; message: string };
export type ValidationResult = { ok: true } | { ok: false; issues: SchemaIssue[] };

/** Keywords that only describe: accepted and ignored. */
const ANNOTATIONS = new Set([
  '$schema',
  '$id',
  '$comment',
  '$defs',
  'definitions',
  'title',
  'description',
  'default',
  'examples',
  'deprecated',
  'readOnly',
  'writeOnly',
  'format',
]);

const KEYWORDS = new Set([
  'type',
  'enum',
  'const',
  'properties',
  'required',
  'additionalProperties',
  'minProperties',
  'maxProperties',
  'items',
  'prefixItems',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'anyOf',
  'oneOf',
  'allOf',
  'not',
  '$ref',
]);

const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null', 'array', 'object']);
const MAX_DEPTH = 64;

type Schema = boolean | { readonly [key: string]: unknown };

const isObject = (v: unknown): v is { readonly [key: string]: unknown } =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function bad(path: string, message: string): never {
  throw llmError('OMNI_LLM_BAD_SCHEMA', `Schema ${path}: ${message}`, { path });
}

const compiled = new WeakMap<object, RegExp>();
function patternOf(schema: { readonly [key: string]: unknown }, path: string): RegExp {
  const known = compiled.get(schema);
  if (known !== undefined) return known;
  try {
    const re = new RegExp(String(schema.pattern), 'u');
    compiled.set(schema, re);
    return re;
  } catch {
    return bad(path, `pattern ${JSON.stringify(schema.pattern)} is not a valid regular expression`);
  }
}

function resolveRef(root: Schema, ref: string, path: string): Schema {
  if (ref === '#') return root;
  const m = /^#\/(\$defs|definitions)\/([^/]+)$/.exec(ref);
  if (m === null || !isObject(root)) return bad(path, `$ref ${JSON.stringify(ref)} must be "#" or "#/$defs/<name>"`);
  const table = root[m[1] as string];
  const name = decodeURIComponent(m[2] as string)
    .replaceAll('~1', '/')
    .replaceAll('~0', '~');
  const target = isObject(table) ? table[name] : undefined;
  if (target === undefined) return bad(path, `$ref ${JSON.stringify(ref)} points at nothing`);
  return target as Schema;
}

/** Throw OMNI_LLM_BAD_SCHEMA unless every keyword in `schema` is one the validator implements. */
export function checkSchema(schema: unknown, path = '$'): void {
  walk(schema as Schema, schema as Schema, path, new Set(), 0);
}

function walk(node: Schema, root: Schema, path: string, seen: Set<object>, depth: number): void {
  if (typeof node === 'boolean') return;
  if (!isObject(node)) bad(path, 'a schema is an object or true or false');
  if (depth > MAX_DEPTH) bad(path, 'nested deeper than 64 levels');
  if (seen.has(node)) return;
  seen.add(node);
  for (const key of Object.keys(node)) {
    if (!KEYWORDS.has(key) && !ANNOTATIONS.has(key)) {
      bad(path, `keyword "${key}" is not supported by the validator`);
    }
  }
  const type = node.type;
  if (type !== undefined) {
    const list = Array.isArray(type) ? type : [type];
    for (const t of list)
      if (typeof t !== 'string' || !TYPES.has(t)) bad(`${path}.type`, `unknown type ${JSON.stringify(t)}`);
  }
  if (node.pattern !== undefined) patternOf(node, `${path}.pattern`);
  if (
    node.required !== undefined &&
    !(Array.isArray(node.required) && node.required.every((r) => typeof r === 'string'))
  ) {
    bad(`${path}.required`, 'must be a list of property names');
  }
  if (node.enum !== undefined && !Array.isArray(node.enum)) bad(`${path}.enum`, 'must be a list');
  for (const key of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties']) {
    const n = node[key];
    if (n !== undefined && !(typeof n === 'number' && Number.isInteger(n) && n >= 0)) {
      bad(`${path}.${key}`, 'must be a non-negative integer');
    }
  }
  for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf']) {
    const n = node[key];
    if (n !== undefined && !(typeof n === 'number' && Number.isFinite(n))) bad(`${path}.${key}`, 'must be a number');
  }
  if (typeof node.multipleOf === 'number' && node.multipleOf <= 0) bad(`${path}.multipleOf`, 'must be above 0');
  if (typeof node.$ref === 'string')
    walk(resolveRef(root, node.$ref, `${path}.$ref`), root, `${path}.$ref`, seen, depth + 1);
  else if (node.$ref !== undefined) bad(`${path}.$ref`, 'must be a string');
  if (isObject(node.properties)) {
    for (const [k, v] of Object.entries(node.properties))
      walk(v as Schema, root, `${path}.properties.${k}`, seen, depth + 1);
  } else if (node.properties !== undefined) bad(`${path}.properties`, 'must be an object of schemas');
  if (node.additionalProperties !== undefined)
    walk(node.additionalProperties as Schema, root, `${path}.additionalProperties`, seen, depth + 1);
  if (node.items !== undefined) walk(node.items as Schema, root, `${path}.items`, seen, depth + 1);
  if (node.not !== undefined) walk(node.not as Schema, root, `${path}.not`, seen, depth + 1);
  for (const key of ['prefixItems', 'anyOf', 'oneOf', 'allOf']) {
    const list = node[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) bad(`${path}.${key}`, 'must be a list of schemas');
    list.forEach((s, i) => {
      walk(s as Schema, root, `${path}.${key}[${i}]`, seen, depth + 1);
    });
  }
  for (const key of ['$defs', 'definitions']) {
    const table = node[key];
    if (isObject(table))
      for (const [k, v] of Object.entries(table)) walk(v as Schema, root, `${path}.${key}.${k}`, seen, depth + 1);
  }
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  return ak.length === Object.keys(bo).length && ak.every((k) => Object.hasOwn(bo, k) && deepEqual(ao[k], bo[k]));
}

const keyPath = (path: string, key: string) =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function typeMatches(type: string, value: unknown): boolean {
  switch (type) {
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isObject(value);
    default:
      return typeof value === type;
  }
}

function check(schema: Schema, value: unknown, path: string, root: Schema, issues: SchemaIssue[], depth: number): void {
  if (schema === true) return;
  if (schema === false) {
    issues.push({ path, message: 'no value is allowed here' });
    return;
  }
  if (depth > MAX_DEPTH) {
    issues.push({ path, message: 'schema recursion is deeper than 64 levels' });
    return;
  }
  if (typeof schema.$ref === 'string') check(resolveRef(root, schema.$ref, path), value, path, root, issues, depth + 1);
  const type = schema.type;
  if (type !== undefined) {
    const list = (Array.isArray(type) ? type : [type]) as string[];
    if (!list.some((t) => typeMatches(t, value))) {
      issues.push({ path, message: `expected ${list.join(' or ')}, got ${typeName(value)}` });
      return;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => deepEqual(e, value))) {
    issues.push({ path, message: `must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}` });
  }
  if (Object.hasOwn(schema, 'const') && !deepEqual(schema.const, value)) {
    issues.push({ path, message: `must equal ${JSON.stringify(schema.const)}` });
  }
  if (typeof value === 'number') checkNumber(schema, value, path, issues);
  if (typeof value === 'string') checkString(schema, value, path, issues);
  if (Array.isArray(value)) checkArray(schema, value, path, root, issues, depth);
  if (isObject(value)) checkObject(schema, value, path, root, issues, depth);
  if (Array.isArray(schema.allOf))
    for (const s of schema.allOf) check(s as Schema, value, path, root, issues, depth + 1);
  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((s) => trial(s as Schema, value, path, root, depth).length === 0);
    if (!ok) issues.push({ path, message: 'matches none of the anyOf options' });
  }
  if (Array.isArray(schema.oneOf)) {
    const hits = schema.oneOf.filter((s) => trial(s as Schema, value, path, root, depth).length === 0).length;
    if (hits !== 1) issues.push({ path, message: `matches ${hits} of the oneOf options, not exactly one` });
  }
  if (schema.not !== undefined && trial(schema.not as Schema, value, path, root, depth).length === 0) {
    issues.push({ path, message: 'matches a schema it must not match' });
  }
}

function trial(schema: Schema, value: unknown, path: string, root: Schema, depth: number): SchemaIssue[] {
  const out: SchemaIssue[] = [];
  check(schema, value, path, root, out, depth + 1);
  return out;
}

function checkNumber(
  schema: { readonly [key: string]: unknown },
  value: number,
  path: string,
  issues: SchemaIssue[],
): void {
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf } = schema;
  if (typeof minimum === 'number' && value < minimum) issues.push({ path, message: `must be at least ${minimum}` });
  if (typeof maximum === 'number' && value > maximum) issues.push({ path, message: `must be at most ${maximum}` });
  if (typeof exclusiveMinimum === 'number' && value <= exclusiveMinimum)
    issues.push({ path, message: `must be above ${exclusiveMinimum}` });
  if (typeof exclusiveMaximum === 'number' && value >= exclusiveMaximum)
    issues.push({ path, message: `must be below ${exclusiveMaximum}` });
  if (typeof multipleOf === 'number') {
    const q = value / multipleOf;
    if (Math.abs(q - Math.round(q)) > 1e-9) issues.push({ path, message: `must be a multiple of ${multipleOf}` });
  }
}

function checkString(
  schema: { readonly [key: string]: unknown },
  value: string,
  path: string,
  issues: SchemaIssue[],
): void {
  const length = Array.from(value).length;
  if (typeof schema.minLength === 'number' && length < schema.minLength)
    issues.push({ path, message: `must have at least ${schema.minLength} characters` });
  if (typeof schema.maxLength === 'number' && length > schema.maxLength)
    issues.push({ path, message: `must have at most ${schema.maxLength} characters` });
  if (schema.pattern !== undefined && !patternOf(schema, path).test(value))
    issues.push({ path, message: `must match the pattern ${String(schema.pattern)}` });
}

function checkArray(
  schema: { readonly [key: string]: unknown },
  value: readonly unknown[],
  path: string,
  root: Schema,
  issues: SchemaIssue[],
  depth: number,
): void {
  if (typeof schema.minItems === 'number' && value.length < schema.minItems)
    issues.push({ path, message: `must have at least ${schema.minItems} items` });
  if (typeof schema.maxItems === 'number' && value.length > schema.maxItems)
    issues.push({ path, message: `must have at most ${schema.maxItems} items` });
  if (schema.uniqueItems === true) {
    const dup = value.findIndex((x, i) => value.findIndex((y) => deepEqual(x, y)) !== i);
    if (dup >= 0) issues.push({ path: `${path}[${dup}]`, message: 'duplicates an earlier item' });
  }
  const prefix = Array.isArray(schema.prefixItems) ? (schema.prefixItems as Schema[]) : [];
  for (let i = 0; i < value.length; i++) {
    const s = i < prefix.length ? prefix[i] : schema.items;
    if (s !== undefined) check(s as Schema, value[i], `${path}[${i}]`, root, issues, depth + 1);
  }
}

function checkObject(
  schema: { readonly [key: string]: unknown },
  value: { readonly [key: string]: unknown },
  path: string,
  root: Schema,
  issues: SchemaIssue[],
  depth: number,
): void {
  const keys = Object.keys(value);
  if (typeof schema.minProperties === 'number' && keys.length < schema.minProperties)
    issues.push({ path, message: `must have at least ${schema.minProperties} properties` });
  if (typeof schema.maxProperties === 'number' && keys.length > schema.maxProperties)
    issues.push({ path, message: `must have at most ${schema.maxProperties} properties` });
  if (Array.isArray(schema.required)) {
    for (const r of schema.required as string[])
      if (!Object.hasOwn(value, r)) issues.push({ path: keyPath(path, r), message: 'is required' });
  }
  const props = isObject(schema.properties) ? schema.properties : {};
  for (const [k, v] of Object.entries(value)) {
    if (Object.hasOwn(props, k)) check(props[k] as Schema, v, keyPath(path, k), root, issues, depth + 1);
    else if (schema.additionalProperties === false)
      issues.push({ path: keyPath(path, k), message: 'is not an allowed property' });
    else if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
      check(schema.additionalProperties as Schema, v, keyPath(path, k), root, issues, depth + 1);
    }
  }
}

/** Validate a value against a schema. Throws OMNI_LLM_BAD_SCHEMA for an unsupported keyword. */
export function validateSchema(schema: JsonSchema | boolean, value: unknown): ValidationResult {
  checkSchema(schema);
  const issues: SchemaIssue[] = [];
  check(schema as Schema, value, '$', schema as Schema, issues, 0);
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}
