import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composition, group, isOmniError, type NodeSpec, rect } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { LAYOUT_ERRORS, layoutError, row } from './index.ts';

const build = (children: NodeSpec[], rootLayout?: Record<string, unknown>) =>
  composition({
    id: 'spec',
    width: 400,
    height: 300,
    fps: 10,
    duration: 1,
    root: group({ id: 'root', ...(rootLayout === undefined ? {} : { layout: rootLayout as never }), children }),
  });

function codeOf(fn: () => unknown): { code: string; path: string | undefined; message: string } {
  try {
    fn();
  } catch (error) {
    if (isOmniError(error)) return { code: error.code, path: error.path, message: error.message };
    throw error;
  }
  throw new Error('expected an OmniError');
}

const r = (id: string, layout?: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  rect({ id, ...(layout === undefined ? {} : { layout: layout as never }), ...extra });

describe('layout spec checks, at composition time', () => {
  it('names unknown keys, strengths and edges with a suggestion', () => {
    expect(codeOf(() => build([r('a', { belo: 'b' }), r('b')]))).toMatchObject({
      code: 'OMNI_LAYOUT_BAD_SPEC',
      path: 'nodes.a.layout.belo',
      message: expect.stringContaining('Did you mean "below"'),
    });
    expect(codeOf(() => build([r('a', { below: { to: 'b', strength: 'strng' } }), r('b')]))).toMatchObject({
      code: 'OMNI_LAYOUT_BAD_SPEC',
      path: 'nodes.a.layout.below.strength',
    });
    expect(codeOf(() => build([r('a', { alignX: { to: 'b', edge: 'top' } }), r('b')]))).toMatchObject({
      code: 'OMNI_LAYOUT_BAD_SPEC',
      path: 'nodes.a.layout.alignX.edge',
    });
    expect(codeOf(() => build([r('a', { below: { to: 'b', edge: 'left' } }), r('b')])).message).toMatch(/has no edge/);
    expect(codeOf(() => build([r('a', { avoid: 'yes' })])).code).toBe('OMNI_LAYOUT_BAD_SPEC');
  });

  it('checks targets', () => {
    expect(codeOf(() => build([r('a', { below: 'bb' }), r('b')]))).toMatchObject({
      code: 'OMNI_LAYOUT_UNKNOWN_TARGET',
      message: expect.stringContaining('Did you mean "b"'),
    });
    expect(codeOf(() => build([r('a', { below: 'a' })])).code).toBe('OMNI_LAYOUT_UNKNOWN_TARGET');
    const nested = group({ id: 'g', x: 10, children: [r('c', { inside: 'parent' })] });
    expect(codeOf(() => build([nested])).message).toMatch(/has no layout box/);
    // A parent with a layout box, or the root, is fine.
    expect(() =>
      build([group({ id: 'g', layout: { width: 100, height: 50 }, children: [r('c', { inside: 'parent' })] })]),
    ).not.toThrow();
    expect(() => build([r('c', { inside: 'parent' })])).not.toThrow();
  });

  it('refuses relations inside a container, flex keys outside one, and duplicate size keys', () => {
    expect(codeOf(() => build([row({ id: 'row', children: [r('a', { below: 'b' })] }), r('b')]))).toMatchObject({
      code: 'OMNI_LAYOUT_IN_FLOW',
      path: 'nodes.a.layout.below',
    });
    // A container child with a raw position leaves the flow and may have relations.
    expect(() => build([row({ id: 'row', children: [r('a', { below: 'b' }, { x: 5 })] }), r('b')])).not.toThrow();
    expect(codeOf(() => build([r('a', { grow: 1 })])).code).toBe('OMNI_LAYOUT_BAD_SPEC');
    expect(codeOf(() => build([r('a', { width: 10 })])).path).toBe('nodes.a.layout.width');
    expect(codeOf(() => build([group({ id: 'g', children: [r('a', { safeZone: 'tiktok' })] })])).path).toBe(
      'nodes.a.layout.safeZone',
    );
  });

  it('checks the safe zone against the canvas', () => {
    expect(codeOf(() => build([r('a', { safe: true })], { safeZone: 'reels' })).code).toBe('OMNI_LAYOUT_BAD_SAFE_ZONE');
    expect(() =>
      build([r('a', { safe: true })], { safeZone: { x: 10, y: 10, width: 300, height: 200 } }),
    ).not.toThrow();
  });
});

describe('layout error catalog', () => {
  const SRC = fileURLToPath(new URL('.', import.meta.url));
  const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

  it('documents every code in docs/agents/errors.md', () => {
    for (const code of Object.keys(LAYOUT_ERRORS)) expect(ERRORS_MD, code).toContain(`### ${code}\n`);
  });

  it('lists every code the source raises', () => {
    const used = new Set<string>();
    for (const name of readdirSync(SRC)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
      for (const m of readFileSync(join(SRC, name), 'utf8').matchAll(/'(OMNI_LAYOUT_[A-Z_]+)'/g))
        used.add(m[1] as string);
    }
    expect(used.size).toBeGreaterThanOrEqual(8);
    for (const code of used) expect(Object.keys(LAYOUT_ERRORS)).toContain(code);
  });

  it('carries the catalog hint and a doc anchor', () => {
    const error = layoutError('OMNI_LAYOUT_IN_FLOW', 'x');
    expect(error.hint).toBe(LAYOUT_ERRORS.OMNI_LAYOUT_IN_FLOW.hint);
    expect(error.docAnchor).toBe('docs/agents/errors.md#omni_layout_in_flow');
  });
});
