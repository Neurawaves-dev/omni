import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type CustomOp,
  composition,
  createRegistry,
  defaultRegistry,
  evaluate,
  type FrameState,
  type NodeSpec,
  node,
  type PropKind,
} from '@omni/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pixels } from '../../test/helpers.ts';
import {
  CustomDrawerRegistry,
  createNodeBackend,
  DRAWN_OP_TYPES,
  LEAF_DRAWERS,
  type NodeRasterBackend,
  OP_HANDLERS,
} from '../index.ts';

const FRAME_STATE = fileURLToPath(new URL('../../../core/src/frame-state.ts', import.meta.url));

/** Every `op: '...'` literal in core's FrameState types. */
function opTypesInFrameState(): string[] {
  const source = readFileSync(FRAME_STATE, 'utf8');
  return [...new Set([...source.matchAll(/\bop:\s*'([a-z-]+)'/g)].map((m) => m[1] as string))].sort();
}

/** A value that makes a node of each prop kind draw something. */
function visibleValue(name: string, kind: PropKind, fallback: unknown): unknown {
  if (name === 'asset') return 'img';
  if (name === 'd') return 'M0 0 L40 0 L40 40 Z';
  if (name === 'fill' || name === 'stroke') return '#ff0000';
  if (name === 'width' || name === 'height') return 40;
  if (name === 'clip') return { shape: 'rect', x: -20, y: -20, width: 40, height: 40 };
  if (name === 'opacity') return 0.5;
  if (kind.kind === 'enum' && name === 'blend') return 'multiply';
  return fallback;
}

let backend: NodeRasterBackend;
beforeAll(async () => {
  backend = await createNodeBackend();
});
afterAll(() => backend.dispose());

describe('drawer coverage', () => {
  it('has a drawer for every op type FrameState defines', () => {
    const declared = opTypesInFrameState();
    expect(declared.length).toBeGreaterThanOrEqual(7);
    for (const op of declared) expect(DRAWN_OP_TYPES, `op type "${op}" has no drawer in OP_HANDLERS`).toContain(op);
    expect(Object.keys(OP_HANDLERS).sort()).toEqual(declared);
    expect(Object.keys(LEAF_DRAWERS).sort()).toEqual(declared.filter((op) => op !== 'begin' && op !== 'end'));
  });

  it('draws every op that every registered node type emits', async () => {
    const seen = new Set<string>();
    for (const type of defaultRegistry.types()) {
      const def = defaultRegistry.require(type);
      const props: Record<string, unknown> = {};
      for (const [name, prop] of Object.entries(def.props)) {
        const value = visibleValue(name, prop.type, prop.default);
        if (value !== prop.default) props[name] = value;
      }
      const child: NodeSpec = node('rect', { width: 10, height: 10, fill: '#00ff00' });
      const ir = composition({
        id: `cover-${type}`,
        width: 64,
        height: 64,
        fps: 30,
        duration: 1,
        assets: { img: { kind: 'image', src: 'img.png', width: 2, height: 2 } },
        children: [node(type, { x: 32, y: 32, ...props, children: [child] })],
      });
      const state: FrameState = evaluate(ir, 0);
      for (const op of state.ops) {
        seen.add(op.op);
        expect(DRAWN_OP_TYPES, `node type "${type}" emits op "${op.op}" with no drawer`).toContain(op.op);
      }
      if (!backend.images.has('img')) {
        const ck = backend.ck;
        const img = ck.MakeImage(
          {
            width: 2,
            height: 2,
            colorType: ck.ColorType.RGBA_8888,
            alphaType: ck.AlphaType.Unpremul,
            colorSpace: ck.ColorSpace.SRGB,
          },
          new Uint8Array(16).fill(255),
          8,
        );
        backend.images.adopt('img', 'img.png', img as NonNullable<typeof img>);
      }
      const surface = backend.createSurface(64, 64);
      try {
        expect(() => backend.draw(state, surface)).not.toThrow();
      } finally {
        backend.disposeSurface(surface);
      }
    }
    for (const op of ['begin', 'end', 'rect', 'ellipse', 'path', 'image']) expect(seen).toContain(op);
  });
});

describe('custom ops', () => {
  const customState = (kind: string): FrameState => ({
    t: 0,
    frame: 0,
    width: 20,
    height: 20,
    ops: [
      {
        op: 'custom',
        kind,
        id: 'thing',
        matrix: [1, 0, 0, 1, 10, 10],
        opacity: 1,
        blend: 'normal',
        data: { size: 6 },
      } satisfies CustomOp,
    ],
  });

  it('fails with OMNI_RENDER_NO_DRAWER for a kind nobody registered', () => {
    const surface = backend.createSurface(20, 20);
    try {
      expect(() => backend.draw(customState('chart.nothing'), surface)).toThrowError(
        expect.objectContaining({ code: 'OMNI_RENDER_NO_DRAWER' }),
      );
    } finally {
      backend.disposeSurface(surface);
    }
  });

  it('fails with OMNI_RENDER_NO_DRAWER for an op type FrameState does not define', () => {
    const surface = backend.createSurface(20, 20);
    const state = { ...customState('x'), ops: [{ op: 'blur', id: 'b' } as unknown as CustomOp] };
    try {
      expect(() => backend.draw(state, surface)).toThrowError(
        expect.objectContaining({ code: 'OMNI_RENDER_NO_DRAWER' }),
      );
    } finally {
      backend.disposeSurface(surface);
    }
  });

  it('draws registered kinds in the op’s local space, with the layer applying opacity', async () => {
    const custom = new CustomDrawerRegistry();
    custom.register({
      kind: 'test.square',
      draw: (env, op, style) => {
        const size = (op.data as { size: number }).size;
        const paint = env.paints.fill;
        paint.setStyle(env.ck.PaintStyle.Fill);
        paint.setShader(null);
        paint.setColor(env.ck.Color4f(1, 0, 0, style.alpha));
        env.canvas.drawRect(Float32Array.of(-size, -size, size, size), paint);
      },
      bounds: (op) => {
        const size = (op.data as { size: number }).size;
        return { x: -size, y: -size, width: 2 * size, height: 2 * size };
      },
    });
    const own = await createNodeBackend({ custom });
    const surface = own.createSurface(20, 20);
    try {
      own.draw(customState('test.square'), surface);
      let p = pixels(own.readPixels(surface), 20, 20);
      expect(p.at(10, 10)).toEqual([255, 0, 0, 255]);
      expect(p.at(1, 1)).toEqual([0, 0, 0, 0]);
      const faded = customState('test.square');
      (faded.ops[0] as CustomOp).opacity = 0.5;
      own.draw(faded, surface);
      p = pixels(own.readPixels(surface), 20, 20);
      expect(p.at(10, 10)[3]).toBe(128);
    } finally {
      own.dispose();
    }
  });

  it('lets packages register node types that emit custom ops', () => {
    const registry = createRegistry();
    registry.register({
      type: 'test.dot',
      props: {},
      emit: (ctx) => ({
        op: 'custom',
        kind: 'test.dot',
        id: ctx.id,
        matrix: ctx.matrix,
        opacity: ctx.opacity,
        blend: ctx.blend,
        data: {},
      }),
    });
    const ir = composition({
      id: 'dot',
      width: 8,
      height: 8,
      fps: 30,
      duration: 1,
      registry,
      children: [node('test.dot')],
    });
    const state = evaluate(ir, 0, { registry });
    expect(state.ops.map((op) => op.op)).toEqual(['custom']);
  });
});
