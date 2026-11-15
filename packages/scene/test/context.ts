/** A stand-alone expression context for tests, built the way core builds one: a fresh rng stream per context. */
import { type ExprContext, OmniError, rng } from '@omni/core';

export type FakeOptions = {
  t?: number;
  frame?: number;
  props?: Record<string, unknown>;
  others?: Record<string, Record<string, unknown>>;
  anchors?: Record<string, [number, number]>;
  theme?: Record<string, unknown>;
  seed?: number;
  node?: string;
  prop?: string;
};

export function fakeContext(options: FakeOptions = {}): ExprContext {
  const t = options.t ?? 1.25;
  const props = Object.freeze({ width: 200, height: 100, ...(options.props ?? {}) });
  const anchors = options.anchors ?? { a0: [1, 1.5] };
  let stream: ReturnType<typeof rng> | undefined;
  return {
    t,
    time: t,
    frame: options.frame ?? Math.round(t * 30),
    fps: 30,
    duration: 4,
    width: 1920,
    height: 1080,
    node: { id: options.node ?? 'n', type: 'rect' },
    props,
    prop: (id, name) => {
      const other = options.others?.[id];
      if (other === undefined) throw new OmniError('OMNI_CORE_UNKNOWN_NODE', `No node "${id}".`);
      if (!Object.hasOwn(other, name)) throw new OmniError('OMNI_CORE_UNKNOWN_PROP', `No prop "${name}".`);
      return other[name];
    },
    anchors: {
      time: (id, edge = 'start') => {
        if (!Object.hasOwn(anchors, id))
          throw new OmniError('OMNI_CORE_UNKNOWN_ANCHOR', `No anchor "${id}" is declared.`);
        const a = anchors[id] as [number, number];
        return edge === 'end' ? a[1] : a[0];
      },
      has: (id) => Object.hasOwn(anchors, id),
      resolve: (ref) => (typeof ref === 'number' ? ref : 0),
    },
    get rng() {
      stream ??= rng(options.seed ?? 7, options.node ?? 'n', options.prop ?? 'x');
      return stream;
    },
    theme: Object.freeze({ accent: '#ff8800', spacing: 8, ...(options.theme ?? {}) }) as never,
  };
}
