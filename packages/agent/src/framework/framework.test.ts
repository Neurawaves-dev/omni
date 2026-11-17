import { OmniError } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { COMMANDS, main } from '../cli.ts';
import { parseFlags } from './flags.ts';
import { createCli } from './run.ts';
import { defineCommand, type Io } from './types.ts';

function memoryIo(): Io & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    cwd: process.cwd(),
    isTTY: false,
    stdout: (text: string) => {
      io.out += text;
    },
    stderr: (text: string) => {
      io.err += text;
    },
  };
  return io;
}

const FLAGS = {
  name: { type: 'string', short: 'n', value: 'name', required: true, description: 'A name.' },
  count: { type: 'int', min: 1, default: 3, description: 'How many.' },
  ratio: { type: 'number', min: -1, max: 1, description: 'A ratio.' },
  at: { type: 'list', description: 'Times.' },
  mode: { type: 'string', choices: ['a', 'b'], description: 'A mode.' },
  loud: { type: 'boolean', description: 'Loud.' },
} as const;

describe('parseFlags', () => {
  it('returns typed values, defaults and positionals', () => {
    const { values, positionals } = parseFlags(FLAGS, [
      'x.ts',
      '-n',
      'ada',
      '--at',
      '1,2',
      '--at',
      '3',
      '--loud',
      '--ratio',
      '-0.5',
    ]);
    expect(values).toMatchObject({ name: 'ada', count: 3, at: ['1', '2', '3'], loud: true, ratio: -0.5, json: false });
    expect(positionals).toEqual(['x.ts']);
  });

  it('reports missing, mistyped and out-of-range flags as usage errors with the flag name', () => {
    expect(() => parseFlags(FLAGS, [])).toThrow('Missing -n <name>.');
    expect(() => parseFlags(FLAGS, ['-n', 'a', '--count', '0'])).toThrow(
      '--count must be a positive integer, got "0".',
    );
    expect(() => parseFlags(FLAGS, ['-n', 'a', '--count', '1.5'])).toThrow('--count must be a positive integer');
    expect(() => parseFlags(FLAGS, ['-n', 'a', '--ratio', '3'])).toThrow('--ratio must be a number from -1 to 1');
    expect(() => parseFlags(FLAGS, ['-n', 'a', '--mode', 'c'])).toThrow('--mode must be one of a, b, got "c".');
    expect(() => parseFlags(FLAGS, ['-n', 'a', '--nope'])).toThrow(/nope/);
  });

  it('skips required flags when --help is given', () => {
    expect(parseFlags(FLAGS, ['--help']).values.help).toBe(true);
  });
});

describe('the runner', () => {
  const seen: unknown[] = [];
  const hello = defineCommand({
    name: 'hello',
    summary: 'Say hello.',
    usage: 'omni hello <who> [--shout]',
    args: [{ name: 'who', description: 'Who to greet.' }],
    flags: { shout: { type: 'boolean', description: 'Upper case.' } },
    run: ({ args, flags, print }) => {
      seen.push(flags);
      print({ greeting: args[0] }, `hello ${flags.shout ? String(args[0]).toUpperCase() : args[0]}\n`);
      return 0;
    },
  });
  const boom = defineCommand({
    name: 'boom',
    summary: 'Always fails.',
    usage: 'omni boom',
    args: [],
    flags: {},
    run: () => {
      throw new OmniError('OMNI_CORE_BAD_TIME', 'no good', { hint: 'Fix the time.' });
    },
  });
  const crash = defineCommand({
    name: 'group crash',
    summary: 'Throws a plain error.',
    usage: 'omni group crash',
    args: [],
    flags: {},
    run: () => {
      throw new Error('plain');
    },
  });
  const cli = createCli([hello, boom, crash], 'test cli');

  it('runs a command with typed flags and prints text or JSON', async () => {
    const text = memoryIo();
    expect(await cli.main(['hello', 'ada', '--shout'], text)).toBe(0);
    expect(text.out).toBe('hello ADA\n');
    const json = memoryIo();
    expect(await cli.main(['hello', 'ada', '--json'], json)).toBe(0);
    expect(JSON.parse(json.out)).toEqual({ greeting: 'ada' });
  });

  it('prints a command help with --help and exits 0, without running it', async () => {
    seen.length = 0;
    const io = memoryIo();
    expect(await cli.main(['hello', '--help'], io)).toBe(0);
    expect(io.out).toContain('Usage: omni hello <who> [--shout]');
    expect(io.out).toContain('--shout');
    expect(io.out).toContain('--json');
    expect(io.out).toContain('Exit codes');
    expect(seen).toEqual([]);
  });

  it('exits 2 on usage errors, with the usage line, and as JSON with --json', async () => {
    const io = memoryIo();
    expect(await cli.main(['hello'], io)).toBe(2);
    expect(io.err).toContain('Missing <who>.');
    expect(io.err).toContain('Usage: omni hello <who>');
    const extra = memoryIo();
    expect(await cli.main(['hello', 'a', 'b'], extra)).toBe(2);
    expect(extra.err).toContain('Too many arguments');
    const json = memoryIo();
    expect(await cli.main(['hello', '--json'], json)).toBe(2);
    expect(JSON.parse(json.out)).toMatchObject({ ok: false, error: { code: 'OMNI_AGENT_USAGE' } });
  });

  it('exits 1 on an OmniError with its code and fix hint, as text or JSON', async () => {
    const io = memoryIo();
    expect(await cli.main(['boom'], io)).toBe(1);
    expect(io.err).toContain('error OMNI_CORE_BAD_TIME: no good');
    expect(io.err).toContain('hint: Fix the time.');
    expect(io.err).toContain('docs/agents/errors.md#omni_core_bad_time');
    const json = memoryIo();
    expect(await cli.main(['boom', '--json'], json)).toBe(1);
    expect(JSON.parse(json.out)).toMatchObject({
      ok: false,
      error: { code: 'OMNI_CORE_BAD_TIME', hint: 'Fix the time.' },
    });
  });

  it('exits 1 on a plain error, with a stack, or an OMNI_AGENT_INTERNAL JSON error', async () => {
    const io = memoryIo();
    expect(await cli.main(['group', 'crash'], io)).toBe(1);
    expect(io.err).toContain('plain');
    const json = memoryIo();
    expect(await cli.main(['group', 'crash', '--json'], json)).toBe(1);
    expect(JSON.parse(json.out).error).toMatchObject({ code: 'OMNI_AGENT_INTERNAL', message: 'plain' });
  });

  it('suggests the nearest command, and lists a group when given none or an unknown subcommand', async () => {
    const near = memoryIo();
    expect(await cli.main(['helo'], near)).toBe(2);
    expect(near.err).toContain('Unknown command "helo". Did you mean "hello"?');
    const group = memoryIo();
    expect(await cli.main(['group'], group)).toBe(2);
    expect(group.err).toContain('omni group crash');
    const unknown = memoryIo();
    expect(await cli.main(['group', 'nope'], unknown)).toBe(2);
    expect(unknown.err).toContain('Unknown subcommand "nope" for "omni group"');
    const help = memoryIo();
    expect(await cli.main(['group', '--help'], help)).toBe(0);
    expect(help.out).toContain('omni group crash');
  });

  it('has a help command for the list and for one command', async () => {
    const list = memoryIo();
    expect(await cli.main(['help'], list)).toBe(0);
    expect(list.out).toContain('omni hello <who>');
    expect(list.out).toContain('omni help [command...]');
    const one = memoryIo();
    expect(await cli.main(['help', 'hello'], one)).toBe(0);
    expect(one.out).toContain('Usage: omni hello');
    const missing = memoryIo();
    expect(await cli.main(['help', 'nope'], missing)).toBe(2);
  });
});

describe('every omni command', () => {
  it('has a usage line starting with its name, a summary, and shows help and JSON help', async () => {
    for (const command of COMMANDS) {
      expect(command.usage.startsWith(`omni ${command.name}`), command.name).toBe(true);
      expect(command.summary.length, command.name).toBeGreaterThan(10);
      const text = memoryIo();
      expect(await main([...command.name.split(' '), '--help'], text), command.name).toBe(0);
      expect(text.out).toContain(`Usage: ${command.usage}`);
      expect(text.out).toContain('--json');
      const json = memoryIo();
      expect(await main([...command.name.split(' '), '--help', '--json'], json), command.name).toBe(0);
      const parsed = JSON.parse(json.out) as { commands: { name: string; flags: Record<string, unknown> }[] };
      expect(parsed.commands[0]?.name).toBe(command.name);
      expect(Object.keys(parsed.commands[0]?.flags ?? {})).toContain('json');
    }
  });

  it('lists every command in `omni help`, and as JSON', async () => {
    const text = memoryIo();
    expect(await main(['help'], text)).toBe(0);
    for (const command of COMMANDS) expect(text.out, command.name).toContain(command.usage);
    const json = memoryIo();
    expect(await main(['help', '--json'], json)).toBe(0);
    const names = (JSON.parse(json.out) as { commands: { name: string }[] }).commands.map((c) => c.name);
    for (const command of COMMANDS) expect(names).toContain(command.name);
  });
});
