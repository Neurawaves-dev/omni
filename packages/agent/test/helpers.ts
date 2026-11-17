/** Helpers for the pipeline tests: an in-memory Io, a temp folder per test file, and JSON runs of `main`. */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { type Brief, briefTemplate, type Io, main } from '../src/index.ts';

export type MemoryIo = Io & { out: string; err: string };

export function memoryIo(cwd: string): MemoryIo {
  const io = {
    out: '',
    err: '',
    cwd,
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

/** A fresh folder under the system temp directory. */
export function tempDir(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `omni-${name}-`));
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Run `omni <argv> --json` and parse stdout; asserts the exit code. */
export async function json<T = Record<string, unknown>>(argv: string[], cwd: string, expected = 0): Promise<T> {
  const io = memoryIo(cwd);
  const code = await main([...argv, '--json'], io);
  expect(code, `${argv.join(' ')}: ${io.err}${io.out}`).toBe(expected);
  return JSON.parse(io.out) as T;
}

/** Run `omni <argv>` and return the exit code with what it printed. */
export async function text(argv: string[], cwd: string): Promise<{ code: number; out: string; err: string }> {
  const io = memoryIo(cwd);
  const code = await main(argv, io);
  return { code, out: io.out, err: io.err };
}

/** The brief template with the three layers an author writes, filled in. */
export function filledBrief(theme: string | null = 'swiss'): Brief {
  const brief = briefTemplate('Launch');
  brief.objective = 'Show product managers how the new planner saves them an hour each week.';
  brief.story = {
    audience: 'Product managers who plan in spreadsheets',
    structure: 'hook, problem, solution, proof, call to action',
    beats: ['A messy spreadsheet fills the screen', 'The planner sorts it in one move', 'A clock shows an hour saved'],
  };
  brief.artDirection = {
    mood: 'Calm and tidy, like a clean desk in morning light',
    ...(theme === null ? {} : { theme }),
  };
  return brief;
}
