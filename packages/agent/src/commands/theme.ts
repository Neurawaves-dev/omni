/** `omni theme list`, `theme show` and `theme check`: the registered themes and their contrast. */
import { existsSync, readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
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

export const themeCheckCommand = defineCommand({
  name: 'theme check',
  summary: 'Check a theme against the schema and WCAG AA contrast, by id or from a JSON file.',
  usage: 'omni theme check <id|theme.json> [--json]',
  details:
    'A JSON file is validated against the theme schema first (every problem is listed), then its contrast is measured. Exit code 1 when anything fails.',
  args: [{ name: 'id|theme.json', description: 'A registered theme id, or the path of a theme JSON file.' }],
  flags: {},
  examples: ['omni theme check clay', 'omni theme check my-theme.json'],
  run: ({ args, io, print }) => {
    const target = args[0] as string;
    const file = resolve(io.cwd, target);
    let theme: Theme;
    if (extname(target).toLowerCase() === '.json' || (findTheme(target) === undefined && existsSync(file))) {
      if (!existsSync(file)) throw agentError('OMNI_AGENT_UNKNOWN_THEME', `The theme file ${target} does not exist.`);
      let input: unknown;
      try {
        input = JSON.parse(readFileSync(file, 'utf8'));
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
      theme = result.theme;
    } else theme = requireTheme(target);
    const report = checkContrast(theme);
    print(
      { ok: report.pass, id: theme.id, results: report.results, failures: report.failures },
      contrastText(theme.id, report),
    );
    return report.pass ? 0 : 1;
  },
});
