/**
 * Arabic parity with a browser: draw the reference lines with CanvasKit and
 * with headless Chromium (the same font files, through @font-face), then
 * compare crops of each line by SSIM after aligning them by whole pixels.
 * One browser runs at a time; its profile lives in $KIROCREW_SCRATCH (or the
 * output folder), never in the user's own profile.
 *
 *   node packages/text/scripts/arabic-parity.ts [--browser /usr/bin/brave] [--threshold 0.98]
 *
 * Writes out/parity/: canvaskit.png, chromium.png, compare.png, page.html and result.json.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { composition } from '@omni/core';
import { createFrameRenderer } from '@omni/render';
import { FONTS_DIR, fontLibrary, text, textReady } from '../src/index.ts';
import { bestAlignedSsim, crop, type Gray, inkBounds, toGray } from '../test/ssim.ts';
import { type Browser, launch } from './cdp.ts';

const args = process.argv.slice(2);
const option = (name: string, fallback: string): string => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const BROWSER = option('--browser', '/usr/bin/brave');
const THRESHOLD = Number(option('--threshold', '0.98'));
const OUT = resolve(fileURLToPath(new URL('../../../out/parity/', import.meta.url)));
const PROFILE = join(process.env.KIROCREW_SCRATCH ?? OUT, 'chromium-profile');
const W = 1400;
const H = 400;

/** The reference scene's lines: "Motion that speaks with every word" and "Try Omni Studio now, free for 14 days". */
const ARABIC = 'حركة تنطق مع كل كلمة';
const MIXED = ['جرّب ', 'Omni Studio', ' الآن مجانًا لمدة 14 يومًا'] as const;
const LINES = [
  { id: 'arabic', what: 'Arabic, Noto Naskh Arabic 64 px', top: 0, bottom: 200 },
  { id: 'mixed', what: 'Mixed direction, Noto Kufi Arabic and Inter 58 px', top: 200, bottom: 400 },
] as const;

mkdirSync(OUT, { recursive: true });
const engine = await textReady();
const ck = engine.ck;

function fontUrl(family: string): string {
  const face = fontLibrary.require(family).faces[0];
  if (face?.file == null) throw new Error(`no file for ${family}`);
  const bytes = readFileSync(join(FONTS_DIR, face.file));
  return `data:font/ttf;base64,${Buffer.from(bytes).toString('base64')}`;
}

function png(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const image = ck.MakeImage(
    {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    },
    rgba,
    width * 4,
  );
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
  const rgba = image.readPixels(0, 0, {
    width,
    height,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  }) as Uint8Array;
  image.delete();
  return { rgba, width, height };
}

// 1. CanvasKit, through the whole pipeline: text nodes, evaluate, the text drawer.
const ir = composition({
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
const renderer = await createFrameRenderer(ir, { background: '#ffffff' });
const ours = renderer.render(0).slice();
renderer.dispose();
writeFileSync(join(OUT, 'canvaskit.png'), png(ours, W, H));

// 2. Headless Chromium with the same font files.
const page = `<!doctype html>
<html><head><meta charset="utf-8"><style>
@font-face { font-family: RefNaskh; src: url("${fontUrl('Noto Naskh Arabic')}"); font-weight: 400 700; }
@font-face { font-family: RefKufi; src: url("${fontUrl('Noto Kufi Arabic')}"); font-weight: 100 900; }
@font-face { font-family: RefInter; src: url("${fontUrl('Inter')}"); font-weight: 100 900; }
html, body { margin: 0; background: #ffffff; }
.line { position: absolute; right: 60px; white-space: nowrap; direction: rtl; color: #000000; }
#arabic { top: 50px; font: 64px RefNaskh; }
#mixed { top: 250px; font: 58px RefKufi, RefInter; }
#mixed .name { font-family: RefInter; font-weight: 650; }
</style></head><body>
<div id="arabic" class="line">${ARABIC}</div>
<div id="mixed" class="line">${MIXED[0]}<span class="name">${MIXED[1]}</span>${MIXED[2]}</div>
</body></html>
`;
const pagePath = join(OUT, 'page.html');
writeFileSync(pagePath, page);
const shot = join(OUT, 'chromium.png');
rmSync(shot, { force: true });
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
// Prefer Chromium's sandbox; without a usable one (no root-owned setuid helper, no user
// namespaces), run unsandboxed: the page is generated here and loads nothing from the network.
let browser: Browser;
let sandbox = 'default';
try {
  browser = await launch(BROWSER, PROFILE, flags);
} catch {
  sandbox = '--no-sandbox';
  browser = await launch(BROWSER, PROFILE, [...flags, '--no-sandbox']);
}
let fonts: string;
try {
  const captured = await browser.capture(pathToFileURL(pagePath).href, W, H);
  fonts = captured.fonts;
  writeFileSync(shot, captured.png);
} finally {
  await browser.close();
}
const version = browser.version;
const theirs = decode(readFileSync(shot));
if (theirs.width !== W || theirs.height !== H)
  throw new Error(`screenshot is ${theirs.width}x${theirs.height}, not ${W}x${H}`);

// 3. Compare each line: crops anchored at the ink's top-right corner (RTL), aligned by whole pixels.
const a = toGray(ours, W, H);
const b = toGray(theirs.rgba, W, H);
const MARGIN = 10;
const results = [];
const strips: { gray: Gray }[] = [];
for (const line of LINES) {
  const ba = inkBounds(a, line.top, line.bottom);
  const bb = inkBounds(b, line.top, line.bottom);
  if (ba === null || bb === null) throw new Error(`no ink for ${line.id}`);
  const cw = Math.max(ba.r - ba.l, bb.r - bb.l) + 2 * MARGIN;
  const chh = Math.max(ba.b - ba.t, bb.b - bb.t) + 2 * MARGIN;
  const ca = crop(a, ba.r + MARGIN - cw, ba.t - MARGIN, cw, chh);
  const cb = crop(b, bb.r + MARGIN - cw, bb.t - MARGIN, cw, chh);
  const best = bestAlignedSsim(ca, cb, 4);
  results.push({
    line: line.id,
    what: line.what,
    ssim: Number(best.ssim.toFixed(5)),
    shift: { dx: best.dx, dy: best.dy },
    inkWidth: { canvaskit: ba.r - ba.l, chromium: bb.r - bb.l },
    inkHeight: { canvaskit: ba.b - ba.t, chromium: bb.b - bb.t },
  });
  const diff: Gray = { width: cw, height: chh, data: new Float64Array(cw * chh) };
  for (let i = 0; i < diff.data.length; i++) {
    diff.data[i] = 255 - Math.min(255, 4 * Math.abs((ca.data[i] as number) - (cb.data[i] as number)));
  }
  strips.push({ gray: ca }, { gray: cb }, { gray: diff });
}

// 4. A comparison sheet: for each line, CanvasKit, Chromium, then 4x the absolute difference.
const sheetW = Math.max(...strips.map((s) => s.gray.width));
const sheetH = strips.reduce((n, s) => n + s.gray.height + 6, 0);
const sheet = new Uint8Array(sheetW * sheetH * 4).fill(255);
let y0 = 0;
for (const { gray } of strips) {
  for (let y = 0; y < gray.height; y++) {
    for (let x = 0; x < gray.width; x++) {
      const v = Math.round(gray.data[y * gray.width + x] as number);
      sheet.set([v, v, v, 255], ((y0 + y) * sheetW + x) * 4);
    }
  }
  y0 += gray.height + 6;
}
writeFileSync(join(OUT, 'compare.png'), png(sheet, sheetW, sheetH));

const result = {
  browser: version,
  binary: BROWSER,
  sandbox,
  flags,
  fonts,
  threshold: THRESHOLD,
  lines: results,
};
writeFileSync(join(OUT, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
const worst = Math.min(...results.map((r) => r.ssim));
if (!fonts.split(',').every((f) => f.endsWith(':loaded'))) {
  process.stderr.write(`The browser did not load every reference font: ${fonts}\n`);
  process.exit(1);
}
if (worst < THRESHOLD) {
  process.stderr.write(`SSIM ${worst} is below ${THRESHOLD}.\n`);
  process.exit(1);
}
