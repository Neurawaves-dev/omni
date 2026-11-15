/**
 * Golden test for the reference scene examples/spine/math.ts (T10): term
 * morphs that land exactly on each step, a construction whose dependents
 * follow the moving apex, JSON scenes with the math node types (the schema
 * lists them, the scene round-trips through printScene and compileScene to
 * the same IR and frames), the golden frame hashes, and a second render in
 * reverse order that gives the same bytes (P1).
 */
import { fileURLToPath } from 'node:url';
import { type EllipseOp, type PathOp, prepare, serialize } from '@omni/core';
import { layoutTex, texPieces } from '@omni/math';
import { compileScene, printScene, sceneSchema } from '@omni/scene';
import { describe, expect, it } from 'vitest';
import math, { QUADRATIC_STEPS } from '../spine/math.ts';
import { environment, hashFrames, MATH_FRAMES, readGolden } from './golden.ts';

const SPINE = fileURLToPath(new URL('../spine/', import.meta.url));

describe('reference scene spine/math', () => {
  it('is 12 s at 720p30', () => {
    expect(math).toMatchObject({ width: 1280, height: 720, fps: { num: 30, den: 1 }, durationFrames: 360 });
    for (const step of QUADRATIC_STEPS) expect(layoutTex(step).terms.sort()).toEqual(['a', 'b', 'c']);
  });

  it('draws each derivation step exactly between morphs, and a morph in between', () => {
    const plan = prepare(math);
    const quadratic = (t: number) =>
      (plan.evaluate(t).ops.filter((o) => o.id === 'quadratic') as PathOp[]).map((o) => o.d);
    const still = (tex: string) =>
      texPieces({
        tex,
        display: true,
        size: 40,
        anchorX: 0.5,
        anchorY: 0.5,
        colors: { a: '#f97316', b: '#22d3ee', c: '#a3e635' },
      }).map((p) => p.d);
    // Steps start at 1 s; each morph takes 1.1 s and each step then holds 1.2 s.
    const settled = [0.5, 2.5, 4.8, 7.1, 9.5];
    for (const [i, t] of settled.entries()) {
      expect(quadratic(t), `step ${i}`).toEqual(still(QUADRATIC_STEPS[i] as string));
    }
    expect(quadratic(1.55)).not.toEqual(still(QUADRATIC_STEPS[0] as string));
    expect(quadratic(1.55)).not.toEqual(still(QUADRATIC_STEPS[1] as string));
  });

  it('keeps the foot of the height under the apex while the apex slides', () => {
    const plan = prepare(math);
    for (const t of [7.5, 8.5, 9.5, 10.5]) {
      const dots = plan.evaluate(t).ops.filter((o) => o.id === 'triangle' && o.op === 'ellipse') as EllipseOp[];
      const [, , c, h] = dots.map((d) => [d.matrix[4], d.matrix[5]]);
      expect(h?.[0]).toBeCloseTo(c?.[0] as number, 9);
      expect(h?.[1]).toBe(640);
    }
  });

  it('works as a JSON scene: the schema lists the math types and the scene round-trips to the same IR', () => {
    const schema = sceneSchema() as { definitions: Record<string, { properties: Record<string, unknown> }> };
    for (const type of [
      'tex',
      'geometry',
      'plot_axes',
      'plot_grid',
      'plot_numberline',
      'plot_function',
      'plot_parametric',
      'plot_implicit',
      'plot_field',
    ]) {
      expect(schema.definitions[`Node_${type}`], type).toBeDefined();
    }
    expect(Object.keys(schema.definitions.Node_tex?.properties ?? {})).toEqual(
      expect.arrayContaining(['tex', 'colors', 'matches']),
    );
    const scene = JSON.parse(JSON.stringify(printScene(math)));
    const compiled = compileScene(scene);
    if (!compiled.ok) throw new Error(compiled.errors.map((e) => `${e.code} at ${e.path}: ${e.message}`).join('\n'));
    expect(serialize(compiled.ir)).toBe(serialize(math));
  });

  it('compiles hand-written JSON with a morphing tex node, a construction and a plot', () => {
    const compiled = compileScene({
      id: 'json-math',
      width: 640,
      height: 360,
      fps: 30,
      duration: 2,
      children: [
        {
          type: 'tex',
          id: 'eq',
          x: 320,
          y: 80,
          fill: '#ffffff',
          tex: {
            kind: 'keyframes',
            frames: [
              [0, '{{l: a}} + {{r: b}}'],
              [1, '{{r: b}} + {{l: a}}', 'cubic-in-out'],
            ],
          },
        },
        {
          type: 'geometry',
          id: 'g',
          values: { kind: 'tween', from: { cx: 100 }, to: { cx: 300 }, duration: 2 },
          elements: [
            { id: 'A', kind: 'point', at: [40, 300], label: 'A' },
            { id: 'B', kind: 'point', at: [360, 300], label: 'B' },
            { id: 'C', kind: 'point', at: ['cx', 160], label: 'C' },
            { id: 'tri', kind: 'polygon', points: ['A', 'B', 'C'] },
          ],
        },
        { type: 'plot.function', id: 'f', x: 500, y: 240, width: 240, height: 160, fn: 'sin(x)', tangent: 0.5 },
      ],
    });
    if (!compiled.ok) throw new Error(compiled.errors.map((e) => `${e.code} at ${e.path}: ${e.message}`).join('\n'));
    const frame = prepare(compiled.ir).evaluate(0.5);
    expect(frame.ops.filter((o) => o.id === 'eq').length).toBeGreaterThan(0);
    expect(frame.ops.filter((o) => o.id === 'g' && o.op === 'ellipse')).toHaveLength(3);
    expect(frame.ops.filter((o) => o.id === 'f').map((o) => o.op)).toEqual(['path', 'path', 'ellipse']);
    const typo = compileScene({
      id: 'x',
      width: 10,
      height: 10,
      fps: 1,
      duration: 1,
      children: [{ type: 'tex', tx: 'a' }],
    });
    expect(typo.ok).toBe(false);
  });

  it('matches the golden frame hashes, renders them identically twice, and the JSON scene renders them too', async () => {
    const golden = readGolden('spine-math');
    const first = await hashFrames(math, MATH_FRAMES, SPINE);
    const second = await hashFrames(math, [...MATH_FRAMES].reverse(), SPINE);
    expect(second).toEqual(first);
    const recorded = JSON.stringify(golden.recordedWith);
    const now = JSON.stringify(environment());
    for (const frame of MATH_FRAMES) {
      expect(first[String(frame)], `frame ${frame} (recorded with ${recorded}, now ${now})`).toBe(
        golden.frames[String(frame)],
      );
    }
    const compiled = compileScene(JSON.parse(JSON.stringify(printScene(math))));
    if (!compiled.ok) throw new Error('scene did not compile');
    const fromJson = await hashFrames(compiled.ir, [115, 300], SPINE);
    expect(fromJson).toEqual({ 115: golden.frames['115'], 300: golden.frames['300'] });
  });
});
