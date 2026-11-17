import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';

const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

export const BRIEF_SCHEMA_FILE = here('../schema/brief.schema.json');
export const STORYBOARD_SCHEMA_FILE = here('../schema/storyboard.schema.json');

/** Generate the JSON Schema of a type exported from a source file. */
function generate(path: string, type: string, id: string, title: string): Record<string, unknown> {
  const generator = createGenerator({
    path: here(path),
    tsconfig: here('../tsconfig.json'),
    type,
    expose: 'export',
    topRef: true,
    jsDoc: 'extended',
    skipTypeCheck: true,
    additionalProperties: false,
    sortProps: true,
  });
  const schema = generator.createSchema(type) as Record<string, unknown>;
  return { $id: `https://omni.neurawaves.dev/schema/${id}`, title, ...schema };
}

/** The brief's JSON Schema, from src/brief/types.ts. */
export function generateBriefSchema(): Record<string, unknown> {
  return generate('../src/brief/types.ts', 'Brief', 'brief.schema.json', 'Omni brief');
}

/** The storyboard's JSON Schema, from src/storyboard/types.ts. */
export function generateStoryboardSchema(): Record<string, unknown> {
  return generate('../src/storyboard/types.ts', 'Storyboard', 'storyboard.schema.json', 'Omni storyboard');
}

/** The exact text of a schema file: 2-space JSON with a trailing newline. */
export function schemaText(schema: Record<string, unknown>): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}
