import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';

const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

export const SCHEMA_FILE = here('../schema/ir.schema.json');

/** Generate the JSON Schema of the IR from src/ir/types.ts. */
export function generateIrSchema(): Record<string, unknown> {
  const generator = createGenerator({
    path: here('../src/ir/types.ts'),
    tsconfig: here('../tsconfig.json'),
    type: 'Composition',
    expose: 'export',
    topRef: true,
    jsDoc: 'extended',
    skipTypeCheck: true,
    additionalProperties: false,
    sortProps: true,
  });
  const schema = generator.createSchema('Composition') as Record<string, unknown>;
  return {
    $id: 'https://omni.neurawaves.dev/schema/ir.schema.json',
    title: 'Omni composition IR',
    ...schema,
  };
}

/** The schema file's exact text: 2-space JSON with a trailing newline. */
export function schemaText(schema: Record<string, unknown>): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}
