/** `omni brief init` and `omni brief check`: the first step of the pipeline, a layered brief. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type BriefReport, checkBrief } from '../brief/check.ts';
import { briefTemplateText } from '../brief/template.ts';
import { agentError } from '../errors.ts';
import { shown, writeFileDeep } from '../frames.ts';
import { defineCommand } from '../framework/types.ts';

/** Read a brief file as JSON. Throws OMNI_AGENT_BAD_BRIEF when it is missing or not JSON. */
export function readBriefFile(file: string, cwd: string): { path: string; value: unknown } {
  const path = resolve(cwd, file);
  if (!existsSync(path)) throw agentError('OMNI_AGENT_BAD_BRIEF', `The brief file ${file} does not exist.`);
  try {
    return { path, value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (error) {
    throw agentError('OMNI_AGENT_BAD_BRIEF', `${file} is not JSON: ${(error as Error).message}`);
  }
}

export const briefInitCommand = defineCommand({
  name: 'brief init',
  summary: 'Write a brief template with the nine layers; the ones you must write are empty.',
  usage: 'omni brief init [file] [--title <text>] [--force] [--json]',
  details:
    'Writes brief.json (or the file you name). Role, motion rhythm, banned clichés, technical constraints and the QA loop come with defaults from the research notes; objective, story and art direction are empty. Run `omni brief check` to list what is left.',
  args: [{ name: 'file', description: 'Where to write it (default brief.json).', optional: true }],
  flags: {
    title: { type: 'string', value: 'text', description: 'The piece title (default "Untitled piece").' },
    force: { type: 'boolean', description: 'Overwrite an existing file.' },
  },
  examples: ['omni brief init', 'omni brief init briefs/launch.json --title "Launch video"'],
  run: async ({ args, flags, io, print }) => {
    const file = args[0] ?? 'brief.json';
    const path = resolve(io.cwd, file);
    if (existsSync(path) && !flags.force) {
      throw agentError('OMNI_AGENT_EXISTS', `${file} already exists.`);
    }
    await writeFileDeep(path, briefTemplateText(flags.title));
    const report = checkBrief(JSON.parse(briefTemplateText(flags.title)));
    const open = report.layers.filter((l) => l.status !== 'ok').map((l) => l.layer);
    print(
      { path, file: shown(io.cwd, path), layersToWrite: open },
      `Wrote ${shown(io.cwd, path)}\nWrite these layers, then run \`omni brief check ${file}\`: ${open.join(', ')}.\n`,
    );
    return 0;
  },
});

function reportText(file: string, report: BriefReport): string {
  const open = report.layers.filter((l) => l.status !== 'ok');
  if (report.ok) return `ok: ${file} has all ${report.layers.length} layers, none thin\n`;
  const lines = [`${file}: ${open.length} of ${report.layers.length} layers need work`];
  for (const f of report.findings) {
    lines.push(`${f.status} ${f.path}: ${f.message}`, `  fix: ${f.fix}`);
  }
  lines.push(`${report.findings.length} problem${report.findings.length === 1 ? '' : 's'}`);
  return `${lines.join('\n')}\n`;
}

export const briefCheckCommand = defineCommand({
  name: 'brief check',
  summary: 'List every missing, thin or invalid layer of a brief, each with a fix.',
  usage: 'omni brief check <brief.json> [--json]',
  details:
    'Checks the nine layers: role, objective, format, story, art direction, motion language, banned clichés, technical constraints and the QA loop. Missing is absent or empty; thin is present but too short or still a placeholder; invalid is the wrong type, an unknown field or an unknown theme. Exit code 1 when anything is listed.',
  args: [{ name: 'brief.json', description: 'A brief written by `omni brief init`.' }],
  flags: {},
  examples: ['omni brief check brief.json'],
  run: ({ args, io, print }) => {
    const { value } = readBriefFile(args[0] as string, io.cwd);
    const report = checkBrief(value);
    print(report, reportText(args[0] as string, report));
    return report.ok ? 0 : 1;
  },
});
