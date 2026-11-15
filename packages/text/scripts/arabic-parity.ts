/**
 * Arabic parity with a browser. Draws text with CanvasKit and with headless
 * Chromium (the same font files, through @font-face) and compares crops by
 * SSIM after aligning them by whole pixels:
 * - lines: the reference Arabic line and the mixed-direction line, black on white;
 * - scene: a frame of the reference scene against the same frame drawn
 *   without the Arabic node, with Chromium setting the node's text on top
 *   (same font, size, color and position), so the crops differ only in text.
 * One browser runs at a time, with a private profile in $KIROCREW_SCRATCH.
 *
 *   node packages/text/scripts/arabic-parity.ts [--browser /usr/bin/brave] [--threshold 0.98]
 *        [--scene examples/spine/type.ts] [--frame 239] [--node arabic]
 *
 * Writes out/parity/: canvaskit-*.png, chromium-*.png, compare.png, the pages and result.json.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type Composition, type CustomOp, composition, type Node } from '@omni/core';
import { createFrameRenderer, loadComposition, moduleSource } from '@omni/render';
import { FONTS_DIR, fontLibrary, type TextOpData, text, textReady } from '../src/index.ts';
import { bestAlignedSsim, crop, type Gray, inkBounds, toGray } from '../test/ssim.ts';
import { type Browser, launch } from './cdp.ts';

const args = process.argv.slice(2);
const option = (name: string, fallback: string): string => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const BROWSER = option('--browser', '/usr/bin/brave');
const THRESHOLD = Number(option('--threshold', '0.98'));
const SCENE = resolve(ROOT, option('--scene', 'examples/spine/type.ts'));
const FRAME = Number(option('--frame', '239'));
const NODE = option('--node', 'arabic');
const OUT = join(ROOT, 'out/parity');
const PROFILE = join(process.env.KIROCREW_SCRATCH ?? OUT, 'chromium-profile');

/** The reference scene's lines: "Motion that speaks with every word" and "Try Omni Studio now, free for 14 days". */
const ARABIC = 'حركة تنطق مع كل كلمة';
const MIXED = ['جرّب ', 'Omni Studio', ' الآن مجانًا لمدة 14 يومًا'] as const;

mkdirSync(OUT, { recursive: true });
const engine = await textReady();
const ck = engine.ck;

const fontCss = (alias: string, family: string): string => {
  const face = fontLibrary.require(family).faces.find((f) => !f.italic);
  if (face?.file == null) throw new Error(`no file for ${family}`);
  const data = Buffer.from(readFileSync(join(FONTS_DIR, face.file))).toString('base64');
  const wght = face.axes.find((a) => a.tag === 'wght');
  const weight = wght === undefined ? '' : ` font-weight: ${wght.min} ${wght.max};`;
  return `@font-face { font-family: ${alias}; src: url("data:font/ttf;base64,${data}");${weight} }`;
};

function png(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const info = {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const image = ck.MakeImage(info, rgba, width * 4);
  const bytes = image?.encodeToBytes() ?? null;
  image?.delete();
  if (bytes === null) throw new Error('could not encode a PNG');
  return bytes;
}

function decode(bytes: Uint8Array): { rgba: Uint8Array; width: number; height: number } {
  const image = ck.MakeImageFromEncoded(bytes);
  if (image === null) throw new Error('could not decode the screenshot');
  const width = image.width();
  const height = image.height();
  const info = {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  };
  const rgba = image.readPixels(0, 0, info) as Uint8Array;
  image.delete();
  return { rgba, width, height };
}

async function draw(
  ir: Composition,
  frame: number,
  background: string,
): Promise<{ rgba: Uint8Array; ops: CustomOp[] }> {
  const renderer = await createFrameRenderer(ir, { background, assets: { baseDir: ROOT } });
  try {
    const rgba = renderer.render(frame).slice();
    const ops = renderer.frameState(frame).ops.filter((o): o is CustomOp => o.op === 'custom');
    return { rgba, ops };
  } finally {
    renderer.dispose();
  }
}

const page = (fonts: string[], body: string, extraCss = ''): string => `<!doctype html>
<html><head><meta charset="utf-8"><style>
${fonts.join('\n')}
html, body { margin: 0; background: #ffffff; }
.line { position: absolute; white-space: nowrap; direction: rtl; color: #000000; }
${extraCss}
</style></head><body>${body}</body></html>
`;

type Comparison = { id: string; what: string; ssim: number; shift: { dx: number; dy: number }; ink: string };
const results: Comparison[] = [];
const strips: Gray[] = [];

function compare(
  id: string,
  what: string,
  a: Gray,
  b: Gray,
  box: { l: number; t: number; r: number; b: number },
  range: number,
) {
  const ca = crop(a, box.l, box.t, box.r - box.l, box.b - box.t);
  const best = bestAlignedSsim(ca, crop(b, box.l, box.t, box.r - box.l, box.b - box.t), range);
  const cb = crop(b, box.l + best.dx, box.t + best.dy, box.r - box.l, box.b - box.t);
  const diff: Gray = { width: ca.width, height: ca.height, data: new Float64Array(ca.data.length) };
  for (let i = 0; i < diff.data.length; i++) {
    diff.data[i] = 255 - Math.min(255, 4 * Math.abs((ca.data[i] as number) - (cb.data[i] as number)));
  }
  strips.push(ca, cb, diff);
  results.push({
    id,
    what,
    ssim: Number(best.ssim.toFixed(5)),
    shift: { dx: best.dx, dy: best.dy },
    ink: `${box.r - box.l}x${box.b - box.t}`,
  });
}

// Prefer Chromium's sandbox; without a usable one (no root-owned setuid helper, no user
// namespaces), run unsandboxed: the pages are generated here and load nothing from the network.
const flags = [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-component-update',
  '--password-store=basic',
  '--font-render-hinting=none',
  '--disable-lcd-text',
  '--force-device-scale-factor=1',
  '--hide-scrollbars',
];
let browser: Browser;
let sandbox = 'default';
try {
  browser = await launch(BROWSER, PROFILE, flags);
} catch {
  sandbox = '--no-sandbox';
  browser = await launch(BROWSER, PROFILE, [...flags, '--no-sandbox']);
}
const fontStatus: string[] = [];
async function capture(name: string, html: string, width: number, height: number): Promise<Gray> {
  const path = join(OUT, `${name}.html`);
  writeFileSync(path, html);
  const shot = await browser.capture(pathToFileURL(path).href, width, height);
  fontStatus.push(`${name}: ${shot.fonts}`);
  writeFileSync(join(OUT, `chromium-${name}.png`), shot.png);
  const decoded = decode(shot.png);
  if (decoded.width !== width || decoded.height !== height)
    throw new Error(`${name}: screenshot is ${decoded.width}x${decoded.height}`);
  return toGray(decoded.rgba, width, height);
}

try {
  // 1. The two reference lines, black on white.
  const W = 1400;
  const H = 400;
  const lines = composition({
    id: 'arabic-parity',
    width: W,
    height: H,
    fps: 30,
    duration: 1,
    children: [
      text({
        id: 'arabic',
        text: ARABIC,
        font: 'Noto Naskh Arabic',
        fallback: [],
        size: 64,
        fill: '#000000',
        anchorX: 1,
        anchorY: 0,
        x: W - 60,
        y: 50,
      }),
      text({
        id: 'mixed',
        spans: [{ text: MIXED[0] }, { text: MIXED[1], font: 'Inter', weight: 650 }, { text: MIXED[2] }],
        font: ['Noto Kufi Arabic', 'Inter'],
        fallback: [],
        size: 58,
        fill: '#000000',
        anchorX: 1,
        anchorY: 0,
        x: W - 60,
        y: 250,
      }),
    ],
  });
  const ours = await draw(lines, 0, '#ffffff');
  writeFileSync(join(OUT, 'canvaskit-lines.png'), png(ours.rgba, W, H));
  const theirs = await capture(
    'lines',
    page(
      [fontCss('RefNaskh', 'Noto Naskh Arabic'), fontCss('RefKufi', 'Noto Kufi Arabic'), fontCss('RefInter', 'Inter')],
      `<div id="arabic" class="line">${ARABIC}</div>
<div id="mixed" class="line">${MIXED[0]}<span class="name">${MIXED[1]}</span>${MIXED[2]}</div>`,
      `#arabic { right: 60px; top: 50px; font: 64px RefNaskh; }
#mixed { right: 60px; top: 250px; font: 58px RefKufi, RefInter; }
#mixed .name { font-family: RefInter; font-weight: 650; }`,
    ),
    W,
    H,
  );
  const a = toGray(ours.rgba, W, H);
  for (const [id, what, top, bottom] of [
    ['arabic', 'reference Arabic line, Noto Naskh Arabic 64 px, black on white', 0, 200],
    ['mixed', 'mixed-direction line, Noto Kufi Arabic and Inter 58 px, black on white', 200, 400],
  ] as const) {
    const ba = inkBounds(a, top, bottom);
    const bb = inkBounds(theirs, top, bottom);
    if (ba === null || bb === null) throw new Error(`no ink for ${id}`);
    const box = {
      l: Math.min(ba.l, bb.l) - 10,
      t: Math.min(ba.t, bb.t) - 10,
      r: Math.max(ba.r, bb.r) + 10,
      b: Math.max(ba.b, bb.b) + 10,
    };
    compare(id, what, a, theirs, box, 4);
  }

  // 2. A frame of the reference scene: Chromium sets the node's text over the frame drawn without it.
  const scene = await loadComposition(moduleSource(SCENE));
  const sw = scene.width;
  const sh = scene.height;
  const full = await draw(scene, FRAME, '#000000');
  writeFileSync(join(OUT, 'canvaskit-scene.png'), png(full.rgba, sw, sh));
  const op = full.ops.find((o) => o.id === NODE);
  if (op === undefined) throw new Error(`node "${NODE}" draws nothing at frame ${FRAME}`);
  const data = op.data as unknown as TextOpData;
  const span = data.spec.spans[0];
  const fill = data.fills[0];
  if (data.mode !== 'static' || data.spec.spans.length !== 1 || span === undefined || fill?.type !== 'solid') {
    throw new Error(`node "${NODE}" must be static, one span and a solid fill at frame ${FRAME}`);
  }
  const family = span.style.families[0] as string;
  const nodes: Record<string, Node> = { ...scene.nodes };
  delete nodes[NODE];
  const parent = scene.nodes[NODE]?.parent ?? scene.root;
  const parentNode = scene.nodes[parent] as Node;
  nodes[parent] = { ...parentNode, children: parentNode.children.filter((c) => c !== NODE) };
  const without = await draw({ ...scene, nodes }, FRAME, '#000000');
  const [r, g, bl, al] = fill.color.map((c, i) => (i < 3 ? Math.round(c * 255) : c)) as [
    number,
    number,
    number,
    number,
  ];
  const m = op.matrix;
  const left = m[4] + data.box.x;
  const right = sw - (m[4] + data.box.x + data.box.width);
  const top = m[5] + data.origin[1];
  const bgData = Buffer.from(png(without.rgba, sw, sh)).toString('base64');
  const theirsScene = await capture(
    'scene',
    page(
      [fontCss('RefScene', family)],
      `<div id="node" class="line">${span.text}</div>`,
      `html, body { background: #000000 url("data:image/png;base64,${bgData}") no-repeat 0 0; }
#node { left: ${left}px; right: ${right}px; top: ${top}px; text-align: center; color: rgba(${r}, ${g}, ${bl}, ${al});
  font: ${span.style.size}px RefScene; font-variation-settings: "wght" ${span.style.variations.wght ?? 400}; }`,
    ),
    sw,
    sh,
  );
  const ink = data.ink;
  if (ink === null) throw new Error('the node has no ink');
  const pad = 14;
  const box = {
    l: Math.floor(m[4] + ink.x) - pad,
    t: Math.floor(m[5] + ink.y) - pad,
    r: Math.ceil(m[4] + ink.x + ink.width) + pad,
    b: Math.ceil(m[5] + ink.y + ink.height) + pad,
  };
  compare(
    'scene',
    `frame ${FRAME} of ${SCENE.slice(ROOT.length)}, node "${NODE}": ${family} ${span.style.size} px over the scene`,
    toGray(full.rgba, sw, sh),
    theirsScene,
    box,
    8,
  );
} finally {
  await browser.close();
}

// 3. A comparison sheet: for each comparison, CanvasKit, Chromium, then 4x the absolute difference.
const sheetW = Math.max(...strips.map((s) => s.width));
const sheetH = strips.reduce((n, s) => n + s.height + 6, 0);
const sheet = new Uint8Array(sheetW * sheetH * 4).fill(255);
let y0 = 0;
for (const gray of strips) {
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      const v = Math.round(gray.data[y * gray.width + x] as number);
      sheet.set([v, v, v, 255], ((y0 + y) * sheetW + x) * 4);
    }
  }
  y0 += gray.height + 6;
}
writeFileSync(join(OUT, 'compare.png'), png(sheet, sheetW, sheetH));
rmSync(PROFILE, { recursive: true, force: true });

const result = {
  browser: browser.version,
  binary: BROWSER,
  sandbox,
  flags,
  fonts: fontStatus,
  threshold: THRESHOLD,
  comparisons: results,
};
writeFileSync(join(OUT, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (
  !fontStatus.every((s) =>
    s
      .split(': ')[1]
      ?.split(',')
      .every((f) => f.endsWith(':loaded')),
  )
) {
  process.stderr.write('The browser did not load every reference font.\n');
  process.exit(1);
}
const worst = Math.min(...results.map((c) => c.ssim));
if (worst < THRESHOLD) {
  process.stderr.write(`SSIM ${worst} is below ${THRESHOLD}.\n`);
  process.exit(1);
}
