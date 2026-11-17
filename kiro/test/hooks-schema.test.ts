/**
 * Every file in .kiro/hooks against Kiro's hooks docs (hooks, hooks/types,
 * hooks/actions): version "v1", a hooks array, a name, a PascalCase trigger
 * the docs name, a regex matcher, action.type command or agent with the
 * field that type needs, timeout, enabled, and a confirm block only on a
 * Stop command hook. Also checks that the four hooks the task names exist.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const HOOKS = join(REPO, '.kiro', 'hooks');

/** The triggers hooks/types and the migration page spell out in PascalCase (AgentSpawn is an alias of SessionStart). */
const TRIGGERS = [
  'UserPromptSubmit',
  'Stop',
  'SessionStart',
  'AgentSpawn',
  'SessionEnd',
  'PreCompact',
  'PostCompact',
  'PreToolUse',
  'PostToolUse',
  'PostFileSave',
  'Manual',
];

type Hook = {
  name?: unknown;
  description?: unknown;
  trigger?: unknown;
  matcher?: unknown;
  action?: { type?: unknown; command?: unknown; prompt?: unknown };
  timeout?: unknown;
  enabled?: unknown;
  confirm?: {
    question?: unknown;
    confirmCommand?: unknown;
    options?: { id?: unknown; label?: unknown; run?: unknown }[];
  };
};
type HookFile = { file: string; version?: unknown; hooks?: Hook[] };

const files = readdirSync(HOOKS).filter((f) => f.endsWith('.json'));
const loaded: HookFile[] = files.map((file) => ({ file, ...JSON.parse(readFileSync(join(HOOKS, file), 'utf8')) }));
const all = loaded.flatMap((f) => (f.hooks ?? []).map((hook) => ({ file: f.file, hook })));

describe('hook files', () => {
  it('use kebab-case .json names', () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const f of files) expect(f).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.json$/);
  });
  for (const f of loaded) {
    it(`${f.file} has version v1 and a non-empty hooks array`, () => {
      expect(f.version).toBe('v1');
      expect(Array.isArray(f.hooks) && f.hooks.length > 0).toBe(true);
    });
  }
});

describe('hook definitions', () => {
  it('have unique names', () => {
    const names = all.map((h) => h.hook.name);
    expect(new Set(names).size).toBe(names.length);
  });
  for (const { file, hook } of all) {
    describe(`${file}: ${String(hook.name)}`, () => {
      it('has a name and a documented PascalCase trigger', () => {
        expect(typeof hook.name === 'string' && hook.name !== '').toBe(true);
        expect(TRIGGERS).toContain(hook.trigger);
      });
      it('has an action with what its type needs', () => {
        const action = hook.action;
        expect(['command', 'agent']).toContain(action?.type);
        if (action?.type === 'command') expect(typeof action.command === 'string' && action.command !== '').toBe(true);
        if (action?.type === 'agent') expect(typeof action.prompt === 'string' && action.prompt !== '').toBe(true);
      });
      it('has a matcher that is a regex, and valid optional fields', () => {
        if (hook.matcher !== undefined) {
          expect(typeof hook.matcher).toBe('string');
          expect(() => new RegExp(hook.matcher as string)).not.toThrow();
        }
        if (hook.timeout !== undefined) {
          expect(typeof hook.timeout === 'number' && hook.timeout >= 0).toBe(true);
          expect(hook.action?.type).toBe('command'); // ignored for agent actions
        }
        if (hook.enabled !== undefined) expect(typeof hook.enabled).toBe('boolean');
        if (hook.description !== undefined) expect(typeof hook.description).toBe('string');
      });
      it('runs a script that exists', () => {
        if (hook.action?.type !== 'command') return;
        const script = /scripts\/hooks\/[\w-]+\.ts/.exec(String(hook.action.command))?.[0];
        expect(script).toBeDefined();
        expect(existsSync(join(REPO, script ?? 'missing'))).toBe(true);
      });
      it('has a confirm block only on a Stop command hook, with the documented shape', () => {
        const confirm = hook.confirm;
        if (confirm === undefined) return;
        expect(hook.trigger).toBe('Stop');
        expect(hook.action?.type).toBe('command');
        expect(typeof confirm.question).toBe('string');
        expect((confirm.options ?? []).length).toBeGreaterThanOrEqual(2);
        for (const option of confirm.options ?? []) {
          expect(typeof option.id).toBe('string');
          expect(typeof option.label).toBe('string');
          expect(typeof option.run).toBe('boolean');
        }
        expect((confirm.options ?? []).some((o) => o.run)).toBe(true);
        if (confirm.confirmCommand !== undefined) expect(typeof confirm.confirmCommand).toBe('string');
      });
    });
  }
});

describe('the four hooks of the task', () => {
  const find = (trigger: string, type: string, pattern: RegExp) =>
    all.find(
      ({ hook }) =>
        hook.trigger === trigger &&
        hook.action?.type === type &&
        pattern.test(JSON.stringify(hook.action) + String(hook.matcher)),
    );
  it('check a saved scene', () => expect(find('PostFileSave', 'command', /check-scene/)).toBeDefined());
  it('guard against the vendor name and keys', () =>
    expect(find('PostFileSave', 'command', /guard-file/)).toBeDefined());
  it('remind the agent about golden and parity after core or render edits', () => {
    const reminder = find('PostFileSave', 'agent', /packages\/\(core\|render\)/);
    expect(reminder).toBeDefined();
    const matcher = new RegExp(String(reminder?.hook.matcher));
    expect(matcher.test('packages/core/src/evaluate.ts')).toBe(true);
    expect(matcher.test('/home/u/omni/packages/render/src/draw/rect.ts')).toBe(true);
    expect(matcher.test('packages/text/src/index.ts')).toBe(false);
    expect(String(reminder?.hook.action?.prompt)).toMatch(/golden/);
    expect(String(reminder?.hook.action?.prompt)).toMatch(/parity/);
  });
  it('run the tests of touched packages on Stop, after a confirmation', () => {
    const stop = find('Stop', 'command', /test-touched/);
    expect(stop?.hook.confirm).toBeDefined();
  });
});
