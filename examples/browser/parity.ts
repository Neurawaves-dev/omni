/**
 * Browser parity for every reference scene (T5). Bundles examples/browser/
 * page.ts, serves it from 127.0.0.1, and drives one headless Chromium at a
 * time over the DevTools protocol:
 *
 * 1. Frames: each scene (spine/shapes, spine/type, spine/sound) is drawn with
 *    the browser CPU raster backend and the WebGL2 backend, and every sampled
 *    frame is compared with the Node raster frame: SHA-256, then SSIM and
 *    byte statistics when they differ. WebGL runs on each GPU mode asked for
 *    (the NVIDIA GPU, the default EGL GPU, SwiftShader).
 * 2. Export: spine/shapes (video) and spine/sound (video and its audio mix)
 *    go to MP4 through WebCodecs and Mediabunny; ffprobe counts the frames,
 *    and a decoded frame is compared with Node's.
 * 3. Audio: @omni/audio's AudioWorklet processor renders the sound scene's
 *    graph in an OfflineAudioContext; its buffer must equal the Node offline
 *    mix bit for bit.
 * 4. Player: @omni/player plays a scene on the page clock and an AudioContext clock.
 *
 *   node examples/browser/parity.ts [--browser <chromium>] [--every 15] [--scenes shapes,type,sound]
 *        [--modes gpu-nvidia,gpu-default,swiftshader] [--no-export] [--no-audio] [--no-player]
 *
 * Writes out/browser/: result.json, worst-frame images per scene and backend, and the exports.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mixComposition, mixHash } from '@omni/audio';
import { loadAudioAssets } from '@omni/audio/node';
import { type Composition, serialize } from '@omni/core';
import {
  type Browser,
  bundle,
  compareRgba,
  type FrameComparison,
  findChromium,
  type GpuMode,
  gpuModes,
  launch,
  type Page,
  serveStatic,
} from '@omni/parity';
import { createFrameRenderer, frameHash, loadCanvasKit, loadComposition, moduleSource } from '@omni/render';
import '@omni/text';
import { GOLDEN_FRAMES, TYPE_FRAMES } from '../test/golden.ts';

const args = process.argv.slice(2);
const option = (name: string, fallback: string): string => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const SPINE = join(ROOT, 'examples/spine');
const OUT = join(ROOT, 'out/browser');
const BUNDLE = join(OUT, 'bundle');
const DATA = join(OUT, 'data');
const PROFILE = join(process.env.KIROCREW_SCRATCH ?? OUT, 'omni-chromium-profile');
const EVERY = Number(option('--every', '15'));
const SCENES = option('--scenes', 'shapes,type,sound').split(',') as SceneName[];
const MODE_IDS = option('--modes', 'gpu-nvidia,gpu-default,swiftshader').split(',');
const BINARY = findChromium(args.includes('--browser') ? option('--browser', '') : undefined);

type SceneName = 'shapes' | 'type' | 'sound';
type Backend = 'raster' | 'webgl';

mkdirSync(DATA, { recursive: true });
const log = (line: string) => process.stdout.write(`${line}\n`);

// 1. Bundle the page and the worklet module.
const pageBundle = await bundle({ entries: { page: join(HERE, 'page.ts') }, outDir: BUNDLE });
const workletBundle = await bundle({
  entries: { worklet: join(HERE, 'worklet.ts') },
  outDir: BUNDLE,
  single: true,
  clean: false,
});
copyFileSync(join(HERE, 'index.html'), join(BUNDLE, 'index.html'));
log(`bundled ${[...pageBundle.files, ...workletBundle.files].map((f) => `${f.name} ${f.bytes} B`).join(', ')}`);

// 2. The scenes in Node, and the sound scene's IR for the page (it reads its voice file in Node).
const ck = await loadCanvasKit();
const compositions: Record<SceneName, Composition> = {
  shapes: await loadComposition(moduleSource(join(SPINE, 'shapes.ts'))),
  type: await loadComposition(moduleSource(join(SPINE, 'type.ts'))),
  sound: await loadComposition(moduleSource(join(SPINE, 'sound.ts'))),
};
writeFileSync(join(DATA, 'sound.json'), serialize(compositions.sound));

function sample(name: SceneName): number[] {
  const n = compositions[name].durationFrames;
  const set = new Set<number>([n - 1, ...(name === 'type' ? TYPE_FRAMES : GOLDEN_FRAMES)]);
  for (let f = 0; f < n; f += EVERY) set.add(f);
  return [...set].filter((f) => f < n).sort((a, b) => a - b);
}

// 3. Serve everything from 127.0.0.1.
const renderPkg = createRequire(import.meta.url).resolve('@omni/render/package.json');
const canvasKitDir = dirname(createRequire(renderPkg).resolve('canvaskit-wasm/full'));
const server = await serveStatic([
  { prefix: '/', dir: BUNDLE },
  { prefix: '/canvaskit/', dir: canvasKitDir },
  { prefix: '/fonts/', dir: join(ROOT, 'packages/text/fonts') },
  { prefix: '/spine/', dir: SPINE },
  { prefix: '/data/', dir: DATA },
]);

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

/** Eight times the absolute difference, on white: unchanged pixels stay white. */
function diffImage(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let p = 0; p < a.length; p += 4) {
    for (let c = 0; c < 3; c++) out[p + c] = 255 - Math.min(255, 8 * Math.abs((a[p + c] as number) - (b[p + c] as number)));
    out[p + 3] = 255;
  }
  return out;
}

type FrameRecord = { frame: number; identical: boolean } & Partial<FrameComparison>;
type Run = {
  mode: string;
  gpu: string | null;
  backend: Backend;
  scene: SceneName;
  frames: FrameRecord[];
  identical: number;
  minSsim: number;
  meanSsim: number;
  maxDiff: number;
  meanDifferingPercent: number;
  drawMs: { mean: number; max: number };
  readMs: { mean: number };
  worst: { frame: number; ssim: number; images: string[] } | null;
};

async function measure(page: Page, mode: GpuMode, backend: Backend, name: SceneName): Promise<Run> {
  const ir = compositions[name];
  const opened = await page.evaluate<{ width: number; height: number; gpu: string | null }>(
    `omniHarness.open(${JSON.stringify(name)}, ${JSON.stringify(backend)})`,
  );
  const node = await createFrameRenderer(ir, { assets: { baseDir: SPINE } });
  const frames: FrameRecord[] = [];
  const draw: number[] = [];
  const read: number[] = [];
  let worst: { frame: number; ssim: number; node: Uint8Array; browser: Uint8Array } | null = null;
  try {
    for (const f of sample(name)) {
      const ours = node.render(f).slice();
      const theirs = await page.evaluate<{ hash: string; drawMs: number; readMs: number }>(`omniHarness.frame(${f})`);
      draw.push(theirs.drawMs);
      read.push(theirs.readMs);
      if (theirs.hash === frameHash(ours)) {
        frames.push({ frame: f, identical: true, ssim: 1, differingPixels: 0, maxDiff: 0, meanAbsDiff: 0 });
        continue;
      }
      const pixels = await page.bytes('omniHarness.pixels()');
      const c = compareRgba(ours, pixels, ir.width, ir.height);
      frames.push({ frame: f, ...c });
      if (worst === null || c.ssim < worst.ssim) worst = { frame: f, ssim: c.ssim, node: ours, browser: pixels };
    }
  } finally {
    node.dispose();
    await page.evaluate('omniHarness.close()');
  }
  let images: string[] = [];
  if (worst !== null) {
    const base = `${name}-${backend}-${mode.id}-f${worst.frame}`;
    images = [`${base}-node.png`, `${base}-browser.png`, `${base}-diff8x.png`];
    writeFileSync(join(OUT, images[0] as string), png(worst.node, ir.width, ir.height));
    writeFileSync(join(OUT, images[1] as string), png(worst.browser, ir.width, ir.height));
    writeFileSync(join(OUT, images[2] as string), png(diffImage(worst.node, worst.browser), ir.width, ir.height));
  }
  const ssims = frames.map((r) => r.ssim ?? 1);
  const px = ir.width * ir.height;
  return {
    mode: mode.id,
    gpu: opened.gpu,
    backend,
    scene: name,
    frames,
    identical: frames.filter((r) => r.identical).length,
    minSsim: Math.min(...ssims),
    meanSsim: ssims.reduce((a, b) => a + b, 0) / ssims.length,
    maxDiff: Math.max(...frames.map((r) => r.maxDiff ?? 0)),
    meanDifferingPercent: (100 * frames.reduce((a, r) => a + (r.differingPixels ?? 0), 0)) / (frames.length * px),
    drawMs: { mean: draw.reduce((a, b) => a + b, 0) / draw.length, max: Math.max(...draw) },
    readMs: { mean: read.reduce((a, b) => a + b, 0) / read.length },
    worst: worst === null ? null : { frame: worst.frame, ssim: worst.ssim, images },
  };
}

function ffprobe(file: string): Record<string, unknown> {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-count_frames',
      '-show_entries',
      'stream=index,codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_frames,nb_read_frames,duration,sample_rate,channels,color_space,color_primaries,color_transfer,color_range:format=format_name,duration,size',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  return JSON.parse(out) as Record<string, unknown>;
}

/** Decode one frame of a video file to RGBA with ffmpeg. */
function decodeFrame(file: string, frame: number, width: number, height: number): Uint8Array {
  const out = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
    { maxBuffer: width * height * 4 + 1024 },
  );
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

const result: Record<string, unknown> = {
  date: new Date().toISOString(),
  binary: BINARY,
  node: process.version,
  every: EVERY,
  scenes: SCENES,
  modes: [] as unknown[],
  runs: [] as Run[],
};
const runs = result.runs as Run[];
const failures: string[] = [];
const modes = gpuModes().filter((m) => MODE_IDS.includes(m.id));
let exportDone = args.includes('--no-export');
let audioDone = args.includes('--no-audio');
let playerDone = args.includes('--no-player');

try {
  for (const [i, mode] of modes.entries()) {
    let browser: Browser | undefined;
    try {
      browser = await launch({ binary: BINARY, profile: PROFILE, flags: mode.flags, ...(mode.env ? { env: mode.env } : {}) });
      const page = await browser.open(`${server.origin}/index.html`, 1280, 720);
      await page.waitFor('globalThis.omniHarness', 60_000);
      const info = await page.evaluate<{ webgl2: string | null } & Record<string, unknown>>('omniHarness.init()');
      (result.modes as unknown[]).push({ ...mode, version: browser.version, sandbox: browser.sandbox, info });
      log(`${mode.id}: ${browser.version}, WebGL2 ${info.webgl2 ?? 'unavailable'}`);
      const backends: Backend[] = [...(i === 0 ? (['raster'] as const) : []), ...(info.webgl2 === null ? [] : (['webgl'] as const))];
      for (const backend of backends) {
        for (const name of SCENES) {
          const run = await measure(page, mode, backend, name);
          runs.push(run);
          log(
            `  ${backend.padEnd(6)} ${name.padEnd(6)} ${run.identical}/${run.frames.length} identical, SSIM min ${run.minSsim.toFixed(5)} mean ${run.meanSsim.toFixed(5)}, max diff ${run.maxDiff}, ${run.meanDifferingPercent.toFixed(2)}% px differ, draw ${run.drawMs.mean.toFixed(1)} ms`,
          );
          if (backend === 'raster' && run.identical !== run.frames.length) failures.push(`raster ${name} is not identical`);
        }
      }
      if (!exportDone && info.webgl2 !== null) {
        exportDone = true;
        const exports: Record<string, unknown>[] = [];
        for (const [name, withAudio] of [
          ['shapes', false],
          ['sound', true],
        ] as const) {
          const meta = await page.evaluate<Record<string, unknown>>(
            `omniHarness.exportScene(${JSON.stringify(name)}, 'webgl', ${withAudio})`,
          );
          const bytes = await page.bytes('omniHarness.exported()');
          const file = join(OUT, `${name}-browser.mp4`);
          writeFileSync(file, bytes);
          const probe = ffprobe(file);
          const ir = compositions[name];
          const streams = (probe.streams ?? []) as Record<string, unknown>[];
          const v = streams.find((s) => s.codec_type === 'video') ?? {};
          const a = streams.find((s) => s.codec_type === 'audio');
          const ok =
            Number(v.nb_read_frames) === ir.durationFrames &&
            v.width === ir.width &&
            v.height === ir.height &&
            v.r_frame_rate === `${ir.fps.num}/${ir.fps.den}` &&
            (!withAudio || (a !== undefined && a.sample_rate === '48000' && a.channels === 2));
          if (!ok) failures.push(`export ${name} does not match the composition`);
          const mid = Math.floor(ir.durationFrames / 2);
          const node = await createFrameRenderer(ir, { assets: { baseDir: SPINE } });
          const reference = node.render(mid).slice();
          node.dispose();
          const decoded = compareRgba(reference, decodeFrame(file, mid, ir.width, ir.height), ir.width, ir.height);
          exports.push({ scene: name, file: file.slice(ROOT.length + 1), ...meta, probe, ok, decodedFrame: { frame: mid, ...decoded } });
          log(
            `  export ${name}: ${meta.codecString} ${v.width}x${v.height} ${v.r_frame_rate}, ${v.nb_read_frames} frames${a === undefined ? '' : `, ${a.codec_name} ${a.sample_rate} Hz x${a.channels}`}, ${(Number(meta.msPerFrame) || 0).toFixed(1)} ms/frame, decoded frame ${mid} SSIM ${decoded.ssim.toFixed(4)}`,
          );
        }
        result.exports = exports;
      }
      if (!audioDone) {
        audioDone = true;
        const w = await page.evaluate<Record<string, unknown> & { frames: number; pageMixHash: string; workletHash: string }>(
          'omniHarness.worklet()',
        );
        const bytes = await page.bytes('omniHarness.audio()');
        const ir = compositions.sound;
        const offline = mixComposition(ir, { assets: await loadAudioAssets(ir, { baseDir: SPINE }) });
        const frames = offline.frames;
        const got = [
          new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + frames * 4)),
          new Float32Array(bytes.buffer.slice(bytes.byteOffset + frames * 4, bytes.byteOffset + frames * 8)),
        ];
        let differing = 0;
        let maxAbs = 0;
        const bitsA = new Uint32Array(frames);
        const bitsB = new Uint32Array(frames);
        for (let c = 0; c < 2; c++) {
          bitsA.set(new Uint32Array((offline.audio.channels[c] as Float32Array).slice().buffer));
          bitsB.set(new Uint32Array((got[c] as Float32Array).slice().buffer));
          for (let i = 0; i < frames; i++) {
            if (bitsA[i] !== bitsB[i]) {
              differing++;
              maxAbs = Math.max(maxAbs, Math.abs((offline.audio.channels[c] as Float32Array)[i] as number - (got[c] as Float32Array)[i]!));
            }
          }
        }
        const nodeHash = mixHash(offline.audio);
        const audio = {
          ...w,
          nodeFrames: frames,
          nodeMixHash: nodeHash,
          bitIdentical: w.frames === frames && differing === 0,
          differingSamples: differing,
          maxAbsDiff: maxAbs,
          pageMixMatchesNode: w.pageMixHash === nodeHash,
        };
        result.audio = audio;
        if (!audio.bitIdentical) failures.push('the worklet output differs from the offline mix');
        log(
          `  worklet: ${frames} frames, ${differing} differing samples, worklet ${w.workletHash.slice(0, 16)} node ${nodeHash.slice(0, 16)}, page mix ${audio.pageMixMatchesNode ? 'equal' : 'different'}, ${(Number(w.realtime) || 0).toFixed(1)}x realtime`,
        );
      }
      if (!playerDone && info.webgl2 !== null) {
        playerDone = true;
        result.player = await page.evaluate('omniHarness.player(1.5)');
        log(`  player: ${JSON.stringify(result.player)}`);
      }
      if (page.log.length > 0) (result.modes as Record<string, unknown>[]).at(-1)!.pageLog = page.log.slice(0, 50);
      await page.close();
    } catch (error) {
      failures.push(`${mode.id}: ${(error as Error).message}`);
      log(`${mode.id} failed: ${(error as Error).stack ?? error}`);
    } finally {
      await browser?.close();
    }
  }
} finally {
  await server.close();
}

result.failures = failures;
result.requests = server.requests.filter((r) => r.status !== 200);
writeFileSync(join(OUT, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
log(`wrote ${join(OUT, 'result.json')}`);
if (failures.length > 0) {
  process.stderr.write(`${failures.join('\n')}\n`);
  process.exit(1);
}
