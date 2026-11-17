/**
 * The command framework's types. A command is data: a name, a usage line,
 * typed flags and a `run` function. The framework parses the flags, adds
 * `--json` and `--help` to every command, prints help, and turns errors
 * into exit codes.
 */

/** Where a command reads and writes. Tests pass in-memory functions. */
export type Io = {
  stdout(text: string): void;
  stderr(text: string): void;
  cwd: string;
  isTTY: boolean;
};

/** string and list take text, int and number are checked, boolean flags take no value. */
export type FlagType = 'string' | 'number' | 'int' | 'boolean' | 'list';

export type FlagSpec = {
  type: FlagType;
  short?: string;
  description: string;
  /** The value's name in help, for example `file` in `-o, --output <file>`. */
  value?: string;
  /** Allowed values of a string flag. */
  choices?: readonly string[];
  min?: number;
  max?: number;
  /** Used when the flag is absent. */
  default?: string | number | boolean | readonly string[];
  /** Missing it is a usage error. */
  required?: boolean;
};

export type FlagSpecs = Readonly<Record<string, FlagSpec>>;

type ValueOf<F extends FlagSpec> = F['type'] extends 'boolean'
  ? boolean
  : F['type'] extends 'list'
    ? string[]
    : F['type'] extends 'number' | 'int'
      ? number
      : string;

type Always = { type: 'boolean' } | { required: true } | { default: string | number | boolean | readonly string[] };

/** The parsed values: always present for booleans, required flags and flags with defaults; the rest are optional. */
export type FlagValues<S extends FlagSpecs> = {
  [K in keyof S as S[K] extends Always ? K : never]: ValueOf<S[K]>;
} & {
  [K in keyof S as S[K] extends Always ? never : K]?: ValueOf<S[K]>;
};

export type ArgSpec = {
  name: string;
  description: string;
  optional?: boolean;
  /** Takes every remaining positional; must be last. */
  variadic?: boolean;
};

/** What `run` receives. */
export type Call<S extends FlagSpecs> = {
  args: string[];
  flags: FlagValues<S>;
  /** `--json` was given: print machine output. */
  json: boolean;
  io: Io;
  /** Print `data` as JSON with `--json`, else `text`. */
  print(data: unknown, text: string): void;
};

export type CommandDef<S extends FlagSpecs> = {
  /** One or two words: `render`, `scene check`. */
  name: string;
  /** One line, for the command list. */
  summary: string;
  /** The usage line shown by help, starting with `omni`. */
  usage: string;
  /** Longer text for `--help`. */
  details?: string;
  args: readonly ArgSpec[];
  flags: S;
  examples?: readonly string[];
  /** The message for a wrong number of positionals (default: names the missing or extra one). */
  arityMessage?: string;
  /** Returns the exit code: 0 on success, 1 on failure; a thrown OmniError also exits 1. */
  run(call: Call<S>): number | Promise<number>;
};

/** A command with its flag types erased, for the registry. */
export type Command = Omit<CommandDef<FlagSpecs>, 'run'> & {
  run(call: Call<FlagSpecs>): number | Promise<number>;
};

/** Define a command; the flag types of `run` come from `flags`. */
export function defineCommand<const S extends FlagSpecs>(def: CommandDef<S>): Command {
  return def as unknown as Command;
}

/** A wrong command line. Exit code 2. */
export class UsageError extends Error {
  /** The command whose usage to show, when known. */
  command: string | undefined;
  constructor(message: string, command?: string) {
    super(message);
    this.name = 'UsageError';
    this.command = command;
  }
}
