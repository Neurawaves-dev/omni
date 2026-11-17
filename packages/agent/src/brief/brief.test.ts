import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateSchema } from '@omni/llm';
import { afterAll, describe, expect, it } from 'vitest';
import { BRIEF_SCHEMA_FILE, generateBriefSchema, schemaText } from '../../scripts/schema.ts';
import { json, tempDir, text } from '../../test/helpers.ts';
import { checkBrief } from './check.ts';
import { briefTemplate } from './template.ts';
import { BRIEF_LAYERS, type Brief } from './types.ts';

const dir = tempDir('brief');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The template with the three layers an author writes, filled in. */
function filled(): Brief {
  const brief = briefTemplate('Launch');
  brief.objective = 'Show product managers how the new planner saves them an hour each week.';
  brief.story = {
    audience: 'Product managers who plan in spreadsheets',
    structure: 'hook, problem, solution, proof, call to action',
    beats: ['A messy spreadsheet fills the screen', 'The planner sorts it in one move', 'A clock shows an hour saved'],
  };
  brief.artDirection = { mood: 'Calm and tidy, like a clean desk in morning light', theme: 'swiss' };
  return brief;
}

describe('brief schema', () => {
  it('is up to date with the types (run pnpm -F @omni/agent gen:schema)', () => {
    expect(readFileSync(BRIEF_SCHEMA_FILE, 'utf8')).toBe(schemaText(generateBriefSchema()));
  });

  it('accepts the template and a filled brief, and rejects a wrong aspect and an unknown field', () => {
    const schema = JSON.parse(readFileSync(BRIEF_SCHEMA_FILE, 'utf8'));
    // An empty list and empty text are valid JSON Schema; `brief check` is what calls them missing.
    expect(validateSchema(schema, briefTemplate())).toEqual({ ok: true });
    expect(validateSchema(schema, filled())).toEqual({ ok: true });
    const bad = { ...filled(), format: { aspect: '3:2', durationSeconds: 30 }, extra: 1 };
    const result = validateSchema(schema, bad);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.map((i) => i.path).sort()).toEqual(['$.extra', '$.format.aspect']);
  });

  it('names all nine layers from the research notes', () => {
    expect([...BRIEF_LAYERS]).toEqual([
      'role',
      'objective',
      'format',
      'story',
      'artDirection',
      'motionLanguage',
      'bannedCliches',
      'technical',
      'qaLoop',
    ]);
  });
});

describe('checkBrief', () => {
  it('passes a filled brief', () => {
    const report = checkBrief(filled());
    expect(report.findings).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.layers.every((l) => l.status === 'ok')).toBe(true);
  });

  it('lists the layers the template leaves for the author, each with a fix', () => {
    const report = checkBrief(briefTemplate());
    expect(report.ok).toBe(false);
    expect(report.layers.filter((l) => l.status !== 'ok').map((l) => l.layer)).toEqual([
      'objective',
      'story',
      'artDirection',
    ]);
    expect(report.findings.map((f) => `${f.status} ${f.path}`)).toEqual([
      'missing objective',
      'missing story.audience',
      'missing story.structure',
      'missing story.beats',
      'missing artDirection.mood',
    ]);
    for (const f of report.findings) expect(f.fix.length).toBeGreaterThan(20);
  });

  it('reports a whole absent layer once, as missing', () => {
    const brief: Record<string, unknown> = { ...filled() };
    delete brief.qaLoop;
    delete brief.bannedCliches;
    const report = checkBrief(brief);
    expect(report.findings.map((f) => `${f.status} ${f.path}`)).toEqual(['missing bannedCliches', 'missing qaLoop']);
    expect(report.layers.find((l) => l.layer === 'qaLoop')?.status).toBe('missing');
  });

  it('flags thin layers: too short, too few items, a placeholder', () => {
    const brief = filled();
    brief.objective = 'Sell it.';
    brief.story.beats = ['Open', 'Close'];
    brief.motionLanguage.rhythm = 'TODO write the rhythm rules here soon please';
    brief.bannedCliches = ['glow', 'flares'];
    const report = checkBrief(brief);
    expect(report.findings.map((f) => `${f.status} ${f.path}`)).toEqual([
      'thin objective',
      'thin story.beats',
      'thin motionLanguage.rhythm',
      'thin bannedCliches',
    ]);
    expect(report.findings[0]?.message).toContain('2 words; it needs at least 8');
  });

  it('flags invalid values: unknown theme (with the closest), unknown field, wrong aspect, preset of another shape', () => {
    const brief = filled() as Brief & Record<string, unknown>;
    brief.artDirection.theme = 'swis';
    brief.bannedCliche = ['x'];
    brief.format = { aspect: '3:2' as never, durationSeconds: 1 };
    const report = checkBrief(brief);
    const byPath = Object.fromEntries(report.findings.map((f) => [f.path, f]));
    expect(byPath['artDirection.theme']?.message).toContain('Did you mean "swiss"?');
    expect(byPath.bannedCliche?.message).toContain('Did you mean "bannedCliches"?');
    expect(byPath['format.aspect']?.status).toBe('invalid');
    expect(byPath['format.durationSeconds']?.status).toBe('invalid');
    const preset = { ...filled(), format: { aspect: '9:16', durationSeconds: 20, preset: '16:9-1080p30' } };
    expect(checkBrief(preset).findings.map((f) => f.path)).toEqual(['format.preset']);
  });

  it('reports a brief that is not an object', () => {
    expect(checkBrief([]).findings.map((f) => f.status)).toEqual(['invalid']);
    expect(checkBrief(null).ok).toBe(false);
  });
});

describe('omni brief init and brief check', () => {
  it('init writes the template; --json names the layers left to write', async () => {
    const result = await json<{ file: string; layersToWrite: string[] }>(['brief', 'init', '--title', 'Demo'], dir);
    expect(result.file).toBe('brief.json');
    expect(result.layersToWrite).toEqual(['objective', 'story', 'artDirection']);
    const written = JSON.parse(readFileSync(join(dir, 'brief.json'), 'utf8')) as Brief;
    expect(written.title).toBe('Demo');
    expect(written.bannedCliches).toContain('random particle bursts');
  });

  it('init refuses to overwrite without --force', async () => {
    const failed = await json<{ error: { code: string } }>(['brief', 'init'], dir, 1);
    expect(failed.error.code).toBe('OMNI_AGENT_EXISTS');
    const forced = await text(['brief', 'init', '--force'], dir);
    expect(forced.code).toBe(0);
    expect(forced.out).toContain('Write these layers');
  });

  it('check exits 1 on the template, listing each problem with its fix', async () => {
    const result = await json<{ ok: boolean; findings: { path: string; fix: string }[] }>(
      ['brief', 'check', 'brief.json'],
      dir,
      1,
    );
    expect(result.ok).toBe(false);
    expect(result.findings.map((f) => f.path)).toContain('story.beats');
    const plain = await text(['brief', 'check', 'brief.json'], dir);
    expect(plain.code).toBe(1);
    expect(plain.out).toContain('3 of 9 layers need work');
    expect(plain.out).toContain('missing objective: objective is empty.');
    expect(plain.out).toContain('  fix: ');
  });

  it('check exits 0 on a filled brief', async () => {
    writeFileSync(join(dir, 'done.json'), JSON.stringify(filled()));
    const result = await json<{ ok: boolean; layers: unknown[] }>(['brief', 'check', 'done.json'], dir);
    expect(result.ok).toBe(true);
    expect(result.layers).toHaveLength(9);
    expect((await text(['brief', 'check', 'done.json'], dir)).out).toBe('ok: done.json has all 9 layers, none thin\n');
  });

  it('check reports a missing file and a file that is not JSON as OMNI_AGENT_BAD_BRIEF', async () => {
    const missing = await json<{ error: { code: string } }>(['brief', 'check', 'nope.json'], dir, 1);
    expect(missing.error.code).toBe('OMNI_AGENT_BAD_BRIEF');
    writeFileSync(join(dir, 'bad.json'), '{ not json');
    const bad = await json<{ error: { code: string; message: string } }>(['brief', 'check', 'bad.json'], dir, 1);
    expect(bad.error.code).toBe('OMNI_AGENT_BAD_BRIEF');
    expect(bad.error.message).toContain('is not JSON');
    expect(existsSync(join(dir, 'bad.json'))).toBe(true);
  });
});
