import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENT_ERRORS } from './errors.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CATALOG = join(ROOT, 'docs', 'agents', 'errors.md');

/** Folders that hold no source of ours. */
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'out',
  'dist',
  'coverage',
  '.omni',
  '.wrangler',
  '.vitest',
  'docs',
  'fixtures',
  'scaffold-run',
  'theme-run',
]);

/** Source files: code that can throw. Tests and their fixtures only mention codes they expect. */
const isSource = (file: string): boolean =>
  /\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(file) &&
  !/\.(test|prop\.test|spec)\.[a-z]+$/.test(file) &&
  !file.endsWith('.d.ts');

/**
 * `OMNI_*` names that are not error codes: environment variables and exported
 * constants. Anything else with three or more parts must be in the catalog.
 */
const NOT_ERROR_CODES = new Map<string, string>([
  ['OMNI_VOICE_PROVIDER', 'environment variable: the default voice provider'],
  ['OMNI_CACHE_DIR', 'environment variable: where the disk cache lives'],
  ['OMNI_MAX_USD', 'environment variable: the cost limit of paid steps'],
  ['OMNI_MAX_RENDER_MINUTES', 'environment variable: the render-time limit of a render'],
  ['OMNI_SPEECH_USD_PER_MBYTE_STANDARD', 'environment variable: overrides the standard voice rate of the cost preview'],
  [
    'OMNI_SPEECH_USD_PER_MBYTE_EXPRESSIVE',
    'environment variable: overrides the expressive voice rate of the cost preview',
  ],
  ['OMNI_MODEL_PROVIDER', 'environment variable: the default model provider of omni storyboard'],
  ['OMNI_MODEL_BASE_URL', 'environment variable: the endpoint of an openai-compatible model server'],
  ['OMNI_MODEL_API_KEY', 'environment variable: the key of an openai-compatible model server'],
  ['OMNI_BIN_DIR', 'environment variable: where `pnpm omni:link` writes the omni launcher (T30)'],
  ['OMNI_MODEL_PRESET', 'environment variable: the bring-your-own-model preset (@omni/llm byokFromEnv)'],
  ['OMNI_ACP_TOKEN', 'environment variable: the bearer token of omni-acp serve'],
  ['OMNI_ACP_DEBUG', 'environment variable: print the ACP agent stderr in omni-acp serve'],
  ['OMNI_LIVE_URL', 'environment variable: the live-agent control server the MCP relay calls'],
  ['OMNI_LIVE_TOKEN', 'environment variable: the live-agent control server token'],
  ['OMNI_LIVE_TAKE', 'environment variable: the recorded live-agent take the episode film reads'],
  ['OMNI_LIVE_LLM_URL', 'environment variable of the live demo server'],
  ['OMNI_LIVE_LLM_KEY', 'environment variable of the live demo server'],
  ['OMNI_LIVE_LLM_MODEL', 'environment variable of the live demo server'],
  ['OMNI_EXPR_LANGUAGE', 'constant: the omni expression language definition'],
  ['OMNI_FORBIDDEN_NAMES', 'environment variable of the vendor-name scan'],
  ['OMNI_FC_SEED', 'environment variable: replay a property-test failure'],
  ['OMNI_FC_PATH', 'environment variable: replay a property-test failure'],
]);

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) walk(join(dir, entry.name), out);
    } else if (isSource(entry.name)) out.push(join(dir, entry.name));
  }
  return out;
}

/** Every code-shaped name in the repo's source, with the files that mention it. */
function codesInSource(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of walk(ROOT, [])) {
    const text = readFileSync(file, 'utf8');
    // At least three parts (OMNI_AREA_NAME); a trailing underscore is a prefix test, not a code.
    for (const match of text.matchAll(/\bOMNI_[A-Z0-9]+(?:_[A-Z0-9]+)+\b(?!_)/g)) {
      const code = match[0];
      if (NOT_ERROR_CODES.has(code)) continue;
      const files = found.get(code) ?? [];
      if (!files.includes(file)) files.push(file);
      found.set(code, files);
    }
  }
  return found;
}

/** The catalog's entries: the text under each `### CODE` heading. */
function catalogEntries(): Map<string, string> {
  const entries = new Map<string, string>();
  const lines = readFileSync(CATALOG, 'utf8').split('\n');
  let code: string | undefined;
  let body: string[] = [];
  const flush = (): void => {
    if (code !== undefined) entries.set(code, body.join('\n'));
  };
  for (const line of lines) {
    const heading = /^### (OMNI_[A-Z0-9_]+)\s*$/.exec(line);
    if (heading !== null || /^#{1,2} /.test(line)) {
      flush();
      code = heading?.[1];
      body = [];
    } else body.push(line);
  }
  flush();
  return entries;
}

describe('the error catalog', () => {
  it('finds the codes in the source, so the check below means something', () => {
    const codes = codesInSource();
    expect(codes.size).toBeGreaterThan(150);
    expect(codes.has('OMNI_CORE_INVALID_IR')).toBe(true);
    expect(codes.has('OMNI_RENDER_FFMPEG_MISSING')).toBe(true);
    expect(codes.has('OMNI_AGENT_USAGE')).toBe(true);
    expect(codes.has('OMNI_VOICE_PROVIDER')).toBe(false);
    const sources = [...codes.values()].flat();
    expect(sources.some((f) => f.endsWith('.test.ts'))).toBe(false);
  });

  it('has an entry with a fix for every OMNI_* code the source throws', () => {
    const entries = catalogEntries();
    const missing: string[] = [];
    const noFix: string[] = [];
    for (const [code, files] of codesInSource()) {
      const entry = entries.get(code);
      const where = `${code} (${relative(ROOT, files[0] as string)})`;
      if (entry === undefined) missing.push(where);
      else if (!/\bFix\b/.test(entry)) noFix.push(where);
    }
    expect(missing, 'add each to docs/agents/errors.md as `### CODE`, a description and `Fix: ...`').toEqual([]);
    expect(noFix, 'these entries need a one-line `Fix: ...` (the word Fix, then what to change)').toEqual([]);
  });

  it('keeps every entry a heading of its own, with its code spelled the way its anchor needs', () => {
    for (const code of catalogEntries().keys()) expect(code).toMatch(/^OMNI_[A-Z0-9]+(_[A-Z0-9]+)+$/);
  });

  it('documents every agent-surface code, with the fix its hint gives', () => {
    const entries = catalogEntries();
    for (const [code, info] of Object.entries(AGENT_ERRORS)) {
      const entry = entries.get(code);
      expect(entry, `${code} is missing from errors.md`).toBeDefined();
      expect(entry).toContain(info.hint);
    }
  });
});
