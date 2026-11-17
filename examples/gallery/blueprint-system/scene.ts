/**
 * Blueprint system (T34b): a system diagram in the blueprint theme. The sheet
 * border, nine boxes and eight arrows draw on in the order data flows; a
 * title block and a legend complete the sheet; then a scan line wipes across
 * and a mask reveal shows the path one order takes in yellow, with the time
 * of each hop; a note totals them and one marker travels the path. The
 * services, the numbers and the system are invented.
 *
 * Boxes and arrows sit on a 20 px grid so lines meet exactly. Every color,
 * font, easing, duration and the stagger comes from the theme's tokens; the
 * scene has no expressions and prints as JSON. The theme's grain (0.04) is
 * left out: at 1% amplitude it would add 0.9 s a frame for no visible gain.
 *
 * 20 s at 1080p30.
 * Render: pnpm omni render examples/gallery/blueprint-system/scene.ts -o out/gallery/blueprint-system.mp4 --workers 1
 */
import { composition, type Easing, group, keyframes, type NodeSpec, path, rect, tween } from '@omni/core';
import { row } from '@omni/layout';
import { text } from '@omni/text';
import { getTheme, tokensOf } from '@omni/themes';
import { mask } from '@omni/vector';

const T = tokensOf(getTheme('blueprint'));
const C = {
  bg: T['color.bg'] as string,
  surface: T['color.surface'] as string,
  ink: T['color.ink'] as string,
  muted: T['color.muted'] as string,
  cyan: T['color.accent'] as string,
  yellow: T['color.accent2'] as string,
  grid: T['color.grid'] as string,
};
const ENTER = T['motion.easing.enter'] as Easing;
const MOVE = T['motion.easing.move'] as Easing;
const DUR = {
  fast: T['motion.duration.fast'] as number,
  base: T['motion.duration.base'] as number,
  slow: T['motion.duration.slow'] as number,
};
const STAGGER = T['motion.stagger'] as number;
const DASH = T['shape.dash'] as number[];
const STROKE = {
  thin: T['shape.stroke.thin'] as number,
  regular: T['shape.stroke.regular'] as number,
  bold: T['shape.stroke.bold'] as number,
};

const W = 1920;
const H = 1080;
const END = 20;

const withAlpha = (hex: string, a: number): string =>
  `${hex}${Math.round(a * 255)
    .toString(16)
    .padStart(2, '0')}`;
const fade = (start: number, duration: number = DUR.fast, to = 1) => tween(0, to, { start, duration, easing: ENTER });

// ----------------------------------------------------------------------------
// The system: nine services on a 360 x 240 grid of box centers, and the arrows between them
// ----------------------------------------------------------------------------
export const COLS = [240, 600, 960, 1320, 1680];
export const ROWS = [320, 560, 800];
export const BOX_W = 240;
export const BOX_H = 120;

type Service = { id: string; name: string; sub: string; col: number; row: number; wave: number };
export const SERVICES: Service[] = [
  { id: 'client', name: 'CLIENT', sub: 'web and mobile', col: 0, row: 1, wave: 0 },
  { id: 'gateway', name: 'EDGE GATEWAY', sub: 'tls, rate limits', col: 1, row: 1, wave: 1 },
  { id: 'auth', name: 'AUTH SERVICE', sub: 'token checks', col: 2, row: 0, wave: 2 },
  { id: 'orders', name: 'ORDERS API', sub: 'validates, prices', col: 2, row: 1, wave: 2 },
  { id: 'cache', name: 'CACHE', sub: 'hot carts', col: 2, row: 2, wave: 3 },
  { id: 'queue', name: 'EVENT QUEUE', sub: 'at-least-once', col: 3, row: 1, wave: 3 },
  { id: 'worker', name: 'FULFIL WORKER', sub: 'packs, ships', col: 4, row: 1, wave: 4 },
  { id: 'notify', name: 'NOTIFIER', sub: 'email and push', col: 4, row: 0, wave: 5 },
  { id: 'db', name: 'ORDERS DB', sub: 'primary + replica', col: 4, row: 2, wave: 5 },
];
const svc = (id: string): Service => SERVICES.find((s) => s.id === id) as Service;
const cx = (s: Service): number => COLS[s.col] as number;
const cy = (s: Service): number => ROWS[s.row] as number;

export type Arrow = {
  id: string;
  /** Points of the line, edge to edge. */
  points: [number, number][];
  /** The wave of the service the arrow leads to. */
  wave: number;
  async: boolean;
  /** A second head at the start. */
  both?: boolean;
};
export const ARROWS: Arrow[] = [
  {
    id: 'client-gateway',
    points: [
      [360, 560],
      [480, 560],
    ],
    wave: 1,
    async: false,
  },
  {
    id: 'gateway-orders',
    points: [
      [720, 560],
      [840, 560],
    ],
    wave: 2,
    async: false,
  },
  {
    id: 'gateway-auth',
    points: [
      [600, 500],
      [600, 320],
      [840, 320],
    ],
    wave: 2,
    async: false,
  },
  {
    id: 'orders-cache',
    points: [
      [960, 620],
      [960, 740],
    ],
    wave: 3,
    async: false,
    both: true,
  },
  {
    id: 'orders-queue',
    points: [
      [1080, 560],
      [1200, 560],
    ],
    wave: 3,
    async: true,
  },
  {
    id: 'queue-worker',
    points: [
      [1440, 560],
      [1560, 560],
    ],
    wave: 4,
    async: true,
  },
  {
    id: 'worker-notify',
    points: [
      [1680, 500],
      [1680, 380],
    ],
    wave: 5,
    async: true,
  },
  {
    id: 'worker-db',
    points: [
      [1680, 620],
      [1680, 740],
    ],
    wave: 5,
    async: false,
  },
];

/** The path one order takes, and what each hop costs in milliseconds (they total 118). */
export const ROUTE = ['client', 'gateway', 'orders', 'queue', 'worker', 'db'];
export const HOPS: { arrow: string; ms: number; label: [number, number]; anchorX: number }[] = [
  { arrow: 'client-gateway', ms: 24, label: [420, 530], anchorX: 0.5 },
  { arrow: 'gateway-orders', ms: 6, label: [780, 530], anchorX: 0.5 },
  { arrow: 'orders-queue', ms: 9, label: [1140, 530], anchorX: 0.5 },
  { arrow: 'queue-worker', ms: 31, label: [1500, 530], anchorX: 0.5 },
  { arrow: 'worker-db', ms: 48, label: [1704, 680], anchorX: 0 },
];
export const TOTAL_MS = HOPS.reduce((n, h) => n + h.ms, 0);

// ----------------------------------------------------------------------------
// The timeline, in seconds
// ----------------------------------------------------------------------------
const TL = {
  border: 0.2,
  kicker: 0.45,
  heading: 0.7,
  waves: 1.9,
  wave: 0.85,
  block: 7.8,
  legend: 8.3,
  scan: 9.8,
  scanDur: 4,
  note: 14.0,
  packet: 14.6,
};
const waveAt = (w: number): number => TL.waves + w * TL.wave;
const SCAN_FROM = -60;
const SCAN_TO = 2000;
const PACKET_SPEED = 525; // px per second
const lineLength = (pts: [number, number][]): number =>
  pts
    .slice(1)
    .reduce(
      (n, p, i) => n + Math.hypot(p[0] - (pts[i] as [number, number])[0], p[1] - (pts[i] as [number, number])[1]),
      0,
    );

// ----------------------------------------------------------------------------
// Drawing pieces
// ----------------------------------------------------------------------------
const toPath = (pts: [number, number][]): string =>
  pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ');
const angleOf = (a: [number, number], b: [number, number]): number =>
  (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

/** An open arrowhead at `at`, pointing along `deg`, drawn on after `start`. */
function head(id: string, at: [number, number], deg: number, start: number, color: string, width: number): NodeSpec {
  return path({
    id,
    d: 'M -14 -8 L 0 0 L -14 8',
    x: at[0],
    y: at[1],
    rotation: deg,
    fill: null,
    stroke: color,
    strokeWidth: width,
    strokeJoin: 'miter',
    strokeCap: 'butt',
    dash: [],
    trimEnd: tween(0, 1, { start, duration: DUR.fast, easing: ENTER }),
  });
}

function arrowNodes(a: Arrow, start: number): NodeSpec[] {
  const pts = a.points;
  const last = pts[pts.length - 1] as [number, number];
  const lastDeg = angleOf(pts[pts.length - 2] as [number, number], last);
  const color = a.async ? C.cyan : C.ink;
  const length = lineLength(pts);
  const duration = Math.max(DUR.fast, length / 420 + 0.05);
  const nodes: NodeSpec[] = [
    path({
      id: `arrow-${a.id}`,
      d: toPath(pts),
      fill: null,
      stroke: color,
      strokeWidth: STROKE.regular,
      strokeCap: 'butt',
      strokeJoin: 'miter',
      dash: a.async ? DASH : [],
      trimEnd: tween(0, 1, { start, duration, easing: ENTER }),
    }),
    head(`head-${a.id}`, last, lastDeg, start + duration - 0.05, color, STROKE.regular),
  ];
  if (a.both) {
    const first = pts[0] as [number, number];
    nodes.push(
      head(
        `tail-${a.id}`,
        first,
        angleOf(pts[1] as [number, number], first),
        start + duration - 0.05,
        color,
        STROKE.regular,
      ),
    );
  }
  return nodes;
}

function boxNode(s: Service, start: number): NodeSpec {
  return group({
    id: `box-${s.id}`,
    x: cx(s),
    y: cy(s),
    children: [
      rect({ id: `${s.id}-fill`, width: BOX_W, height: BOX_H, fill: C.bg, opacity: fade(start, 0.1) }),
      rect({
        id: `${s.id}-outline`,
        width: BOX_W,
        height: BOX_H,
        fill: null,
        stroke: C.ink,
        strokeWidth: STROKE.regular,
        dash: [],
        trimEnd: tween(0, 1, { start, duration: DUR.base, easing: ENTER }),
      }),
      text({
        id: `${s.id}-name`,
        text: s.name,
        style: 'code',
        size: 24,
        weight: 700,
        fill: C.ink,
        anchorX: 0,
        x: -BOX_W / 2 + 18,
        y: -16,
        opacity: fade(start + DUR.base - 0.1),
      }),
      text({
        id: `${s.id}-sub`,
        text: s.sub,
        style: 'body',
        size: 20,
        fill: C.muted,
        anchorX: 0,
        x: -BOX_W / 2 + 18,
        y: 20,
        opacity: fade(start + DUR.base),
      }),
      text({
        id: `${s.id}-ref`,
        text: String(SERVICES.indexOf(s) + 1).padStart(2, '0'),
        style: 'label',
        size: 16,
        fill: C.cyan,
        anchorX: 1,
        x: BOX_W / 2 - 14,
        y: -BOX_H / 2 + 20,
        opacity: fade(start + DUR.base),
      }),
    ],
  });
}

/** Structure: boxes and arrows, wave by wave. */
function structure(): NodeSpec[] {
  const nodes: NodeSpec[] = [];
  for (let w = 0; w <= 5; w++) {
    const t = waveAt(w);
    ARROWS.filter((a) => a.wave === w).forEach((a, i) => {
      nodes.push(...arrowNodes(a, t + i * STAGGER));
    });
    SERVICES.filter((s) => s.wave === w).forEach((s, i) => {
      nodes.push(boxNode(s, t + (w === 0 ? 0 : 0.35) + i * STAGGER));
    });
  }
  return nodes;
}

/** The traced path: yellow boxes, thick arrows and the hop times, revealed by a moving matte. */
function trace(): NodeSpec {
  const nodes: NodeSpec[] = [];
  for (const id of ROUTE) {
    const s = svc(id);
    const at = packetPassesAt(id);
    nodes.push(
      rect({
        id: `trace-box-${id}`,
        x: cx(s),
        y: cy(s),
        width: BOX_W,
        height: BOX_H,
        fill: withAlpha(C.yellow, 0.14),
        stroke: C.yellow,
        strokeWidth: STROKE.bold,
        dash: [],
        scale: keyframes([
          [0, 1],
          [at, 1],
          [at + 0.12, 1.06, ENTER],
          [at + 0.5, 1, MOVE],
        ]),
      }),
    );
  }
  for (const hop of HOPS) {
    const a = ARROWS.find((x) => x.id === hop.arrow) as Arrow;
    const pts = a.points;
    const last = pts[pts.length - 1] as [number, number];
    nodes.push(
      path({
        id: `trace-${a.id}`,
        d: toPath(pts),
        fill: null,
        stroke: C.yellow,
        strokeWidth: STROKE.bold,
        strokeCap: 'butt',
        strokeJoin: 'miter',
        dash: [],
      }),
      head(
        `trace-head-${a.id}`,
        last,
        angleOf(pts[pts.length - 2] as [number, number], last),
        0,
        C.yellow,
        STROKE.bold,
      ),
      text({
        id: `trace-ms-${a.id}`,
        text: `${hop.ms} ms`,
        style: 'code',
        size: 24,
        weight: 700,
        fill: C.yellow,
        anchorX: hop.anchorX,
        x: hop.label[0],
        y: hop.label[1],
      }),
    );
  }
  const matte = rect({
    id: 'trace-matte',
    x: tween(SCAN_FROM - 1300, SCAN_TO - 1300, { start: TL.scan, duration: TL.scanDur, easing: 'linear' }),
    y: H / 2,
    width: 2600,
    height: 1400,
    fill: '#ffffff',
  });
  return mask(group({ id: 'trace', children: nodes }), matte, {
    id: 'trace-reveal',
    feather: 26,
    window: [TL.scan - 0.1, END],
  });
}

/** The scan line rides the edge of the matte. */
function scanLine(): NodeSpec {
  return path({
    id: 'scan-line',
    d: `M 0 0 V ${H}`,
    stroke: C.cyan,
    strokeWidth: STROKE.thin,
    dash: DASH,
    x: tween(SCAN_FROM, SCAN_TO, { start: TL.scan, duration: TL.scanDur, easing: 'linear' }),
    opacity: keyframes([
      [0, 0],
      [TL.scan, 0],
      [TL.scan + 0.2, 1, ENTER],
      [TL.scan + TL.scanDur - 0.2, 1],
      [TL.scan + TL.scanDur, 0, MOVE],
    ]),
  });
}

/** Seconds at which the marker is at the center of a route box. */
function packetPassesAt(id: string): number {
  const first = svc(ROUTE[0] as string);
  const s = svc(id);
  const dist = Math.abs(cx(s) - cx(first)) + Math.abs(cy(s) - cy(first));
  return TL.packet + dist / PACKET_SPEED;
}

function packet(): NodeSpec {
  const t0 = TL.packet;
  const horizontal = (cx(svc('worker')) - cx(svc('client'))) / PACKET_SPEED;
  const vertical = (cy(svc('db')) - cy(svc('worker'))) / PACKET_SPEED;
  return rect({
    id: 'packet',
    width: 20,
    height: 20,
    rotation: 45,
    fill: C.yellow,
    stroke: C.bg,
    strokeWidth: 3,
    dash: [],
    x: keyframes([
      [t0, cx(svc('client'))],
      [t0 + horizontal, cx(svc('worker')), 'linear'],
    ]),
    y: keyframes([
      [t0, cy(svc('client'))],
      [t0 + horizontal, cy(svc('worker')), 'linear'],
      [t0 + horizontal + vertical, cy(svc('db')), 'linear'],
    ]),
    opacity: keyframes([
      [0, 0],
      [t0 - 0.01, 0],
      [t0, 1],
      [t0 + horizontal + vertical, 1],
      [t0 + horizontal + vertical + 0.4, 0, MOVE],
    ]),
  });
}

/** The note that totals the hops, with a leader up to the queue. */
function note(): NodeSpec[] {
  const x = cx(svc('queue'));
  const y = cy(svc('cache'));
  const t = TL.note;
  return [
    path({
      id: 'note-leader',
      d: `M ${x} ${y - 50} V ${cy(svc('queue')) + BOX_H / 2 + 8}`,
      stroke: C.yellow,
      strokeWidth: STROKE.regular,
      dash: DASH,
      trimEnd: tween(0, 1, { start: t, duration: DUR.base, easing: ENTER }),
    }),
    rect({ id: 'note-fill', x, y, width: BOX_W, height: 100, fill: C.bg, opacity: fade(t + 0.3, 0.1) }),
    rect({
      id: 'note-outline',
      x,
      y,
      width: BOX_W,
      height: 100,
      fill: null,
      stroke: C.yellow,
      strokeWidth: STROKE.regular,
      dash: DASH,
      trimEnd: tween(0, 1, { start: t + 0.3, duration: DUR.base, easing: ENTER }),
    }),
    text({
      id: 'note-total',
      text: `${TOTAL_MS} ms`,
      style: 'title',
      fill: C.yellow,
      x,
      y: y - 14,
      opacity: fade(t + 0.7),
    }),
    text({
      id: 'note-caption',
      text: 'client to database, p95',
      style: 'body',
      size: 18,
      fill: C.ink,
      x,
      y: y + 26,
      opacity: fade(t + 0.8),
    }),
  ];
}

// ----------------------------------------------------------------------------
// The sheet: grid, border, heading, title block and legend
// ----------------------------------------------------------------------------
function sheetGrid(): NodeSpec {
  let minor = '';
  let major = '';
  for (let x = 0; x <= W; x += 40) {
    if (x % 200 === 0) major += `M${x} 0V${H}`;
    else minor += `M${x} 0V${H}`;
  }
  for (let y = 0; y <= H; y += 40) {
    if (y % 200 === 0) major += `M0 ${y}H${W}`;
    else minor += `M0 ${y}H${W}`;
  }
  return group({
    id: 'grid',
    opacity: tween(0, 1, { start: 0, duration: DUR.slow, easing: ENTER }),
    children: [
      path({ id: 'grid-minor', d: minor, fill: null, stroke: withAlpha(C.grid, 0.55), strokeWidth: 1, dash: [] }),
      path({ id: 'grid-major', d: major, fill: null, stroke: withAlpha(C.grid, 0.9), strokeWidth: 1, dash: [] }),
    ],
  });
}

function border(): NodeSpec {
  return rect({
    id: 'border',
    x: W / 2,
    y: H / 2,
    width: W - 64,
    height: H - 64,
    fill: null,
    stroke: C.ink,
    strokeWidth: STROKE.regular,
    dash: [],
    trimEnd: tween(0, 1, { start: TL.border, duration: DUR.slow, easing: ENTER }),
  });
}

function heading(): NodeSpec[] {
  return [
    row({
      id: 'kicker',
      gap: 14,
      align: 'center',
      opacity: fade(TL.kicker, DUR.base),
      layout: { alignX: { to: 'safe', edge: 'left' }, alignY: { to: 'safe', edge: 'top', margin: 8 } },
      children: [
        rect({ id: 'kicker-mark', width: 14, height: 14, fill: C.cyan }),
        text({
          id: 'kicker-label',
          text: 'SHEET 01  /  ORDER INTAKE  /  INVENTED SYSTEM',
          style: 'label',
          fill: C.cyan,
        }),
      ],
    }),
    text({
      id: 'heading',
      text: 'How an order moves through the system',
      style: 'headline',
      size: 56,
      kinetic: { by: 'word', from: { opacity: 0, y: 24 }, stagger: 0.3, easing: ENTER, origin: 'baseline' },
      progress: tween(0, 1, { start: TL.heading, duration: DUR.slow * 1.2, easing: 'linear' }),
      layout: { below: { to: 'kicker', margin: 16 }, alignX: { to: 'kicker', edge: 'left' } },
    }),
  ];
}

/** The title block, bottom right: a drawing name, then sheet, scale, revision and status. */
function titleBlock(): NodeSpec[] {
  const x0 = 1240;
  const y0 = 904;
  const w = 616;
  const h = 112;
  const cut = y0 + 56;
  const widths = [130, 130, 100, 256];
  const t = TL.block;
  const nodes: NodeSpec[] = [
    rect({
      id: 'block-outline',
      x: x0 + w / 2,
      y: y0 + h / 2,
      width: w,
      height: h,
      fill: null,
      stroke: C.ink,
      strokeWidth: STROKE.regular,
      dash: [],
      trimEnd: tween(0, 1, { start: t, duration: DUR.slow, easing: ENTER }),
    }),
    path({
      id: 'block-rule',
      d: `M ${x0} ${cut} H ${x0 + w}`,
      stroke: C.ink,
      strokeWidth: STROKE.thin,
      dash: [],
      trimEnd: tween(0, 1, { start: t + 0.3, duration: DUR.base, easing: ENTER }),
    }),
    text({
      id: 'block-label',
      text: 'DRAWING',
      style: 'label',
      size: 16,
      fill: C.muted,
      anchorX: 0,
      x: x0 + 14,
      y: y0 + 14,
      opacity: fade(t + 0.5),
    }),
    text({
      id: 'block-name',
      text: 'ORDER INTAKE / SYSTEM OVERVIEW',
      style: 'code',
      size: 24,
      weight: 700,
      fill: C.ink,
      anchorX: 0,
      x: x0 + 14,
      y: y0 + 38,
      opacity: fade(t + 0.6),
    }),
  ];
  const cells: [string, string][] = [
    ['SHEET', '1 OF 1'],
    ['SCALE', 'NTS'],
    ['REV', 'A'],
    ['STATUS', 'ILLUSTRATIVE'],
  ];
  let x = x0;
  cells.forEach(([label, value], i) => {
    const cw = widths[i] as number;
    if (i > 0) {
      nodes.push(
        path({
          id: `block-cut-${i}`,
          d: `M ${x} ${cut} V ${y0 + h}`,
          stroke: C.ink,
          strokeWidth: STROKE.thin,
          dash: [],
          trimEnd: tween(0, 1, { start: t + 0.4 + i * STAGGER, duration: DUR.base, easing: ENTER }),
        }),
      );
    }
    nodes.push(
      text({
        id: `block-${i}-label`,
        text: label,
        style: 'label',
        size: 16,
        fill: C.muted,
        anchorX: 0,
        x: x + 14,
        y: cut + 14,
        opacity: fade(t + 0.6 + i * STAGGER),
      }),
      text({
        id: `block-${i}-value`,
        text: value,
        style: 'code',
        size: 22,
        fill: C.ink,
        anchorX: 0,
        x: x + 14,
        y: cut + 38,
        opacity: fade(t + 0.7 + i * STAGGER),
      }),
    );
    x += cw;
  });
  return nodes;
}

/** The legend, bottom left: one sample per kind of line. */
function legend(): NodeSpec[] {
  const t = TL.legend;
  const y = 970;
  const items: { id: string; label: string; stroke: string; width: number; dash: number[] }[] = [
    { id: 'sync', label: 'sync call', stroke: C.ink, width: STROKE.regular, dash: [] },
    { id: 'async', label: 'async event', stroke: C.cyan, width: STROKE.regular, dash: DASH },
    { id: 'traced', label: 'traced order path', stroke: C.yellow, width: STROKE.bold, dash: [] },
  ];
  const nodes: NodeSpec[] = [
    text({
      id: 'legend-title',
      text: 'LEGEND',
      style: 'label',
      size: 16,
      fill: C.muted,
      anchorX: 0,
      x: 96,
      y: 920,
      opacity: fade(t),
    }),
  ];
  const xs = [96, 356, 646];
  items.forEach((it, i) => {
    const x = xs[i] as number;
    nodes.push(
      path({
        id: `legend-${it.id}-line`,
        d: 'M 0 0 H 64',
        x,
        y,
        stroke: it.stroke,
        strokeWidth: it.width,
        dash: it.dash,
        trimEnd: tween(0, 1, { start: t + 0.1 + i * STAGGER, duration: DUR.base, easing: ENTER }),
      }),
      head(`legend-${it.id}-head`, [x + 64, y], 0, t + 0.35 + i * STAGGER, it.stroke, it.width),
      text({
        id: `legend-${it.id}-text`,
        text: it.label,
        style: 'body',
        size: 22,
        fill: C.ink,
        anchorX: 0,
        x: x + 88,
        y,
        opacity: fade(t + 0.3 + i * STAGGER),
      }),
    );
  });
  return nodes;
}

export default composition({
  id: 'gallery-blueprint-system',
  width: W,
  height: H,
  fps: 30,
  duration: END,
  seed: 36,
  theme: { id: 'blueprint' },
  children: [
    rect({ id: 'ground', x: W / 2, y: H / 2, width: W, height: H, fill: C.bg }),
    sheetGrid(),
    border(),
    group({
      id: 'drawing',
      originX: W / 2,
      originY: H / 2,
      scale: tween(1, 1.02, { start: 0, duration: END, easing: 'sine-in-out' }),
      children: [...heading(), ...structure(), ...titleBlock(), ...legend(), trace(), scanLine(), ...note(), packet()],
    }),
  ],
});
