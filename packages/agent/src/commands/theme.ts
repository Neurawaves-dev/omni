/** `omni theme list`, `theme show` and `theme check`: the registered themes and their contrast. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { closest, type OmniError } from '@omni/core';
import {
  type ContrastReport,
  checkContrast,
  findTheme,
  listThemes,
  type Theme,
  themeIds,
  validateTheme,
} from '@omni/themes';
import { agentError } from '../errors.ts';
import { defineCommand } from '../framework/types.ts';

const round = (n: number, digits = 2): number => Math.round(n * 10 ** digits) / 10 ** digits;

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 90 ? `${flat.slice(0, 89)}…` : flat;
}

export const themeListCommand = defineCommand({
  name: 'theme list',
  summary: 'List the registered themes: id, mode and a one-line look.',
  usage: 'omni theme list [--json]',
  args: [],
  flags: {},
  run: ({ print }) => {
    const themes = listThemes();
    const width = Math.max(...themes.map((t) => t.id.length));
    print(
      themes.map((t) => ({ id: t.id, name: t.name, mode: t.mode, description: t.description })),
      `${themes.map((t) => `${t.id.padEnd(width)}  ${t.mode.padEnd(5)}  ${oneLine(t.description)}`).join('\n')}\n`,
    );
    return 0;
  },
});

function themeText(theme: Theme): string {
  const lines = [`${theme.id}: ${theme.name} (${theme.mode})`, oneLine(theme.description), '', 'colors (sRGB, OKLCH):'];
  for (const [role, c] of Object.entries(theme.colors)) {
    lines.push(`  ${role.padEnd(9)} ${c.srgb}  oklch(${c.oklch.map((n) => round(n, 3)).join(' ')})`);
  }
  const { type, shape, texture, motion } = theme;
  lines.push(
    '',
    `type: display ${type.families.display}, body ${type.families.body}, mono ${type.families.mono}`,
    `  sizes at 1080p: ${Object.entries(type.scale)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ')}`,
    `shape: corners ${shape.corner}, radius ${shape.radius.sm}/${shape.radius.md}/${shape.radius.lg}, strokes ${shape.stroke.thin}/${shape.stroke.regular}/${shape.stroke.bold}`,
    `texture: grain ${texture.grain}, paper ${texture.paper}, scanlines ${texture.scanlines}`,
    `motion: ${JSON.stringify(motion.easing)}; stagger ${motion.stagger} s; overshoot ${motion.overshoot}; camera ${motion.camera}`,
  );
  return `${lines.join('\n')}\n`;
}

function requireTheme(id: string): Theme {
  const found = findTheme(id);
  if (found !== undefined) return found;
  const near = closest(id, themeIds());
  throw agentError(
    'OMNI_AGENT_UNKNOWN_THEME',
    `No theme "${id}" is registered.${near === undefined ? '' : ` Did you mean "${near}"?`}`,
    {
      details: { ids: themeIds() },
    },
  );
}

export const themeShowCommand = defineCommand({
  name: 'theme show',
  summary: 'Show one theme: colors, type, shape, texture and motion.',
  usage: 'omni theme show <id> [--json]',
  args: [{ name: 'id', description: 'A theme id from `omni theme list`.' }],
  flags: {},
  examples: ['omni theme show clay'],
  run: ({ args, print }) => {
    const theme = requireTheme(args[0] as string);
    print(theme, themeText(theme));
    return 0;
  },
});

function contrastText(id: string, report: ContrastReport): string {
  if (report.pass) return `ok: ${id} passes WCAG AA on all ${report.results.length} pairs\n`;
  const lines = report.failures.map(
    (f) => `fail ${f.id}: ${f.ratio.toFixed(2)}, needs ${f.min} (${f.fgColor} on ${f.bgColor})`,
  );
  return `${[...lines, `${report.failures.length} of ${report.results.length} pairs fail WCAG AA`, 'hint: repairContrast(theme) from @omni/themes moves only lightness until every pair passes.'].join('\n')}\n`;
}

const MODULE_EXTENSIONS = ['.ts', '.mts', '.js', '.mjs'];

/** What a check target is: a theme JSON file, a theme module to import, or a registered id. */
function targetKind(target: string, file: string): { kind: 'json' | 'module' | 'id'; path: string } {
  if (existsSync(file) && statSync(file).isDirectory()) {
    const json = join(file, 'theme.json');
    if (existsSync(json)) return { kind: 'json', path: json };
    const index = MODULE_EXTENSIONS.map((ext) => join(file, `index${ext}`)).find(existsSync);
    if (index !== undefined) return { kind: 'module', path: index };
    throw agentError('OMNI_AGENT_UNKNOWN_THEME', `The folder ${target} has no theme.json or index module.`);
  }
  const ext = extname(target).toLowerCase();
  if (MODULE_EXTENSIONS.includes(ext)) return { kind: 'module', path: file };
  if (ext === '.json' || (findTheme(target) === undefined && existsSync(file))) return { kind: 'json', path: file };
  return { kind: 'id', path: file };
}

const looksLikeTheme = (v: unknown): v is Theme =>
  v !== null && typeof v === 'object' && typeof (v as Theme).id === 'string' && typeof (v as Theme).colors === 'object';

/** The themes a module registers or exports. Importing it runs it, like importing a scene. */
async function themesOfModule(target: string, path: string): Promise<Theme[]> {
  if (!existsSync(path)) throw agentError('OMNI_AGENT_UNKNOWN_THEME', `The theme module ${target} does not exist.`);
  const before = new Set(themeIds());
  let exported: Record<string, unknown>;
  try {
    exported = (await import(pathToFileURL(path).href)) as Record<string, unknown>;
  } catch (error) {
    throw agentError(
      'OMNI_AGENT_UNKNOWN_THEME',
      `Could not import the theme module ${target}: ${(error as Error).message}`,
    );
  }
  const found = new Map<string, Theme>();
  for (const id of themeIds()) {
    const theme = findTheme(id);
    if (!before.has(id) && theme !== undefined) found.set(id, theme);
  }
  for (const value of Object.values(exported)) if (looksLikeTheme(value)) found.set(value.id, value);
  if (found.size === 0)
    throw agentError('OMNI_AGENT_UNKNOWN_THEME', `The module ${target} registers no theme and exports none.`);
  return [...found.values()];
}

export const themeCheckCommand = defineCommand({
  name: 'theme check',
  summary: 'Check a theme against the schema and WCAG AA contrast, by id, from a JSON file, or from a theme module.',
  usage: 'omni theme check <id|theme.json|folder|module.ts> [--json]',
  details:
    'A JSON file is validated against the theme schema first (every problem is listed), then its contrast is measured. A folder holding theme.json (as written by `omni theme new`) is checked as that file; a folder with only an index module, or a module file, is imported and the themes it registers or exports are checked. Exit code 1 when anything fails.',
  args: [
    {
      name: 'id|theme.json|folder|module.ts',
      description: 'A registered theme id, a theme JSON file, a theme folder, or a theme module.',
    },
  ],
  flags: {},
  examples: ['omni theme check clay', 'omni theme check my-theme.json', 'omni theme check themes/sunrise'],
  run: async ({ args, io, print }) => {
    const target = args[0] as string;
    const file = resolve(io.cwd, target);
    const what = targetKind(target, file);
    let themes: Theme[];
    if (what.kind === 'module') themes = await themesOfModule(target, what.path);
    else if (what.kind === 'json') {
      if (!existsSync(what.path))
        throw agentError('OMNI_AGENT_UNKNOWN_THEME', `The theme file ${target} does not exist.`);
      let input: unknown;
      try {
        input = JSON.parse(readFileSync(what.path, 'utf8'));
      } catch (error) {
        throw agentError('OMNI_AGENT_UNKNOWN_THEME', `${target} is not JSON: ${(error as Error).message}`);
      }
      const result = validateTheme(input);
      if (!result.ok) {
        const issues = result.issues as OmniError[];
        print(
          { ok: false, id: target, issues: issues.map((e) => e.toJSON()) },
          `${issues.map((e) => `error ${e.code} at ${e.path ?? '(theme)'}\n  ${e.message}\n  hint: ${e.hint}`).join('\n')}\n${issues.length} problem${issues.length === 1 ? '' : 's'}\n`,
        );
        return 1;
      }
      themes = [result.theme];
    } else themes = [requireTheme(target)];
    const reports = themes.map((theme) => ({ theme, report: checkContrast(theme) }));
    const ok = reports.every((r) => r.report.pass);
    const one = (r: (typeof reports)[number]) => ({
      ok: r.report.pass,
      id: r.theme.id,
      results: r.report.results,
      failures: r.report.failures,
    });
    print(
      reports.length === 1 ? one(reports[0] as (typeof reports)[number]) : { ok, themes: reports.map(one) },
      reports.map((r) => contrastText(r.theme.id, r.report)).join(''),
    );
    return ok ? 0 : 1;
  },
});
