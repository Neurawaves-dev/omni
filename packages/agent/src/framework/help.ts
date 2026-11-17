/** Help text for the command framework: one command, a group of subcommands, and the command list. */
import { GLOBAL_FLAGS } from './flags.ts';
import type { Command, FlagSpec, FlagSpecs } from './types.ts';

const EXIT_CODES =
  'Exit codes: 0 done, 1 the work failed (a check found problems, an Omni error), 2 wrong command line.';

function flagLabel(name: string, spec: FlagSpec): string {
  const short = spec.short === undefined ? '    ' : `-${spec.short}, `;
  const value = spec.type === 'boolean' ? '' : ` <${spec.value ?? (spec.type === 'list' ? 'a,b,c' : spec.type)}>`;
  return `${short}--${name}${value}`;
}

function indentRest(text: string, pad: string): string {
  return text.split('\n').join(`\n${pad}`);
}

function table(rows: readonly (readonly [string, string])[]): string[] {
  const width = Math.min(30, Math.max(0, ...rows.map(([left]) => left.length)));
  return rows.map(([left, right]) => {
    const head = left.length > width ? `${left}\n${' '.repeat(width + 4)}` : left.padEnd(width);
    return `  ${head}  ${indentRest(right, ' '.repeat(width + 4))}`;
  });
}

function flagRows(flags: FlagSpecs): [string, string][] {
  return Object.entries(flags).map(([name, spec]) => {
    const extras = [
      spec.choices === undefined ? '' : ` One of: ${spec.choices.join(', ')}.`,
      spec.default === undefined || spec.type === 'boolean' ? '' : ` Default: ${String(spec.default)}.`,
    ].join('');
    return [flagLabel(name, spec), `${spec.description}${extras}`];
  });
}

/** `omni <command> --help`. */
export function commandHelp(command: Command): string {
  const lines = [`omni ${command.name}: ${command.summary}`, '', `Usage: ${command.usage}`];
  if (command.details !== undefined) lines.push('', command.details);
  if (command.args.length > 0) {
    lines.push('', 'Arguments:', ...table(command.args.map((a) => [`<${a.name}>`, a.description] as const)));
  }
  const own = flagRows(command.flags);
  const global = flagRows(GLOBAL_FLAGS);
  lines.push('', 'Options:', ...table([...own, ...global]));
  if (command.examples !== undefined && command.examples.length > 0) {
    lines.push('', 'Examples:', ...command.examples.map((e) => `  ${e}`));
  }
  lines.push('', EXIT_CODES);
  return `${lines.join('\n')}\n`;
}

/** `omni scene` or `omni theme`: the subcommands of a group. */
export function groupHelp(group: string, commands: readonly Command[]): string {
  const subs = commands.filter((c) => c.name.startsWith(`${group} `));
  const lines = [`omni ${group}: subcommands`, ''];
  for (const c of subs) lines.push(`  ${c.usage}`, `      ${c.summary}`);
  lines.push('', `Run \`omni ${group} <subcommand> --help\` for the options.`);
  return `${lines.join('\n')}\n`;
}

/** `omni help`: every command with its usage line and one-line summary. */
export function listHelp(commands: readonly Command[], intro: string): string {
  const lines = [intro, '', 'Usage: omni <command> [options]', '', 'Commands:'];
  for (const c of commands) lines.push(`  ${c.usage}`, `      ${c.summary}`);
  lines.push('', 'Every command takes --json (machine output, errors included) and --help (its options).', EXIT_CODES);
  return `${lines.join('\n')}\n`;
}

/** The command list as data, for `omni help --json`. */
export function commandsJson(commands: readonly Command[]): unknown {
  return {
    commands: commands.map((c) => ({
      name: c.name,
      summary: c.summary,
      usage: c.usage,
      args: c.args,
      flags: { ...c.flags, ...GLOBAL_FLAGS },
    })),
  };
}
