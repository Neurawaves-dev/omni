/**
 * Worker modules (R3.4): what render workers import before drawing, and the
 * OMNI_RENDER_WORKER_MODULE error when a worker lacks a node type, the layout
 * pass or the theme resolver the main thread has.
 */
import { join } from 'node:path';
import { composition, createRegistry, node, rect, registerNodeType } from '@omni/core';
import { afterAll, describe, expect, it } from 'vitest';
import { tempDir } from '../../test/media.ts';
import { registerWorkerModule, render, workerModules } from '../index.ts';
import { checkWorker, packageOf, workerExpectations } from './worker-check.ts';

const work = tempDir('modules');
afterAll(() => work.cleanup());

// Registered here and in no worker module, as a package that forgot registerWorkerModule would.
registerNodeType({ type: 'probe.orphan', props: {}, emit: () => null });

const scene = (layout = false) =>
  composition({
    id: 'orphan',
    width: 32,
    height: 32,
    fps: 30,
    duration: 2 / 30,
    children: [
      node('probe.orphan', { id: 'lost' }),
      rect({ id: 'box', width: 8, height: 8, ...(layout ? { layout: {} } : {}) }),
    ],
  });

describe('worker modules', () => {
  it('keeps absolute URLs once each, in order, and refuses bare names', () => {
    // Real, side-effect-free modules: the render test below imports every registered module in its workers.
    const a = new URL('./chunks.ts', import.meta.url).href;
    const b = new URL('../presets.ts', import.meta.url).href;
    const before = workerModules();
    registerWorkerModule(a);
    registerWorkerModule(b);
    registerWorkerModule(a);
    expect(workerModules().slice(before.length)).toEqual([a, b]);
    expect(() => registerWorkerModule('@omni/text')).toThrow(
      expect.objectContaining({ code: 'OMNI_RENDER_BAD_OPTIONS' }),
    );
    registerWorkerModule(undefined as unknown as string);
    expect(workerModules()).toHaveLength(before.length + 2);
  });

  it('lists the non-built-in types a composition uses with the module that registered them', () => {
    expect(workerExpectations(scene())).toEqual({
      types: { 'probe.orphan': { origin: import.meta.url, node: 'lost' } },
    });
    expect(packageOf(import.meta.url)).toBe('@omni/render');
    expect(packageOf(null)).toBe('an unknown module');
  });

  it('names the missing type and its package', () => {
    expect(() => checkWorker(workerExpectations(scene()), [], createRegistry())).toThrow(
      expect.objectContaining({
        code: 'OMNI_RENDER_WORKER_MODULE',
        message: expect.stringContaining('node type "probe.orphan", used by node "lost"'),
        details: expect.objectContaining({ package: '@omni/render', origin: import.meta.url }),
      }),
    );
  });

  it('reports a missing layout pass when the composition has layout input', () => {
    const registry = createRegistry();
    registry.setLayoutPass({ prepare: () => null });
    expect(workerExpectations(scene(true), registry).layout).toEqual({ origin: import.meta.url, node: 'box' });
    expect(workerExpectations(scene(false), registry).layout).toBeUndefined();
    const expected = { types: {}, layout: { origin: 'file:///virtual/layout/src/index.ts', node: 'box' } };
    expect(() => checkWorker(expected, [], createRegistry())).toThrow(
      expect.objectContaining({
        code: 'OMNI_RENDER_WORKER_MODULE',
        message: expect.stringContaining('the layout pass'),
      }),
    );
    expect(() => checkWorker(expected, [], registry)).not.toThrow();
  });

  it('reports a missing theme resolver when the composition has a theme', () => {
    const registry = createRegistry();
    registry.setThemeResolver(() => ({}));
    const themed = { ...scene(), theme: { id: 'clay' } };
    expect(workerExpectations(themed, registry).themes).toEqual({ origin: import.meta.url, node: 'root' });
    expect(workerExpectations(scene(), registry).themes).toBeUndefined();
    const expected = { types: {}, themes: { origin: 'file:///virtual/themes/src/index.ts', node: 'root' } };
    expect(() => checkWorker(expected, [], createRegistry())).toThrow(
      expect.objectContaining({
        code: 'OMNI_RENDER_WORKER_MODULE',
        message: expect.stringContaining('the theme resolver'),
      }),
    );
    expect(() => checkWorker(expected, [], registry)).not.toThrow();
  });

  it('fails a parallel render of an unregistered type with the fix, before drawing', async () => {
    await expect(render(scene(), { output: join(work.dir, 'x.mp4'), workers: 2 })).rejects.toMatchObject({
      code: 'OMNI_RENDER_WORKER_MODULE',
      message: expect.stringContaining('"probe.orphan"'),
      hint: expect.stringContaining('registerWorkerModule(import.meta.url)'),
    });
  });
});
