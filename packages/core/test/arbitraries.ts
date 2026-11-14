/** fast-check generators for random, valid compositions built with the TS builders. */
import fc from 'fast-check';
import {
  type Anchor,
  type Composition,
  composition,
  type DriverSamples,
  EASING_NAMES,
  type Easing,
  type ExprContext,
  expr,
  keyframes,
  type NodeSpec,
  node,
  type Prop,
  spring,
  type TimeOp,
  type TimeRef,
  tween,
} from '../src/index.ts';

const ANCHOR_IDS = ['a0', 'a1', 'a2'];
const num = (min: number, max: number) => fc.double({ min, max, noNaN: true, noDefaultInfinity: true });
const time = num(0, 4);
const hex = fc
  .tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }))
  .map(([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`);

const easing: fc.Arbitrary<Easing> = fc.oneof(
  fc.constantFrom(...EASING_NAMES),
  fc
    .tuple(num(0, 1), num(-1, 2), num(0, 1), num(-1, 2))
    .map(([a, b, c, d]): Easing => ({ name: 'cubic-bezier', points: [a, b, c, d] })),
  fc.record({ name: fc.constant('steps' as const), count: fc.integer({ min: 1, max: 8 }) }),
);

const timeRef = (anchors: boolean): fc.Arbitrary<TimeRef> =>
  anchors
    ? fc.oneof(
        time,
        fc.record({
          anchor: fc.constantFrom(...ANCHOR_IDS),
          offset: num(-0.5, 0.5),
          edge: fc.constantFrom('start', 'end'),
        }),
      )
    : time;

type Kind = 'number' | 'unit' | 'size' | 'paint' | 'bool' | 'radius' | 'dash' | 'clip';

const constant: Record<Kind, fc.Arbitrary<unknown>> = {
  number: num(-500, 500),
  unit: fc.oneof({ arbitrary: num(0.3, 1), weight: 4 }, { arbitrary: num(0, 1), weight: 1 }),
  size: num(0, 400),
  paint: fc.oneof(
    { arbitrary: hex, weight: 4 },
    { arbitrary: fc.constant(null), weight: 1 },
    {
      weight: 2,
      arbitrary: fc.record({
        type: fc.constant('linear'),
        from: fc.tuple(num(-100, 0), num(-100, 0)),
        to: fc.tuple(num(0, 100), num(0, 100)),
        stops: fc.tuple(hex, hex).map(([a, b]) => [
          { offset: 0, color: a },
          { offset: 1, color: b },
        ]),
      }),
    },
  ),
  bool: fc.oneof({ arbitrary: fc.constant(true), weight: 4 }, { arbitrary: fc.boolean(), weight: 1 }),
  radius: fc.oneof(num(0, 50), fc.tuple(num(0, 50), num(0, 50), num(0, 50), num(0, 50))),
  dash: fc.oneof(fc.constant([]), fc.array(num(0, 20), { minLength: 1, maxLength: 4 })),
  clip: fc.oneof(
    fc.constant(null),
    fc.record({
      shape: fc.constant('rect'),
      x: num(-100, 0),
      y: num(-100, 0),
      width: num(0, 200),
      height: num(0, 200),
    }),
    fc.record({
      shape: fc.constant('ellipse'),
      x: num(-100, 0),
      y: num(-100, 0),
      width: num(0, 200),
      height: num(0, 200),
    }),
  ),
};

// Pure expressions per kind. They read time, anchors, rng, theme and (for height) the node's own width.
const EXPRS: Partial<Record<Kind, ((ctx: ExprContext) => unknown)[]>> = {
  number: [
    (ctx) => ctx.t * 10,
    (ctx) => Math.sin(ctx.t * 3) * 50,
    (ctx) => ctx.rng.range(-100, 100),
    (ctx) => ctx.rng.fork(ctx.frame).next() * 20,
    (ctx) => (ctx.anchors.has('a0') ? ctx.anchors.time('a0') : 0) + ctx.time,
    (ctx) => (typeof ctx.theme.spacing === 'number' ? ctx.theme.spacing : 8) * ctx.frame,
  ],
  unit: [(ctx) => 0.5 + 0.5 * Math.sin(ctx.t), (ctx) => ctx.rng.next()],
  size: [(ctx) => 50 + ctx.t * 20, (ctx) => ctx.rng.int(0, 300)],
  paint: [(ctx) => (ctx.t < 1 ? '#ff0000' : '#00ff88'), (ctx) => ctx.rng.pick(['#123456', '#abcdef', null])],
  bool: [(ctx) => ctx.frame % 2 === 0],
};

const DRIVER_SOURCE: Record<Kind, string> = {
  number: 'num',
  unit: 'num',
  size: 'num',
  radius: 'num',
  bool: 'flag',
  paint: 'none',
  dash: 'none',
  clip: 'none',
};

function animated(kind: Kind, anchors: boolean): fc.Arbitrary<Prop> {
  const value = constant[kind];
  const options: fc.Arbitrary<Prop>[] = [
    value as fc.Arbitrary<Prop>,
    fc
      .array(fc.tuple(timeRef(anchors), value, fc.option(easing, { nil: undefined })), { minLength: 1, maxLength: 4 })
      .map((frames) =>
        keyframes(frames.map(([at, v, e]) => (e === undefined ? [at, v as never] : [at, v as never, e]))),
      ),
    fc
      .tuple(value, value, timeRef(anchors), num(0, 2), easing)
      .map(([from, to, start, duration, e]) => tween(from as never, to as never, { start, duration, easing: e })),
    fc
      .tuple(value, value, timeRef(anchors), num(10, 400), num(0.5, 40), num(0.5, 3), num(-5, 5))
      .map(([from, to, start, stiffness, damping, mass, velocity]) =>
        spring(from as never, to as never, { start, stiffness, damping, mass, velocity }),
      ),
    value.map((fallback) => ({ kind: 'driver' as const, source: DRIVER_SOURCE[kind], default: fallback as never })),
  ];
  const exprs = EXPRS[kind];
  if (exprs !== undefined) options.push(fc.constantFrom(...exprs).map((fn) => expr(fn)));
  return fc.oneof(...options);
}

const COMMON: Record<string, Kind> = {
  x: 'number',
  y: 'number',
  rotation: 'number',
  scale: 'number',
  skewX: 'number',
  originX: 'number',
  opacity: 'unit',
  visible: 'bool',
  zIndex: 'number',
};
const SHAPE: Record<string, Kind> = {
  width: 'size',
  height: 'size',
  fill: 'paint',
  stroke: 'paint',
  strokeWidth: 'size',
  dash: 'dash',
  trimEnd: 'unit',
};
const PROPS_BY_TYPE: Record<string, Record<string, Kind>> = {
  group: { ...COMMON, clip: 'clip' },
  rect: { ...COMMON, ...SHAPE, radius: 'radius' },
  ellipse: { ...COMMON, ...SHAPE },
  path: { ...COMMON, fill: 'paint', stroke: 'paint', strokeWidth: 'size' },
  image: { ...COMMON, width: 'size', height: 'size' },
};

function propsFor(type: string, anchors: boolean): fc.Arbitrary<Record<string, unknown>> {
  const table = PROPS_BY_TYPE[type] ?? COMMON;
  const record = Object.fromEntries(Object.entries(table).map(([name, kind]) => [name, animated(kind, anchors)]));
  const base = fc.record(record, { requiredKeys: [] });
  const extra: Record<string, fc.Arbitrary<unknown>> = {};
  if (type === 'path') extra.d = fc.constantFrom('M0 0 L100 0 L100 100 Z', 'M-50 0 A50 50 0 1 0 50 0', '');
  if (type === 'image') {
    extra.asset = fc.constant('img');
    extra.fit = fc.constantFrom('fill', 'contain', 'cover', 'none');
  }
  if (type === 'rect' || type === 'ellipse') {
    // An expression that reads the node's own width; width itself never reads height, so no cycles.
    extra.height = fc.oneof(
      animated('size', anchors),
      fc.constant(expr((ctx: ExprContext) => (ctx.props.width as number) / 2)),
    );
  }
  return fc
    .tuple(base, fc.record(extra, { requiredKeys: Object.keys(extra).filter((k) => k !== 'height') }))
    .map(([a, b]) => ({ ...a, ...b }));
}

const timeOp = (anchors: boolean): fc.Arbitrary<TimeOp> =>
  fc.oneof(
    timeRef(anchors).map((by): TimeOp => ({ op: 'shift', by })),
    num(-3, 3).map((rate): TimeOp => ({ op: 'rate', rate })),
    fc
      .tuple(
        num(0.25, 3),
        fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
        fc.constantFrom('repeat', 'pingpong'),
      )
      .map(
        ([period, count, mode]): TimeOp => ({ op: 'loop', period, mode, ...(count === undefined ? {} : { count }) }),
      ),
    fc.tuple(num(0, 3), num(0, 2)).map(([at, duration]): TimeOp => ({ op: 'hold', at, duration })),
    fc
      .array(fc.record({ at: num(-1, 5), speed: num(-2, 4) }), { minLength: 1, maxLength: 3 })
      .map((points): TimeOp => ({ op: 'ramp', points })),
    fc
      .array(fc.tuple(timeRef(anchors), num(-2, 6), fc.option(easing, { nil: undefined })), {
        minLength: 1,
        maxLength: 3,
      })
      .map(
        (frames): TimeOp => ({
          op: 'remap',
          frames: keyframes(frames.map(([at, v, e]) => (e === undefined ? [at, v] : [at, v, e]))).frames,
        }),
      ),
  );

const TYPES = ['group', 'rect', 'ellipse', 'path', 'image'];

function spec(depth: number, anchors: boolean): fc.Arbitrary<NodeSpec> {
  const children = depth <= 0 ? fc.constant([]) : fc.array(spec(depth - 1, anchors), { maxLength: 3 });
  const window = fc.oneof(
    fc.tuple(num(-1, 2), num(0.5, 5)).map(([start, length]): [TimeRef, TimeRef] => [start, start + length]),
    fc.tuple(timeRef(anchors), timeRef(anchors)),
  );
  return fc
    .tuple(
      fc.constantFrom(...TYPES),
      fc.option(fc.array(timeOp(anchors), { maxLength: 2 }), { nil: undefined }),
      fc.option(window, { nil: undefined, freq: 3 }),
      fc.boolean(),
    )
    .chain(([type, time, window, named]) =>
      fc
        .tuple(
          propsFor(type, anchors),
          children,
          named ? fc.uuid().map((u) => `n${u.slice(0, 8)}`) : fc.constant(undefined),
        )
        .map(([props, kids, id]) =>
          node(type, {
            ...props,
            children: kids,
            ...(id === undefined ? {} : { id }),
            ...(time === undefined ? {} : { time }),
            ...(window === undefined ? {} : { window: window as [TimeRef, TimeRef] }),
          }),
        ),
    );
}

function dedupeIds(specs: NodeSpec, seen = new Set<string>()): NodeSpec {
  const id = specs.id !== undefined && !seen.has(specs.id) ? specs.id : undefined;
  if (id !== undefined) seen.add(id);
  const { id: _drop, ...rest } = specs;
  return { ...rest, ...(id === undefined ? {} : { id }), children: specs.children.map((c) => dedupeIds(c, seen)) };
}

export type Scenario = { ir: Composition; drivers: Record<string, DriverSamples> };

/** A random valid composition, with anchors, an image asset and driver samples. */
export function arbComposition(options: { depth?: number; anchors?: boolean } = {}): fc.Arbitrary<Scenario> {
  const anchors = options.anchors ?? true;
  const anchorList = fc
    .tuple(
      ...ANCHOR_IDS.map(() =>
        fc.tuple(num(0, 4), num(0, 1), fc.constantFrom<Anchor['kind']>('word', 'beat', 'marker', 'event')),
      ),
    )
    .map((entries) =>
      Object.fromEntries(
        entries.map(([t, d, kind], i) => [ANCHOR_IDS[i] as string, { kind, ref: `r${i}`, time: t, end: t + d }]),
      ),
    );
  const samples = fc.array(fc.tuple(num(0, 5), num(-200, 200)), { maxLength: 4 }).map((pairs): DriverSamples => {
    const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
    return { times: sorted.map((p) => p[0]), values: sorted.map((p) => p[1]) };
  });
  return fc
    .tuple(
      fc.array(spec(options.depth ?? 2, anchors), { minLength: 1, maxLength: 4 }),
      anchorList,
      fc.integer({ min: 0, max: 0xffffffff }),
      fc.constantFrom(24, 30, 60),
      fc.tuple(samples, samples),
    )
    .map(([children, anchorMap, seed, fps, [num, flag]]) => {
      const root = dedupeIds(node('group', { id: 'root', children }));
      const ir = composition({
        id: 'random',
        width: 640,
        height: 360,
        fps,
        duration: 4,
        seed,
        anchors: anchorMap,
        assets: { img: { kind: 'image', src: 'assets/img.png', width: 320, height: 200 } },
        root,
      });
      // "num" streams feed numeric props and "flag" streams feed booleans; other drivers hold their default.
      return { ir, drivers: { num, flag: { times: flag.times, values: flag.values.map((v) => (v as number) > 0) } } };
    });
}
