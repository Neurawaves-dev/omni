import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';

const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

export const SCHEMA_FILE = here('../schema/audio-graph.schema.json');

/** Generate the JSON Schema of Composition.audio from src/graph/types.ts. */
export function generateAudioSchema(): Record<string, unknown> {
  const generator = createGenerator({
    path: here('../src/graph/types.ts'),
    tsconfig: here('../tsconfig.json'),
    type: 'CompositionAudio',
    expose: 'export',
    topRef: true,
    jsDoc: 'extended',
    skipTypeCheck: true,
    additionalProperties: false,
    sortProps: true,
  });
  const schema = generator.createSchema('CompositionAudio') as Record<string, unknown>;
  return {
    $id: 'https://omni.neurawaves.dev/schema/audio-graph.schema.json',
    title: 'Omni audio graph (Composition.audio)',
    ...schema,
  };
}

/** The schema file's exact text: 2-space JSON with a trailing newline. */
export function schemaText(schema: Record<string, unknown>): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}
