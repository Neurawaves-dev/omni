/**
 * The runner: finds the command for an argv, parses its flags, prints help,
 * and turns errors into exit codes. 0 done, 1 the work failed, 2 usage error.
 * With `--json` every result and every error is JSON on stdout.
 */
import { closest, isOmniError } from '@omni/core';
import { AGENT_ERRORS } from '../errors.ts';
import { parseCommand } from './flags.ts';
import { commandHelp, commandsJson, groupHelp, listHelp } from './help.ts';
import { type Call, type Command, defineCommand, type Io, UsageError } from './types.ts';

export type Cli = {
  /** The text of `omni help`. */
  usage: string;
  /** Every command, `help` included. */
  commands: readonly Command[];
  /** Run an argv (without `node` and the script). Returns the exit code. */
  main(argv: readonly string[], io: Io): Promise<number>;
};

function jsonLine(data: unknown): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

function errorJson(code: string, message: string, hint: string): unknown {
  return { ok: false, error: { code, message, hint, docAnchor: `docs/agents/errors.md#${code.toLowerCase()}` } };
}

/** Build a CLI from a command table. */
export function createCli(table: readonly Command[], intro: string): Cli {
  const help: Command = defineCommand({
    name: 'help',
    summary: 'List every command, or show the options of one.',
    usage: 'omni help [command...]',
    args: [
      {
        name: 'command',
        description: 'A command, for example `render` or `scene check`.',
        optional: true,
        variadic: true,
      },
    ],
    flags: {},
    run: ({ args, json, io }) => {
      if (args.length === 0) {
        io.stdout(json ? jsonLine(commandsJson(commands)) : usage);
        return 0;
      }
      const found = find(args);
      if (found === undefined) throw new UsageError(unknownMessage(args[0] as string));
      io.stdout(json ? jsonLine(commandsJson([found.command])) : commandHelp(found.command));
      return 0;
    },
  });
  const commands: readonly Command[] = [...table, help];
  const usage = listHelp(commands, intro);

  /** The longest command name that starts `words` (two words, then one). */
  function find(words: readonly string[]): { command: Command; rest: string[] } | undefined {
    for (const n of [2, 1]) {
      const head = words.slice(0, n);
      if (head.length < n || head.some((w) => w.startsWith('-'))) continue;
      const command = commands.find((c) => c.name === head.join(' '));
      if (command !== undefined) return { command, rest: words.slice(n) as string[] };
    }
    return undefined;
  }

  function unknownMessage(word: string): string {
    const near = closest(
      word,
      commands.map((c) => c.name.split(' ')[0] as string),
    );
    return `Unknown command "${word}".${near === undefined ? '' : ` Did you mean "${near}"?`}`;
  }

  function report(error: unknown, io: Io, json: boolean): number {
    if (error instanceof UsageError) {
      const command = error.command === undefined ? undefined : commands.find((c) => c.name === error.command);
      const where =
        command === undefined
          ? usage
          : `Usage: ${command.usage}\nRun \`omni ${command.name} --help\` for every option.\n`;
      if (json) io.stdout(jsonLine(errorJson('OMNI_AGENT_USAGE', error.message, AGENT_ERRORS.OMNI_AGENT_USAGE.hint)));
      else io.stderr(`${error.message}\n\n${where}`);
      return 2;
    }
    if (isOmniError(error)) {
      if (json) io.stdout(jsonLine({ ok: false, error: error.toJSON() }));
      else io.stderr(`error ${error.code}: ${error.message}\nhint: ${error.hint}\nsee ${error.docAnchor}\n`);
      return 1;
    }
    if (json) {
      const message = (error as Error)?.message ?? String(error);
      io.stdout(jsonLine(errorJson('OMNI_AGENT_INTERNAL', message, AGENT_ERRORS.OMNI_AGENT_INTERNAL.hint)));
    } else io.stderr(`${(error as Error)?.stack ?? String(error)}\n`);
    return 1;
  }

  async function main(argv: readonly string[], io: Io): Promise<number> {
    const json = argv.includes('--json');
    try {
      const [first, second] = argv;
      if (first === undefined) {
        io.stderr(usage);
        return 2;
      }
      if (first === '--help' || first === '-h') {
        io.stdout(json ? jsonLine(commandsJson(commands)) : usage);
        return 0;
      }
      const found = find(argv);
      if (found === undefined) {
        const group = commands.some((c) => c.name.startsWith(`${first} `));
        if (!group) throw new UsageError(unknownMessage(first));
        if (second === undefined || second === '--help' || second === '-h') {
          const text = groupHelp(first, commands);
          if (second === undefined) io.stderr(text);
          else io.stdout(text);
          return second === undefined ? 2 : 0;
        }
        throw new UsageError(`Unknown subcommand "${second}" for "omni ${first}".\n\n${groupHelp(first, commands)}`);
      }
      const { command, rest } = found;
      if (rest.includes('--help') || rest.includes('-h')) {
        io.stdout(json ? jsonLine(commandsJson([command])) : commandHelp(command));
        return 0;
      }
      const parsed = parseCommand(command, rest);
      const call: Call<Record<string, never>> = {
        args: parsed.args,
        flags: parsed.flags as never,
        json: parsed.json,
        io,
        print: (data, text) => io.stdout(parsed.json ? jsonLine(data) : text),
      };
      return await command.run(call);
    } catch (error) {
      return report(error, io, json);
    }
  }

  return { usage, commands, main };
}
