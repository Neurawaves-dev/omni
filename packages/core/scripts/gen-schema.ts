// Writes schema/ir.schema.json from the IR types. Run: pnpm -F @omni/core gen:schema
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { generateIrSchema, SCHEMA_FILE, schemaText } from './schema.ts';

mkdirSync(dirname(SCHEMA_FILE), { recursive: true });
writeFileSync(SCHEMA_FILE, schemaText(generateIrSchema()));
console.log(`wrote ${SCHEMA_FILE}`);
