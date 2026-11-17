import { describe, expect, it } from 'vitest';
import { composition } from '../builders/composition.ts';
import { node, rect } from '../builders/nodes.ts';
import { OmniError } from '../errors.ts';
import { expr } from '../expr.ts';
import type { RectOp } from '../frame-state.ts';
import { NUMBER, PAINT } from '../props/kinds.ts';
import { createRegistry, type NodeTypeDef, type ThemeTokens } from '../registry.ts';
import { prepare } from './evaluate.ts';

const TOKENS: Record<string, ThemeTokens> = {
  warm: { 'color.accent': '#c96442', 'shape.radius.md': 16 },
  cold: { 'color.accent': '#0088ff', 'shape.radius.md': 2 },
};

/** A registry whose resolver knows two themes, and whose `badge` type takes its fill and radius from the theme. */
function themedRegistry() {
  const registry = createRegistry();
  registry.setThemeResolver((id) => {
    const tokens = TOKENS[id];
    if (tokens === undefined) throw new OmniError('OMNI_THEME_UNKNOWN', `No theme "${id}".`, { path: 'theme.id' });
    return tokens;
  });
  const badge: NodeTypeDef = {
    type: 'badge',
    props: { fill: { type: PAINT, default: '#000000' }, corner: { type: NUMBER, default: 0 } },
    themeDefaults: (theme) => ({ fill: theme['color.accent'] ?? null, corner: theme['shape.radius.md'] ?? 0 }),
    emit: (ctx) => ({
      op: 'rect',
      id: ctx.id,
      matrix: ctx.matrix,
      opacity: ctx.opacity,
      blend: ctx.blend,
      rect: { x: 0, y: 0, width: 10, height: 10 },
      radii: [ctx.props.corner as number, 0, 0, 0],
      fill: ctx.props.fill as RectOp['fill'],
      stroke: null,
    }),
  };
  registry.register(badge);
  return registry;
}

const scene = (registry: ReturnType<typeof createRegistry>, theme?: { id: string }) =>
  composition({
    id: 'themed',
    width: 100,
    height: 100,
    fps: 10,
    duration: 1,
    registry,
    ...(theme === undefined ? {} : { theme }),
    children: [node('badge', { id: 'plain' }), node('badge', { id: 'own', fill: '#ffffff' })],
  });

const op = (ops: readonly { id: string }[], id: string): RectOp => ops.find((o) => o.id === id) as unknown as RectOp;

describe('theme resolution', () => {
  it('resolves theme.id to tokens for expressions (ctx.theme)', () => {
    const registry = themedRegistry();
    const ir = composition({
      id: 'x',
      width: 100,
      height: 100,
      fps: 10,
      duration: 1,
      registry,
      theme: { id: 'warm' },
      children: [rect({ id: 'r', width: 10, height: 10, fill: expr((ctx) => ctx.theme['color.accent']) })],
    });
    const fill = op(prepare(ir, { registry }).evaluate(0).ops, 'r').fill;
    expect(fill).toMatchObject({ type: 'solid' });
    expect(prepare(ir, { registry }).plan.theme).toEqual(TOKENS.warm);
  });

  it('gives expressions an empty ctx.theme when the composition has no theme', () => {
    const registry = themedRegistry();
    expect(prepare(scene(registry), { registry }).plan.theme).toEqual({});
  });

  it('uses explicit tokens before the resolver', () => {
    const registry = themedRegistry();
    const prepared = prepare(scene(registry, { id: 'warm' }), { registry, theme: { 'color.accent': '#00ff00' } });
    expect(prepared.plan.theme).toEqual({ 'color.accent': '#00ff00' });
  });

  it('reports an unknown theme id with its path', () => {
    const registry = themedRegistry();
    try {
      prepare(scene(registry, { id: 'nope' }), { registry });
      expect.unreachable();
    } catch (error) {
      expect((error as OmniError).code).toBe('OMNI_THEME_UNKNOWN');
      expect((error as OmniError).path).toBe('theme.id');
    }
  });

  it('ignores a theme id when no resolver is installed', () => {
    const registry = createRegistry();
    const ir = composition({
      id: 'x',
      width: 10,
      height: 10,
      fps: 10,
      duration: 1,
      theme: { id: 'whatever' },
      registry,
    });
    expect(prepare(ir, { registry }).plan.theme).toEqual({});
  });

  it('hands inline theme tokens to the resolver, and only then', () => {
    const calls: unknown[][] = [];
    const registry = createRegistry();
    registry.setThemeResolver((...args) => {
      calls.push(args);
      return { 'color.accent': '#123456' };
    });
    const inline = { id: 'mine', colors: { bg: '#000000' } };
    const base = { id: 'a', width: 10, height: 10, fps: 10, duration: 1, registry };
    const withTokens = composition({ ...base, theme: { id: 'mine', tokens: inline } });
    const plain = composition({ ...base, theme: { id: 'mine' } });
    calls.length = 0;
    expect(prepare(withTokens, { registry }).plan.theme).toEqual({ 'color.accent': '#123456' });
    expect(calls).toEqual([['mine', inline]]);
    calls.length = 0;
    prepare(plain, { registry });
    expect(calls).toEqual([['mine']]);
  });

  it('rejects inline theme tokens that are not an object', () => {
    const registry = createRegistry();
    const good = composition({ id: 'c', width: 10, height: 10, fps: 10, duration: 1, registry });
    for (const tokens of ['nope', [1], 3]) {
      const bad = { ...good, theme: { id: 'x', tokens } } as unknown as typeof good;
      expect(() => prepare(bad, { registry })).toThrow(/theme\.tokens/);
    }
  });

  it('refuses a second, different resolver', () => {
    const registry = themedRegistry();
    expect(() => registry.setThemeResolver(() => ({}))).toThrow(/already installed/);
  });
});

describe('themed prop defaults', () => {
  it('apply when the composition has a theme and the node leaves the prop out; node props win', () => {
    const registry = themedRegistry();
    const state = prepare(scene(registry, { id: 'warm' }), { registry }).evaluate(0);
    const plain = op(state.ops, 'plain');
    expect(plain.radii[0]).toBe(16);
    expect(plain.fill).toMatchObject({ type: 'solid' });
    const own = op(state.ops, 'own');
    expect(own.radii[0]).toBe(16);
    expect(own.fill).not.toEqual(plain.fill);
  });

  it('change with the theme', () => {
    const registry = themedRegistry();
    const warm = op(prepare(scene(registry, { id: 'warm' }), { registry }).evaluate(0).ops, 'plain');
    const cold = op(prepare(scene(registry, { id: 'cold' }), { registry }).evaluate(0).ops, 'plain');
    expect(warm.radii[0]).toBe(16);
    expect(cold.radii[0]).toBe(2);
    expect(warm.fill).not.toEqual(cold.fill);
  });

  it('are not applied without a theme: the frame is exactly the one the plain defaults give', () => {
    const registry = themedRegistry();
    const plain = op(prepare(scene(registry), { registry }).evaluate(0).ops, 'plain');
    expect(plain.radii[0]).toBe(0);
    const bare = createRegistry();
    const plainBadge: NodeTypeDef = { ...(registry.get('badge')?.def as NodeTypeDef) };
    delete plainBadge.themeDefaults;
    bare.register(plainBadge);
    const same = op(prepare(scene(bare), { registry: bare }).evaluate(0).ops, 'plain');
    expect(JSON.stringify(plain)).toBe(JSON.stringify(same));
  });

  it('reject a prop the type does not have, with its path', () => {
    const registry = createRegistry();
    registry.setThemeResolver(() => ({ x: 1 }));
    registry.register({ type: 'oops', props: {}, themeDefaults: () => ({ missing: 1 }) });
    expect(() =>
      composition({
        id: 'x',
        width: 10,
        height: 10,
        fps: 10,
        duration: 1,
        registry,
        theme: { id: 't' },
        children: [node('oops', { id: 'o' })],
      }),
    ).toThrow(/no prop "missing" to theme/);
  });
});
