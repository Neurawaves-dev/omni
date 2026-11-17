/**
 * The theme generator (T15b), as its own entry, `@omni/themes/generate`, so the
 * main `@omni/themes` entry stays free of `@omni/llm` for browser bundles such
 * as the studio UI that only need tokens and CSS variables.
 */
export type { ModelOptions } from './ask.ts';
export {
  type GeneratedTheme,
  type GenerateInput,
  type GenerationReport,
  generateTheme,
  generatorSchema,
} from './brief.ts';
export { type ReferenceImage, type ReferenceInput, referenceSchema, themeFromReference } from './reference.ts';
