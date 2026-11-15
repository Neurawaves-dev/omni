import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';

const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

export const SCHEMA_FILE = here('../schema/scene.schema.json');

/** Generate the JSON Schema of the scene format from src/scene/types.ts. */
export function generateSceneSchema(): Record<string, unknown> {
  const generator = createGenerator({
    path: here('../src/scene/types.ts'),
    tsconfig: here('../tsconfig.json'),
    type: 'Scene',
    expose: 'export',
    topRef: true,
    jsDoc: 'extended',
    skipTypeCheck: true,
    additionalProperties: false,
    sortProps: true,
  });
  const schema = generator.createSchema('Scene') as Record<string, unknown> & { definitions: Record<string, unknown> };
  // Prop values are not referenced from Scene (a node's props are an open record), so add their definitions for sceneSchema().
  const props = generator.createSchema('SceneProp') as { definitions: Record<string, unknown> };
  schema.definitions = Object.fromEntries(
    Object.entries({ ...schema.definitions, ...props.definitions }).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  return {
    $id: 'https://omni.neurawaves.dev/schema/scene.schema.json',
    title: 'Omni JSON scene',
    ...schema,
  };
}

/** The schema file's exact text: 2-space JSON with a trailing newline. */
export function schemaText(schema: Record<string, unknown>): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}
