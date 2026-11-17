/**
 * The worker behind omni_exec: loads one scene file and runs the same checks
 * as `omni check`, inside a worker thread whose memory and time the parent
 * limits. The parent hands it a scrubbed environment (no credentials).
 */
import { parentPort, workerData } from 'node:worker_threads';
import { isOmniError } from '@omni/core';
import { checkScene } from '../commands/check.ts';

export type ExecJob = { file: string; cwd: string; layoutFrames: number; exportName?: string };

const job = workerData as ExecJob;
try {
  const result = await checkScene(job.file, job.cwd, {
    layoutFrames: job.layoutFrames,
    ...(job.exportName === undefined ? {} : { exportName: job.exportName }),
  });
  parentPort?.postMessage({ ok: true, result });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    error: isOmniError(error)
      ? error.toJSON()
      : { code: 'OMNI_AGENT_INTERNAL', message: (error as Error)?.message ?? String(error) },
  });
}
