/**
 * Flag parsing for the command framework: typed values from a flag table,
 * with usage errors that say what to change. Built on node:util parseArgs.
 */
import { parseArgs } from 'node:util';
import { type ArgSpec, type Command, type FlagSpec, type FlagSpecs, type FlagValues, UsageError } from './types.ts';

/** Flags every command has. */
export const GLOBAL_FLAGS = {
  json: { type: 'boolean', description: 'Print machine-readable JSON on stdout (errors too).' },
  help: { type: 'boolean', short: 'h', description: 'Show this help.' },
} as const satisfies FlagSpecs;

function expected(spec: FlagSpec): string {
  const { min, max } = spec;
  if (spec.type === 'int' && min === 1 && max === undefined) return 'a positive integer';
  const noun = spec.type === 'int' ? 'an integer' : 'a number';
  if (min !== undefined && max !== undefined) return `${noun} from ${min} to ${max}`;
  if (min !== undefined) return `${noun} >= ${min}`;
  if (max !== undefined) return `${noun} <= ${max}`;
  return noun;
}

function convert(name: string, spec: FlagSpec, raw: string | boolean | (string | boolean)[]): unknown {
  switch (spec.type) {
    case 'boolean':
      return raw === true;
    case 'list': {
      const parts = (Array.isArray(raw) ? raw : [raw]).flatMap((r) => String(r).split(','));
      return parts.map((p) => p.trim()).filter((p) => p !== '');
    }
    case 'number':
    case 'int': {
      const text = String(raw);
      const n = Number(text);
      const bad =
        text.trim() === '' ||
        !Number.isFinite(n) ||
        (spec.type === 'int' && !Number.isInteger(n)) ||
        (spec.min !== undefined && n < spec.min) ||
        (spec.max !== undefined && n > spec.max);
      if (bad) throw new UsageError(`--${name} must be ${expected(spec)}, got "${text}".`);
      return n;
    }
    case 'string': {
      const text = String(raw);
      if (spec.choices !== undefined && !spec.choices.includes(text)) {
        throw new UsageError(`--${name} must be one of ${spec.choices.join(', ')}, got "${text}".`);
      }
      return text;
    }
  }
}

/** A negative number after a value flag is its value, not an option: `--loudness -14`. */
function joinNegatives(specs: FlagSpecs, args: readonly string[]): string[] {
  const shorts = new Map(
    Object.entries(specs).flatMap(([name, s]) => (s.short === undefined ? [] : [[s.short, name]])),
  );
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === '--') {
      out.push(...args.slice(i));
      break;
    }
    const next = args[i + 1];
    const name = arg.startsWith('--') ? arg.slice(2) : /^-[a-zA-Z]$/.test(arg) ? shorts.get(arg.slice(1)) : undefined;
    const spec = name === undefined ? undefined : specs[name];
    if (spec !== undefined && spec.type !== 'boolean' && next !== undefined && /^-\d/.test(next)) {
      out.push(`${arg}=${next}`);
      i++;
    } else out.push(arg);
  }
  return out;
}

export type ParsedFlags<S extends FlagSpecs> = {
  values: FlagValues<S> & { json: boolean; help: boolean };
  positionals: string[];
};

/** Parse `args` against a flag table (plus `--json` and `--help`). Throws a UsageError. */
export function parseFlags<S extends FlagSpecs>(specs: S, args: readonly string[]): ParsedFlags<S> {
  const all: FlagSpecs = { ...specs, ...GLOBAL_FLAGS };
  const options: Record<string, { type: 'string' | 'boolean'; short?: string; multiple?: boolean }> = {};
  for (const [name, spec] of Object.entries(all)) {
    options[name] = {
      type: spec.type === 'boolean' ? 'boolean' : 'string',
      ...(spec.short === undefined ? {} : { short: spec.short }),
      ...(spec.type === 'list' ? { multiple: true } : {}),
    };
  }
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({ args: joinNegatives(all, args), allowPositionals: true, strict: true, options });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const values: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(all)) {
    const raw = parsed.values[name];
    if (raw !== undefined) values[name] = convert(name, spec, raw);
    else if (spec.default !== undefined)
      values[name] = spec.type === 'list' ? [...(spec.default as string[])] : spec.default;
    else if (spec.type === 'boolean') values[name] = false;
    else if (spec.required === true && parsed.values.help !== true) {
      const flag = spec.short === undefined ? `--${name}` : `-${spec.short}`;
      throw new UsageError(`Missing ${flag}${spec.value === undefined ? '' : ` <${spec.value}>`}.`);
    }
  }
  return { values: values as ParsedFlags<S>['values'], positionals: parsed.positionals };
}

function arityError(command: Command, args: readonly ArgSpec[], given: number): string | undefined {
  const required = args.filter((a) => a.optional !== true && a.variadic !== true).length;
  const variadicRequired = args.some((a) => a.variadic === true && a.optional !== true) ? 1 : 0;
  const max = args.some((a) => a.variadic === true) ? Number.POSITIVE_INFINITY : args.length;
  if (given >= required + variadicRequired && given <= max) return undefined;
  if (command.arityMessage !== undefined) return command.arityMessage;
  if (given < required + variadicRequired) {
    const missing = args.filter((a) => a.optional !== true)[given];
    return `Missing <${missing?.name ?? 'argument'}>.`;
  }
  const takes = args.length === 0 ? 'no arguments' : args.map((a) => `<${a.name}>`).join(' ');
  return `Too many arguments: omni ${command.name} takes ${takes}, got ${given}.`;
}

export type ParsedCommand = {
  args: string[];
  flags: Record<string, unknown>;
  json: boolean;
  help: boolean;
};

/** Parse a command's whole command line: flags, positionals and their count. */
export function parseCommand(command: Command, rawArgs: readonly string[]): ParsedCommand {
  const { values, positionals } = parseFlags(command.flags, rawArgs);
  const flags = values as Record<string, unknown>;
  const json = flags.json === true;
  const help = flags.help === true;
  if (!help) {
    const problem = arityError(command, command.args, positionals.length);
    if (problem !== undefined) throw new UsageError(problem, command.name);
  }
  return { args: positionals, flags, json, help };
}
