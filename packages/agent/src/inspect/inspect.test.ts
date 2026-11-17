/** The scene inspector: browser-safe, reusable across times, and the same values `omni inspect` prints. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileScene } from '@omni/scene';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createInspector, inspectText, resolveSceneState, whyReport } from './index.ts';
import { sceneState } from './state.ts';

const scene = {
  id: 'inspect-test',
  width: 640,
  height: 360,
  fps: 30,
  duration: 2,
  children: [
    {
      type: 'rect',
      id: 'slider',
      x: { kind: 'tween', from: 0, to: 100, duration: 1, easing: 'linear' },
      y: 50,
      width: 40,
      height: 20,
      fill: '#336699',
    },
    {
      type: 'group',
      id: 'late',
      window: [1, 2],
      children: [{ type: 'ellipse', id: 'dot', x: 10, y: 10, width: 8, height: 8, fill: '#cc3300' }],
    },
  ],
};

function compiled() {
  const result = compileScene(scene);
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('\n'));
  return result.ir;
}

/** Everything but the draw list, which holds objects that differ between two evaluations only by identity. */
const view = (state: ReturnType<typeof resolveSceneState>) => {
  const { frameState: _frame, ...rest } = state;
  return rest;
};

describe('the browser-safe inspector', () => {
  it('imports no Node module and no font loader', () => {
    for (const file of ['resolve.ts', 'format.ts', 'index.ts']) {
      const source = readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), 'utf8');
      const runtime = [...source.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'/gms)].map((m) => m[1]);
      for (const specifier of runtime) {
        expect(specifier, `${file} imports ${specifier}`).toMatch(/^(?:\.\/|@omni\/core$)/);
      }
    }
  });

  it('resolves values at the time asked, from the engine', () => {
    const state = resolveSceneState(compiled(), 0.5);
    expect(state.t).toBe(0.5);
    expect(state.order[0]).toBe(state.root);
    expect(state.nodes.slider?.props.x).toBeCloseTo(50, 5);
    expect(state.nodes.slider?.shown).toBe(true);
    expect(state.nodes.dot?.shown).toBe(false);
    expect(state.nodes.dot?.hiddenBy).toEqual({ id: 'late', reason: 'window' });
    expect(resolveSceneState(compiled(), 1.5).nodes.dot?.shown).toBe(true);
  });

  it('answers any times from one prepared scene, as a fresh evaluation does', () => {
    const ir = compiled();
    const inspector = createInspector(ir);
    fc.assert(
      fc.property(fc.array(fc.double({ min: 0, max: 2, noNaN: true }), { minLength: 1, maxLength: 8 }), (times) => {
        for (const t of times) expect(view(inspector.at(t))).toEqual(view(resolveSceneState(ir, t)));
      }),
      { numRuns: 25 },
    );
  });

  it('prints the same text as the command line reads', async () => {
    const ir = compiled();
    for (const t of [0, 1.2]) {
      const fromCli = await sceneState(ir, t);
      expect(inspectText(createInspector(ir).at(t))).toBe(inspectText(fromCli));
    }
  });

  it('explains a node the way `omni why` does', () => {
    const ir = compiled();
    const report = whyReport(createInspector(ir).at(0.2), 'dot', ir);
    expect(report.shown).toBe(false);
    expect(report.hiddenBy).toEqual({ id: 'late', reason: 'window' });
    expect(report.chain.map((c) => c.id)).toEqual([ir.root, 'late', 'dot']);
  });
});
