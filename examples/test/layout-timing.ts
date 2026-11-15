/**
 * Layout time per frame for the layout reference scene, both formats: a
 * cold solve of every frame (cache cleared first), the same frame again
 * (a cache hit), and evaluate() over the whole scene in order with the
 * cache on, as a render does. Times come from the wall clock here, outside
 * frame code.
 *
 * Run: pnpm -F @omni/examples timing:layout
 */
import { type Composition, prepare } from '@omni/core';
import type { PreparedModel } from '@omni/layout';
import { textReady } from '@omni/text';
import landscape, { vertical } from '../spine/layout.ts';

await textReady();

const stats = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))] as number;
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return `mean ${mean.toFixed(3)} ms, p50 ${at(0.5).toFixed(3)}, p95 ${at(0.95).toFixed(3)}, max ${(s.at(-1) as number).toFixed(3)}`;
};

function measure(name: string, ir: Composition): void {
  const p = prepare(ir);
  const layout = p.plan.layout as PreparedModel;
  const t = (f: number) => (f * ir.fps.den) / ir.fps.num;
  // Warm up the text engine and Yoga once.
  p.layoutAt(t(ir.durationFrames - 1));
  const cold: number[] = [];
  const warm: number[] = [];
  for (let f = 0; f < ir.durationFrames; f++) {
    layout.clear();
    const a = performance.now();
    p.layoutAt(t(f));
    const b = performance.now();
    p.layoutAt(t(f));
    const c = performance.now();
    cold.push(b - a);
    warm.push(c - b);
  }
  const fresh = prepare(ir);
  const evals: number[] = [];
  for (let f = 0; f < ir.durationFrames; f++) {
    const a = performance.now();
    fresh.evaluateFrame(f);
    evals.push(performance.now() - a);
  }
  const cache = fresh.plan.layout as PreparedModel;
  process.stdout.write(
    `${name} (${ir.width}x${ir.height}, ${ir.durationFrames} frames, ${layout.model.nodes.length} laid-out nodes)\n` +
      `  cold solve: ${stats(cold)}\n` +
      `  cache hit:  ${stats(warm)}\n` +
      `  evaluate with layout, in order: ${stats(evals)}; cache ${cache.misses} solves, ${cache.hits} hits\n`,
  );
}

measure('spine/layout 16:9', landscape);
measure('spine/layout 9:16', vertical);
