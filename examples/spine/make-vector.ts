/**
 * Generates the assets of the vector reference scene (spine/vector.ts). All
 * three are made here from code; no third-party file is used.
 * - assets/vector-logo.svg: a mark of our own (a sun over two waves in a
 *   rounded tile) built from groups, transforms, linear and radial
 *   gradients, a rounded rect, circles, lines, a polygon, paths and a
 *   <style> rule, so the SVG importer has real work to do.
 * - assets/vector-clip.json: a Lottie (Bodymovin 5.7) clip, 2 s at 30 fps:
 *   a ring drawn on with a trim path, three bouncing dots and a turning
 *   rounded square.
 * - assets/vector-grade.cube: a 17-point 3D LUT that mutes the colors,
 *   cools the shadows and warms the highlights, with a contrast curve.
 *
 * Run: pnpm -F @omni/examples make:vector
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { writeCube } from '@omni/vector';

export const VECTOR_ASSET_PATHS = {
  svg: fileURLToPath(new URL('./assets/vector-logo.svg', import.meta.url)),
  lottie: fileURLToPath(new URL('./assets/vector-clip.json', import.meta.url)),
  cube: fileURLToPath(new URL('./assets/vector-grade.cube', import.meta.url)),
} as const;

/** The logo: 240x240, a sun with rays over two waves in a rounded tile. */
export function makeLogoSvg(): string {
  const rays: string[] = [];
  for (let i = 0; i < 12; i++) {
    rays.push(`      <line x1="0" y1="-58" x2="0" y2="-74" transform="rotate(${i * 30})"/>`);
  }
  const birds: string[] = [];
  for (const [x, y, s] of [
    [64, 62, 1],
    [84, 50, 0.8],
  ] as const) {
    birds.push(
      `  <path class="bird" transform="translate(${x} ${y}) scale(${s})" d="M-10 0 Q -5 -6 0 0 Q 5 -6 10 0"/>`,
    );
  }
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">',
    '  <title>Sun over waves</title>',
    '  <style>',
    '    .wave { fill: none; stroke-linecap: round; stroke-linejoin: round; }',
    '    .bird { fill: none; stroke: #e2e8f0; stroke-width: 3; stroke-linecap: round; }',
    '    #sun { fill: url(#sunFill); }',
    '  </style>',
    '  <defs>',
    '    <linearGradient id="tileFill" x1="0" y1="0" x2="0" y2="1">',
    '      <stop offset="0" stop-color="#312e81"/>',
    '      <stop offset="0.55" stop-color="#1e3a8a"/>',
    '      <stop offset="1" stop-color="#0f766e"/>',
    '    </linearGradient>',
    '    <radialGradient id="sunFill" cx="0.5" cy="0.5" r="0.5">',
    '      <stop offset="0" stop-color="#fef9c3"/>',
    '      <stop offset="0.55" stop-color="#fbbf24"/>',
    '      <stop offset="1" stop-color="#f97316"/>',
    '    </radialGradient>',
    '    <linearGradient id="seaFill" x1="0" y1="0" x2="1" y2="0">',
    '      <stop offset="0" stop-color="#2dd4bf"/>',
    '      <stop offset="1" stop-color="#a5f3fc"/>',
    '    </linearGradient>',
    '  </defs>',
    '  <rect x="8" y="8" width="224" height="224" rx="44" fill="url(#tileFill)"/>',
    '  <rect x="8" y="8" width="224" height="224" rx="44" fill="none" stroke="#c7d2fe" stroke-opacity="0.5" stroke-width="4"/>',
    '  <g transform="translate(132 112)">',
    '    <g stroke="#fde68a" stroke-width="7" stroke-linecap="round" opacity="0.85">',
    ...rays,
    '    </g>',
    '    <circle id="sun" r="44"/>',
    '    <circle r="44" fill="none" stroke="#fff7ed" stroke-opacity="0.6" stroke-width="3"/>',
    '  </g>',
    ...birds,
    '  <g transform="translate(0 160)">',
    '    <path class="wave" stroke="url(#seaFill)" stroke-width="10" d="M30 0 C 60 -20, 90 20, 120 0 S 180 -20, 210 0"/>',
    '    <path class="wave" stroke="#99f6e4" stroke-opacity="0.7" stroke-width="7" transform="translate(0 28)" d="M44 0 C 70 -16, 96 16, 120 0 S 170 -16, 196 0"/>',
    '  </g>',
    '  <polygon points="120,212 112,200 128,200" fill="#f8fafc" fill-opacity="0.8"/>',
    '</svg>',
    '',
  ].join('\n');
}

type Key = { t: number; s: number[]; e?: number[] };
/** An animated Lottie property through keys with an ease in and out (the 5.x format with start and end values). */
function animated(keys: readonly Key[]): object {
  const k = keys.map((key, i) => {
    const next = keys[i + 1];
    if (next === undefined) return { t: key.t, s: key.s };
    const dims = key.s.length;
    const ease = (v: number) => (dims === 1 ? [v] : v);
    return { t: key.t, s: key.s, e: next.s, i: { x: ease(0.4), y: ease(1) }, o: { x: ease(0.6), y: ease(0) } };
  });
  return { a: 1, k };
}
const still = (k: number | number[]) => ({ a: 0, k });

const transformItem = () => ({
  ty: 'tr',
  p: still([0, 0]),
  a: still([0, 0]),
  s: still([100, 100]),
  r: still(0),
  o: still(100),
  sk: still(0),
  sa: still(0),
});

function layer(index: number, name: string, ks: object, items: object[]): object {
  return {
    ddd: 0,
    ind: index,
    ty: 4,
    nm: name,
    sr: 1,
    ks: { o: still(100), r: still(0), p: still([100, 100, 0]), a: still([0, 0, 0]), s: still([100, 100, 100]), ...ks },
    ao: 0,
    shapes: [{ ty: 'gr', nm: `${name}-group`, it: [...items, transformItem()] }],
    ip: 0,
    op: 60,
    st: 0,
    bm: 0,
  };
}

const rgba = (hex: string): number[] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1].map((v) => Number(v.toFixed(4)));
};

/** The Lottie clip as JSON text: 200x200, 30 fps, 60 frames, made to loop. */
export function makeLottieClip(): string {
  const ring = layer(
    1,
    'ring',
    {
      r: animated([
        { t: 0, s: [0] },
        { t: 60, s: [360] },
      ]),
    },
    [
      { ty: 'el', nm: 'ring-shape', d: 1, s: still([132, 132]), p: still([0, 0]) },
      {
        ty: 'st',
        nm: 'ring-stroke',
        c: still(rgba('#5eead4')),
        o: still(100),
        w: still(12),
        lc: 2,
        lj: 2,
        ml: 4,
      },
      {
        ty: 'tm',
        nm: 'ring-trim',
        s: still(0),
        e: animated([
          { t: 0, s: [4] },
          { t: 30, s: [96] },
          { t: 60, s: [4] },
        ]),
        o: still(0),
        m: 1,
      },
    ],
  );
  const dots = [0, 1, 2].map((i) => {
    const x = 70 + i * 30;
    const lift = (t: number) => ({ t, s: [x, 100, 0] });
    const top = (t: number) => ({ t, s: [x, 76, 0] });
    const start = i * 6;
    return layer(2 + i, `dot-${i}`, { p: animated([lift(start), top(start + 10), lift(start + 20), lift(60)]) }, [
      { ty: 'el', nm: 'dot-shape', d: 1, s: still([16, 16]), p: still([0, 0]) },
      { ty: 'fl', nm: 'dot-fill', c: still(rgba(['#fbbf24', '#fb7185', '#a78bfa'][i] as string)), o: still(100), r: 1 },
    ]);
  });
  const square = layer(
    5,
    'square',
    {
      p: still([100, 132, 0]),
      r: animated([
        { t: 0, s: [0] },
        { t: 30, s: [90] },
        { t: 60, s: [180] },
      ]),
    },
    [
      { ty: 'rc', nm: 'square-shape', d: 1, s: still([22, 22]), p: still([0, 0]), r: still(5) },
      { ty: 'fl', nm: 'square-fill', c: still(rgba('#e0f2fe')), o: still(100), r: 1 },
    ],
  );
  const doc = {
    v: '5.7.0',
    fr: 30,
    ip: 0,
    op: 60,
    w: 200,
    h: 200,
    nm: 'omni-vector-clip',
    ddd: 0,
    assets: [],
    // Lottie draws the first layer on top.
    layers: [square, ...dots, ring],
  };
  return `${JSON.stringify(doc)}\n`;
}

/** Smoothstep on 0..1 with plain arithmetic, so the file is the same on every machine. */
const smooth = (x: number): number => x * x * (3 - 2 * x);
const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/** The grade as a .cube file: muted colors, cool shadows, warm highlights and more contrast. */
export function makeGradeCube(): string {
  return writeCube('omni vector grade', 17, (r, g, b) => {
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const shadow = (1 - l) * (1 - l);
    const light = l * l;
    // Keep 40% of the saturation, then an S-curve.
    const c = (x: number) => {
      const muted = l + (x - l) * 0.4;
      return muted + (smooth(clamp01(muted)) - muted) * 0.6;
    };
    return [
      clamp01(c(r) - 0.06 * shadow + 0.16 * light),
      clamp01(c(g) + 0.03 * shadow + 0.05 * light),
      clamp01(c(b) + 0.14 * shadow - 0.12 * light),
    ];
  });
}

export function makeVectorAssets(): { svg: string; lottie: string; cube: string } {
  return { svg: makeLogoSvg(), lottie: makeLottieClip(), cube: makeGradeCube() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const assets = makeVectorAssets();
  for (const key of ['svg', 'lottie', 'cube'] as const) {
    writeFileSync(VECTOR_ASSET_PATHS[key], assets[key]);
    process.stdout.write(`Wrote ${VECTOR_ASSET_PATHS[key]} (${assets[key].length} bytes)\n`);
  }
}
