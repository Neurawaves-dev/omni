// Writes schema/audio-graph.schema.json from the graph types. Run: pnpm -F @omni/audio gen:schema
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { generateAudioSchema, SCHEMA_FILE, schemaText } from './schema.ts';

mkdirSync(dirname(SCHEMA_FILE), { recursive: true });
writeFileSync(SCHEMA_FILE, schemaText(generateAudioSchema()));
console.log(`wrote ${SCHEMA_FILE}`);
