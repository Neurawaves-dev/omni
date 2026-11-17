/**
 * omni_exec: run a scene given as text, or a scene file, in a worker thread
 * with a time limit and a memory limit, and return the compile errors and the
 * check summary. The worker gets no credentials (a scrubbed environment); it
 * limits time and memory, it is not a file or network sandbox.
 */
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { OmniErrorJson } from '@omni/core';
import { OmniError } from '@omni/core';
import type { CheckResult } from '../commands/check.ts';
import { agentError } from '../errors.ts';
import { inProject } from './project.ts';

export const EXEC_LIMITS = {
  timeoutMs: 20_000,
  maxTimeoutMs: 60_000,
  memoryMb: 512,
  minMemoryMb: 96,
  maxMemoryMb: 2048,
} as const;

export type ExecInput = {
  /** Scene text, with `language`. */
  code?: string;
  language?: 'ts' | 'json';
  /** A scene file inside the project, instead of `code`. */
  path?: string;
  exportName?: string;
  timeoutMs?: number;
  memoryMb?: number;
  /** Frames to run the layout check on. */
  frames?: number;
};

export type ExecResult = CheckResult & {
  /** What the scene wrote to the console, cut to 8 KB. */
  logs: string;
  /** Wall time in the worker, in milliseconds. */
  ms: number;
};

type Reply = { ok: true; result: CheckResult } | { ok: false; error: OmniErrorJson };

let counter = 0;
const LOG_LIMIT = 8192;

/** Only what the checks need: no API keys, no tokens. */
function scrubbedEnv(): Record<string, string> {
  const env: Record<string, string> = { NODE_NO_WARNINGS: '1' };
  for (const key of ['PATH', 'HOME', 'OMNI_FFMPEG', 'OMNI_CHROMIUM', 'LANG', 'TMPDIR']) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export async function execScene(project: string, input: ExecInput): Promise<ExecResult> {
  if ((input.code === undefined) === (input.path === undefined)) {
    throw agentError('OMNI_AGENT_USAGE', 'Give either `code` (with `language`) or `path`, not both and not neither.');
  }
  const timeoutMs = Math.min(input.timeoutMs ?? EXEC_LIMITS.timeoutMs, EXEC_LIMITS.maxTimeoutMs);
  const memoryMb = Math.min(
    Math.max(input.memoryMb ?? EXEC_LIMITS.memoryMb, EXEC_LIMITS.minMemoryMb),
    EXEC_LIMITS.maxMemoryMb,
  );
  let file: string;
  let temp: string | undefined;
  if (input.code !== undefined) {
    const ext = (input.language ?? 'ts') === 'json' ? '.json' : '.ts';
    temp = join(project, '.omni', 'exec', `exec-${process.pid}-${++counter}${ext}`);
    await mkdir(dirname(temp), { recursive: true });
    await writeFile(temp, input.code);
    file = temp;
  } else {
    file = inProject(project, input.path as string);
    if (!existsSync(file)) throw agentError('OMNI_AGENT_BAD_SOURCE', `The scene file ${input.path} does not exist.`);
  }
  const started = Date.now();
  let timedOut = false;
  const logs: string[] = [];
  let logSize = 0;
  const collect = (chunk: Buffer): void => {
    if (logSize >= LOG_LIMIT) return;
    const text = chunk.toString('utf8').slice(0, LOG_LIMIT - logSize);
    logSize += text.length;
    logs.push(text);
  };
  try {
    const worker = new Worker(fileURLToPath(new URL('./exec-worker.ts', import.meta.url)), {
      workerData: {
        file,
        cwd: project,
        layoutFrames: input.frames ?? 9,
        ...(input.exportName === undefined ? {} : { exportName: input.exportName }),
      },
      resourceLimits: { maxOldGenerationSizeMb: memoryMb, maxYoungGenerationSizeMb: 48, stackSizeMb: 4 },
      env: scrubbedEnv(),
      stdout: true,
      stderr: true,
    });
    worker.stdout.on('data', collect);
    worker.stderr.on('data', collect);
    const reply = await new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        timedOut = true;
        void worker.terminate();
      }, timeoutMs);
      worker.once('message', (message: Reply) => {
        clearTimeout(timer);
        resolve(message);
        void worker.terminate();
      });
      worker.once('error', (error: Error & { code?: string }) => {
        clearTimeout(timer);
        reject(error);
      });
      worker.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`The worker exited with code ${code} before it answered.`));
      });
    }).catch((error: Error & { code?: string }) => {
      if (timedOut) {
        throw agentError('OMNI_AGENT_EXEC_TIMEOUT', `The scene ran longer than ${timeoutMs} ms and was stopped.`, {
          details: { timeoutMs },
        });
      }
      if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') {
        throw agentError('OMNI_AGENT_EXEC_LIMIT', `The scene used more than ${memoryMb} MB and was stopped.`, {
          details: { memoryMb },
        });
      }
      throw agentError('OMNI_AGENT_INTERNAL', error.message, { cause: error });
    });
    if (!reply.ok) throw new OmniError(reply.error.code, reply.error.message, { hint: reply.error.hint });
    const shownPath = temp === undefined ? relative(project, file) : `(inline ${input.language ?? 'ts'} scene)`;
    const clean = (text: string): string =>
      temp === undefined ? text : text.replaceAll(`file://${temp}`, shownPath).replaceAll(temp, shownPath);
    const result: CheckResult = {
      ...reply.result,
      path: shownPath,
      problems: reply.result.problems.map((p) => ({ ...p, message: clean(p.message), hint: clean(p.hint) })),
    };
    return { ...result, logs: logs.join(''), ms: Date.now() - started };
  } finally {
    if (temp !== undefined) await rm(temp, { force: true });
  }
}
