// Writes schema/theme.schema.json from the theme types. Run: pnpm -F @omni/themes gen:schema
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { generateThemeSchema, SCHEMA_FILE, schemaText } from './schema.ts';

mkdirSync(dirname(SCHEMA_FILE), { recursive: true });
writeFileSync(SCHEMA_FILE, schemaText(generateThemeSchema()));
console.log(`wrote ${SCHEMA_FILE}`);
