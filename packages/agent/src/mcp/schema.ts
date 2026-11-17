/**
 * Input checking for MCP tools: a small validator for the JSON Schema subset
 * the tools use (objects with typed properties, enums, ranges, arrays), so a
 * wrong call comes back with every problem and the property it concerns.
 */

export type JsonSchema = {
  type?: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  additionalProperties?: boolean;
  enum?: readonly (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  items?: JsonSchema;
  default?: unknown;
};

/** Every way `value` breaks `schema`, as `path: problem` lines. Empty means it fits. */
export function validate(schema: JsonSchema, value: unknown, path = ''): string[] {
  const where = path === '' ? 'arguments' : path;
  const problems: string[] = [];
  const type = schema.type;
  const kind = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (type === 'object') {
    if (kind !== 'object') return [`${where}: expected an object, got ${kind}`];
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (obj[key] === undefined) problems.push(`${path === '' ? '' : `${path}.`}${key}: is required`);
    }
    for (const [key, v] of Object.entries(obj)) {
      const child = schema.properties?.[key];
      if (child === undefined) {
        if (schema.additionalProperties === false)
          problems.push(`${path === '' ? '' : `${path}.`}${key}: is not a known property`);
      } else if (v !== undefined) problems.push(...validate(child, v, `${path === '' ? '' : `${path}.`}${key}`));
    }
    return problems;
  }
  if (type === 'array') {
    if (kind !== 'array') return [`${where}: expected an array, got ${kind}`];
    const list = value as unknown[];
    if (schema.minItems !== undefined && list.length < schema.minItems)
      problems.push(`${where}: needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && list.length > schema.maxItems)
      problems.push(`${where}: allows at most ${schema.maxItems} items`);
    if (schema.items !== undefined) {
      for (const [i, item] of list.entries()) problems.push(...validate(schema.items, item, `${where}[${i}]`));
    }
    return problems;
  }
  if (type === 'string') {
    if (kind !== 'string') return [`${where}: expected a string, got ${kind}`];
    const text = value as string;
    if (schema.minLength !== undefined && text.length < schema.minLength) problems.push(`${where}: must not be empty`);
    if (schema.maxLength !== undefined && text.length > schema.maxLength)
      problems.push(`${where}: is longer than ${schema.maxLength} characters`);
  } else if (type === 'number' || type === 'integer') {
    if (kind !== 'number' || !Number.isFinite(value)) return [`${where}: expected a number, got ${kind}`];
    const n = value as number;
    if (type === 'integer' && !Number.isInteger(n)) problems.push(`${where}: expected an integer, got ${n}`);
    if (schema.minimum !== undefined && n < schema.minimum)
      problems.push(`${where}: must be at least ${schema.minimum}, got ${n}`);
    if (schema.maximum !== undefined && n > schema.maximum)
      problems.push(`${where}: must be at most ${schema.maximum}, got ${n}`);
  } else if (type === 'boolean' && kind !== 'boolean') return [`${where}: expected true or false, got ${kind}`];
  if (schema.enum !== undefined && !schema.enum.includes(value as string | number | boolean)) {
    problems.push(`${where}: must be one of ${schema.enum.join(', ')}, got ${JSON.stringify(value)}`);
  }
  return problems;
}
