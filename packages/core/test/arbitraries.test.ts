import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/index.ts';
import { arbComposition } from './arbitraries.ts';

describe('random compositions', () => {
  it('cover drawing, expressions, anchors, time ops and windows', () => {
    const samples = fc.sample(arbComposition(), { numRuns: 300, seed: 42 });
    let ops = 0;
    let exprs = 0;
    let anchored = 0;
    let timeOps = 0;
    let windows = 0;
    let scopes = 0;
    for (const { ir, drivers } of samples) {
      for (const node of Object.values(ir.nodes)) {
        const text = JSON.stringify(node);
        if (text.includes('"kind":"expr"')) exprs++;
        if (text.includes('"anchor"')) anchored++;
        if (node.time !== undefined && node.time.length > 0) timeOps++;
        if (node.window !== undefined) windows++;
      }
      const state = evaluate(ir, 1, { drivers });
      ops += state.ops.length;
      scopes += state.ops.filter((op) => op.op === 'begin').length;
    }
    expect(ops).toBeGreaterThan(600);
    expect(scopes).toBeGreaterThan(10);
    expect(exprs).toBeGreaterThan(100);
    expect(anchored).toBeGreaterThan(100);
    expect(timeOps).toBeGreaterThan(100);
    expect(windows).toBeGreaterThan(100);
  });
});
