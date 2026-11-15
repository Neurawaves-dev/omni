import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));

describe('build approach: TypeScript source through package exports', () => {
  it('runs in plain Node with no build step, through the package exports', () => {
    const script = `
      const core = await import('@omni/core');
      const utils = await import('@omni/core/test-utils');
      const ir = core.composition({ id: 'n', width: 10, height: 10, fps: 30, duration: 1,
        children: [core.rect({ id: 'r', fill: '#fff', x: (ctx) => ctx.t * 10 })] });
      const state = utils.withPurityGuard(() => core.evaluate(ir, 0.5));
      console.log(JSON.stringify({ x: state.ops[0].matrix[4], hash: core.hashIR(ir).length }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: PACKAGE,
      encoding: 'utf8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    expect(JSON.parse(out.trim())).toEqual({ x: 5, hash: 64 });
  });
});
