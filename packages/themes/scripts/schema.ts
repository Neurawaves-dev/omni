import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';

const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

export const SCHEMA_FILE = here('../schema/theme.schema.json');

/** Generate the JSON Schema of a theme as written (ThemeInput) from src/types.ts. */
export function generateThemeSchema(): Record<string, unknown> {
  const generator = createGenerator({
    path: here('../src/types.ts'),
    tsconfig: here('../tsconfig.json'),
    type: 'ThemeInput',
    expose: 'export',
    topRef: true,
    jsDoc: 'extended',
    skipTypeCheck: true,
    additionalProperties: false,
    sortProps: true,
  });
  const schema = generator.createSchema('ThemeInput') as Record<string, unknown>;
  return {
    $id: 'https://omni.neurawaves.dev/schema/theme.schema.json',
    title: 'Omni theme',
    ...schema,
  };
}

/** The schema file's exact text: 2-space JSON with a trailing newline. */
export function schemaText(schema: Record<string, unknown>): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}
