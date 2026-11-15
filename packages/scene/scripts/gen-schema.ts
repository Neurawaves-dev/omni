// Writes schema/scene.schema.json from the scene types. Run: pnpm -F @omni/scene gen:schema
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { generateSceneSchema, SCHEMA_FILE, schemaText } from './schema.ts';

mkdirSync(dirname(SCHEMA_FILE), { recursive: true });
writeFileSync(SCHEMA_FILE, schemaText(generateSceneSchema()));
console.log(`wrote ${SCHEMA_FILE}`);
