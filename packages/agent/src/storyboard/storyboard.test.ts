import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeLlm } from '@omni/llm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { generateStoryboardSchema, schemaText } from '../../scripts/schema.ts';
import { filledBrief, json, tempDir, text } from '../../test/helpers.ts';
import { generateStoryboard, replySchema, storyboardPrompt } from './generate.ts';
import { STORYBOARD_SCHEMA_FILE, storyboardProblems } from './read.ts';

const FIXTURES = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
const dir = tempDir('storyboard');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const scene = (id: string, duration: number, extra: Record<string, unknown> = {}) => ({
  id,
  intent: `The viewer understands the ${id} step`,
  duration,
  narration: `Words for ${id}.`,
  anchors: [{ kind: 'word', ref: id, effect: 'the title wipes in' }],
  assets: [],
  ...extra,
});

const THEMES = [
  { id: 'swiss', reason: 'A strict grid suits a planner that brings order.' },
  { id: 'paper', reason: 'Paper warmth fits a desk metaphor.' },
  { id: 'clay', reason: 'Soft shapes keep the tone friendly.' },
];

const SCENES = [scene('hook', 6), scene('problem', 6), scene('solution', 8), scene('proof', 6), scene('call', 4)];

const reply = (extra: Record<string, unknown> = {}, scenes: unknown[] = SCENES) =>
  JSON.stringify({ scenes, themeProposals: THEMES, ...extra });

describe('storyboard prompt and schema', () => {
  it('asks for three themes only when the brief names none, with the built-in ids as an enum', () => {
    const open = storyboardPrompt(filledBrief(null));
    expect(open.needProposals).toBe(true);
    expect(open.user).toContain('Propose exactly three different built-in themes');
    expect(open.user).toContain('- swiss (light)');
    const fixed = storyboardPrompt(filledBrief('swiss'));
    expect(fixed.needProposals).toBe(false);
    expect(fixed.user).toContain('The theme is fixed: swiss.');
    const withProposals = replySchema(true) as { required: string[]; properties: Record<string, unknown> };
    expect(withProposals.required).toEqual(['scenes', 'themeProposals']);
    expect(Object.keys((replySchema(false) as { properties: object }).properties)).toEqual(['scenes']);
  });

  it('keeps the generated storyboard schema up to date (run pnpm -F @omni/agent gen:schema)', () => {
    expect(readFileSync(STORYBOARD_SCHEMA_FILE, 'utf8')).toBe(schemaText(generateStoryboardSchema()));
  });
});

describe('generateStoryboard', () => {
  it('builds a valid storyboard from the brief and the scripted model, with three theme proposals', async () => {
    const provider = fakeLlm({ script: [reply()] });
    const { storyboard, asked } = await generateStoryboard(filledBrief(null), {
      provider,
      model: 'fake-1',
      briefFile: 'brief.json',
    });
    expect(provider.calls()).toBe(1);
    expect(asked.attempts).toBe(1);
    expect(storyboard).toMatchObject({
      version: 1,
      title: 'Launch',
      brief: 'brief.json',
      format: { aspect: '16:9', durationSeconds: 30, fps: 30 },
    });
    expect(storyboard.theme).toBeUndefined();
    expect(storyboard.themeProposals?.map((t) => t.id)).toEqual(['swiss', 'paper', 'clay']);
    expect(storyboard.scenes.map((s) => s.id)).toEqual(['hook', 'problem', 'solution', 'proof', 'call']);
    expect(storyboard.scenes[0]).toMatchObject({ duration: 6, anchors: [{ kind: 'word', ref: 'hook' }], assets: [] });
    expect(storyboardProblems(storyboard)).toEqual([]);
    // The brief is what the model read, and the request carried the schema.
    const request = provider.requests[0];
    expect(request?.system).toContain('banned clichés');
    expect(JSON.stringify(request?.messages)).toContain('The planner sorts it in one move');
    expect(request?.schema?.name).toBe('omni_storyboard');
  });

  it('copies the theme from the brief and proposes none', async () => {
    const provider = fakeLlm({ script: [JSON.stringify({ scenes: SCENES })] });
    const { storyboard } = await generateStoryboard(filledBrief('swiss'), {
      provider,
      model: 'fake-1',
      briefFile: 'b.json',
    });
    expect(storyboard.theme).toBe('swiss');
    expect(storyboard.themeProposals).toBeUndefined();
  });

  it('drops empty narration and notes a duration that is off by more than 10 percent', async () => {
    const scenes = [scene('a', 20, { narration: '' }), scene('b', 14)];
    const provider = fakeLlm({ script: [reply({}, scenes)] });
    const { storyboard } = await generateStoryboard(filledBrief(null), {
      provider,
      model: 'fake-1',
      briefFile: 'b.json',
    });
    expect(storyboard.scenes[0]).not.toHaveProperty('narration');
    expect(storyboard.notes).toEqual(['The scene durations add up to 34 s; the brief asks for 30 s.']);
  });

  it('sends one repair request for duplicate scene ids, duplicate themes and a duration far off, and accepts the fix', async () => {
    const bad = reply({ themeProposals: [THEMES[0], THEMES[0], THEMES[2]] }, [scene('a', 5), scene('a', 5)]);
    const provider = fakeLlm({ script: [bad, reply()] });
    const { storyboard, asked } = await generateStoryboard(filledBrief(null), {
      provider,
      model: 'fake-1',
      briefFile: 'b.json',
    });
    expect(asked.attempts).toBe(2);
    expect(storyboard.notes).toContain('The model needed one repair request to match the schema and the checks.');
    const repair = JSON.stringify(provider.requests[1]?.messages);
    expect(repair).toContain('$.scenes[1].id');
    expect(repair).toContain('is used twice');
    expect(repair).toContain('is proposed twice');
    expect(repair).toContain('add up to 10 s, but the brief asks for 30 s');
  });

  it('repairs a reply that is not JSON, and fails with the problems after a second bad reply', async () => {
    const ok = fakeLlm({ script: ['Sure! Here is your storyboard.', reply()] });
    expect(
      (await generateStoryboard(filledBrief(null), { provider: ok, model: 'm', briefFile: 'b' })).asked.attempts,
    ).toBe(2);
    const stuck = fakeLlm({ script: ['no', JSON.stringify({ scenes: [{ id: 'Bad Id' }], themeProposals: THEMES })] });
    await expect(
      generateStoryboard(filledBrief(null), { provider: stuck, model: 'm', briefFile: 'b' }),
    ).rejects.toMatchObject({
      code: 'OMNI_AGENT_BAD_STORYBOARD',
      details: { attempts: 2 },
    });
    expect(stuck.calls()).toBe(2);
  });
});

describe('omni storyboard', () => {
  const briefPath = join(dir, 'brief.json');
  const scriptPath = join(dir, 'replies.json');
  writeFileSync(briefPath, JSON.stringify(filledBrief(null)));
  writeFileSync(scriptPath, JSON.stringify([reply(), reply()]));

  it('writes storyboard.json through the scripted model, with --json giving the usage and cost', async () => {
    const result = await json<{
      output: string;
      attempts: number;
      cost: { usd: number; known: boolean };
      storyboard: { scenes: unknown[]; themeProposals: { id: string }[] };
    }>(['storyboard', 'brief.json', '--provider', 'fake', '--script', 'replies.json'], dir);
    expect(result.output).toBe('storyboard.json');
    expect(result.attempts).toBe(1);
    expect(result.cost).toMatchObject({ usd: 0, known: true });
    expect(result.storyboard.scenes).toHaveLength(5);
    const written = JSON.parse(readFileSync(join(dir, 'storyboard.json'), 'utf8')) as {
      themeProposals: { id: string }[];
    };
    expect(written.themeProposals.map((t) => t.id)).toEqual(['swiss', 'paper', 'clay']);
  });

  it('prints the scenes, the three themes and the usage as text, and refuses to overwrite', async () => {
    const refused = await json<{ error: { code: string } }>(
      ['storyboard', 'brief.json', '--provider', 'fake', '--script', 'replies.json'],
      dir,
      1,
    );
    expect(refused.error.code).toBe('OMNI_AGENT_EXISTS');
    const run = await text(
      ['storyboard', 'brief.json', '-o', 'second.json', '--provider', 'fake', '--script', 'replies.json'],
      dir,
    );
    expect(run.code).toBe(0);
    expect(run.out).toContain('Wrote second.json: 5 scenes, 30 s');
    expect(run.out).toMatch(/hook\s+6 s\s+The viewer understands the hook step/);
    expect(run.out).toContain('Pick one');
    expect(run.out).toContain('  swiss: A strict grid suits a planner that brings order.');
    expect(run.out).toContain('usage: ');
  });

  it('refuses a brief with a missing layer before calling the model', async () => {
    writeFileSync(join(dir, 'empty.json'), JSON.stringify({ ...filledBrief(null), objective: '' }));
    const failed = await json<{ error: { code: string; message: string } }>(
      ['storyboard', 'empty.json', '--provider', 'fake', '--script', 'replies.json', '-o', 'never.json'],
      dir,
      1,
    );
    expect(failed.error.code).toBe('OMNI_AGENT_BAD_BRIEF');
    expect(failed.error.message).toContain('omni brief check empty.json');
    expect(existsSync(join(dir, 'never.json'))).toBe(false);
  });

  it('says what is missing when no provider is chosen or a credential is absent', async () => {
    vi.stubEnv('OMNI_MODEL_PROVIDER', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    const none = await json<{ error: { code: string; message: string } }>(
      ['storyboard', 'brief.json', '-o', 'x.json'],
      dir,
      1,
    );
    expect(none.error.code).toBe('OMNI_AGENT_NO_MODEL');
    expect(none.error.message).toContain('--provider');
    const noKey = await json<{ error: { code: string; message: string } }>(
      ['storyboard', 'brief.json', '-o', 'x.json', '--provider', 'anthropic'],
      dir,
      1,
    );
    expect(noKey.error.message).toContain('ANTHROPIC_API_KEY');
    const noScript = await json<{ error: { message: string } }>(
      ['storyboard', 'brief.json', '-o', 'x.json', '--provider', 'fake'],
      dir,
      1,
    );
    expect(noScript.error.message).toContain('--script');
    vi.unstubAllEnvs();
  });
});

describe('omni stills --storyboard', () => {
  const storyboard = {
    version: 1,
    title: 'Demo',
    brief: 'brief.json',
    format: { aspect: '16:9', durationSeconds: 5 },
    scenes: [
      scene('opening', 1, { scene: join(FIXTURES, 'card.ts'), keyAt: 0.5 }),
      scene('middle', 2),
      scene('closing', 2, { scene: join(FIXTURES, 'card.ts') }),
    ],
  };

  it('draws one key frame per scene that names a module, and lists the rest as skipped', async () => {
    writeFileSync(join(dir, 'sb.json'), JSON.stringify(storyboard));
    const result = await json<{
      stills: { id: string; t: number; frame: number; path: string; hash: string }[];
      skipped: { id: string }[];
      failed: unknown[];
    }>(['stills', '--storyboard', 'sb.json', '-o', 'frames', '--width', '160'], dir);
    expect(result.stills.map((s) => [s.id, s.t, s.frame])).toEqual([
      ['opening', 0.5, 15],
      // keyAt defaults to half the scene's duration (1 s), clamped to the module's 1 s.
      ['closing', 1, 29],
    ]);
    expect(result.skipped.map((s) => s.id)).toEqual(['middle']);
    expect(existsSync(join(dir, 'frames', 'opening-00015.png'))).toBe(true);
    expect(existsSync(join(dir, 'frames', 'closing-00029.png'))).toBe(true);
    const plain = await text(['stills', '--storyboard', 'sb.json', '-o', 'frames', '--width', '160'], dir);
    expect(plain.code).toBe(0);
    expect(plain.out).toContain('skipped middle: names no scene module');
  });

  it('lists a module that fails and exits 1, while still drawing the others', async () => {
    const broken = { ...storyboard, scenes: [storyboard.scenes[0], scene('gone', 1, { scene: 'nope/missing.ts' })] };
    writeFileSync(join(dir, 'broken.json'), JSON.stringify(broken));
    const result = await json<{ stills: { id: string }[]; failed: { id: string; error: { code: string } }[] }>(
      ['stills', '--storyboard', 'broken.json', '-o', 'frames2', '--width', '160'],
      dir,
      1,
    );
    expect(result.stills.map((s) => s.id)).toEqual(['opening']);
    expect(result.failed).toMatchObject([{ id: 'gone', error: { code: 'OMNI_AGENT_BAD_SOURCE' } }]);
  });

  it('rejects an invalid storyboard with every problem, and mixing the two forms', async () => {
    writeFileSync(join(dir, 'invalid.json'), JSON.stringify({ version: 1, title: 'x', scenes: [{ id: 'a' }] }));
    const bad = await json<{ error: { code: string; message: string } }>(
      ['stills', '--storyboard', 'invalid.json'],
      dir,
      1,
    );
    expect(bad.error.code).toBe('OMNI_AGENT_BAD_STORYBOARD');
    expect(bad.error.message).toContain('$.scenes[0]');
    expect((await text(['stills', join(FIXTURES, 'card.ts'), '--storyboard', 'sb.json'], dir)).code).toBe(2);
    expect((await text(['stills'], dir)).code).toBe(2);
  });
});
