// Writes schema/*.schema.json from the brief and storyboard types. Run: pnpm -F @omni/agent gen:schema
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  BRIEF_SCHEMA_FILE,
  generateBriefSchema,
  generateStoryboardSchema,
  STORYBOARD_SCHEMA_FILE,
  schemaText,
} from './schema.ts';

mkdirSync(dirname(BRIEF_SCHEMA_FILE), { recursive: true });
writeFileSync(BRIEF_SCHEMA_FILE, schemaText(generateBriefSchema()));
console.log(`wrote ${BRIEF_SCHEMA_FILE}`);
writeFileSync(STORYBOARD_SCHEMA_FILE, schemaText(generateStoryboardSchema()));
console.log(`wrote ${STORYBOARD_SCHEMA_FILE}`);
