/**
 * Headless measurement of the live demo (T21): bundles examples/live/page.ts,
 * serves it from 127.0.0.1, runs one headless Brave on SwiftShader with
 * autoplay allowed, and calls window.omniLive.measure(): a lesson on the
 * fake model and fake speech, a barge-in mid-word, a late image that holds
 * the narration, and two more turns. Times are read on the page's real
 * AudioContext clock. Then it writes the recorded session as a JSON scene
 * (session.json, voice.wav, tile.png) for `omni render`.
 *
 *   node examples/live/run.ts [--browser <chromium>] [--out <dir>]
 *
 * Results: <out>/result.json (default $KIROCREW_SCRATCH/live, else out/live).
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@omni/core';
import { percentile } from '@omni/live';
import { bundle, findChromium, launch, SWIFTSHADER_FLAGS, serveStatic } from '@omni/parity';
import { printScene, sceneText } from '@omni/scene';
import '@omni/text';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const OUT = resolve(option('--out', join(process.env.KIROCREW_SCRATCH ?? join(ROOT, 'out'), 'live')));
const BUNDLE = join(OUT, 'bundle');
const SESSION = join(OUT, 'session');
const BINARY = findChromium(args.includes('--browser') ? option('--browser', '') : '/usr/lib/brave-browser/brave');
const log = (line: string) => process.stdout.write(`${line}\n`);

/** Wait until this machine has `mb` of memory available (one browser at a time, others may be running). */
async function waitForMemory(mb: number) {
  for (let i = 0; i < 120; i++) {
    const info = readFileSync('/proc/meminfo', 'utf8');
    const available = Number(/MemAvailable:\s+(\d+)/.exec(info)?.[1] ?? 0) / 1024;
    if (available >= mb) return available;
    log(`waiting for memory: ${Math.round(available)} MB available, need ${mb}`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
  throw new Error('not enough free memory for a browser');
}

mkdirSync(SESSION, { recursive: true });
const built = await bundle({ entries: { page: join(HERE, 'page.ts') }, outDir: BUNDLE });
copyFileSync(join(HERE, 'index.html'), join(BUNDLE, 'index.html'));
log(
  `bundled ${built.files.map((f) => `${f.name} ${Math.round(f.bytes / 1024)} KiB`).join(', ')} in ${Math.round(built.ms)} ms`,
);

const renderPkg = createRequire(import.meta.url).resolve('@omni/render/package.json');
const canvasKitDir = dirname(createRequire(renderPkg).resolve('canvaskit-wasm/full'));
const server = await serveStatic([
  { prefix: '/', dir: BUNDLE },
  { prefix: '/canvaskit/', dir: canvasKitDir },
  { prefix: '/fonts/', dir: join(ROOT, 'packages/text/fonts') },
  { prefix: '/media/', dir: join(ROOT, 'examples/spine/assets') },
]);

type Measured = {
  metrics: {
    turn: number;
    firstAudio: number | null;
    firstText: number | null;
    sentences: number;
    holds: number;
    waited: number;
    held: number;
    underruns: number;
    maxLookahead: number;
    interrupted: boolean;
    interruptedAt: number | null;
    cues: { fired: number; dropped: number; cancelled: number; errorsMs: number[] };
  }[];
  cues: { status: string; error: number; verb: string; turn: number }[];
  fade: {
    rampMs: number | null;
    levelBefore: number;
    silentAfterMsContext: number | null;
    silentAfterMsWall: number | null;
  };
  drawErrorsMs: (number | null)[];
  audio: { outputLatency: number; baseLatency: number };
  [key: string]: unknown;
};

let result: Record<string, unknown> = {};
try {
  const available = await waitForMemory(1500);
  log(`memory available: ${Math.round(available)} MB`);
  const browser = await launch({ binary: BINARY, profile: join(OUT, 'profile'), flags: SWIFTSHADER_FLAGS });
  try {
    const page = await browser.open(`${server.origin}/index.html?harness`, 1280, 900);
    await page.waitFor('globalThis.omniLive', 60_000);
    const info = await page.evaluate<Record<string, unknown>>('omniLive.init()');
    log(`${browser.version}: ${JSON.stringify(info)}`);
    let measured: Measured;
    try {
      measured = await page.evaluate<Measured>('omniLive.measure({ interruptAt: 2, into: 0.5, assetDelay: 7.5 })', {
        timeoutMs: 180_000,
      });
    } catch (error) {
      log(
        page.log
          .filter((l) => !l.startsWith('exception') || !page.log.includes(l, page.log.indexOf(l) + 1))
          .slice(-80)
          .join('\n'),
      );
      throw error;
    }
    const composition = await page.evaluate<string>('omniLive.composition()');
    const voice = await page.bytes('omniLive.voice()');
    if (page.log.some((l) => l.startsWith('exception') || l.startsWith('error'))) log(page.log.join('\n'));
    await page.close();

    // The recording, as a JSON scene that `omni render` reads.
    const ir = parse(composition);
    writeFileSync(join(SESSION, 'session.ir.json'), `${composition}\n`);
    writeFileSync(join(SESSION, 'session.json'), sceneText(printScene(ir)));
    writeFileSync(join(SESSION, 'voice.wav'), voice);
    copyFileSync(join(ROOT, 'examples/spine/assets/tile.png'), join(SESSION, 'tile.png'));

    const fired = measured.cues.filter((c) => c.status === 'fired').map((c) => c.error * 1000);
    const draw = measured.drawErrorsMs.filter((e): e is number => e !== null);
    const firstAudio = measured.metrics.map((m) => m.firstAudio).filter((v): v is number => v !== null);
    const summary = {
      firstAudioMs: firstAudio.map((v) => Math.round(v * 1000)),
      firstAudioP50Ms: Math.round((percentile(firstAudio, 50) ?? 0) * 1000),
      cueErrorMs: {
        count: fired.length,
        p50: percentile(fired, 50),
        p95: percentile(fired, 95),
        max: Math.max(...fired),
        min: Math.min(...fired),
      },
      drawErrorMs: { count: draw.length, p50: percentile(draw, 50), p95: percentile(draw, 95), max: Math.max(...draw) },
      fade: measured.fade,
      outputLatencyMs: Math.round(measured.audio.outputLatency * 1000),
      holds: measured.metrics.map((m) => m.holds),
      held: measured.metrics.map((m) => Number(m.held.toFixed(3))),
      waited: measured.metrics.map((m) => Number(m.waited.toFixed(3))),
      lookahead: measured.metrics.map((m) => m.maxLookahead),
      underruns: measured.metrics.map((m) => m.underruns),
      interrupted: measured.metrics.map((m) => m.interrupted),
      cancelled: measured.metrics.map((m) => m.cues.cancelled),
      dropped: measured.metrics.map((m) => m.cues.dropped),
    };
    result = {
      date: new Date().toISOString(),
      browser: browser.version,
      binary: BINARY,
      flags: browser.flags,
      info,
      summary,
      measured,
    };
    log(JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
  writeFileSync(join(OUT, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  log(`wrote ${join(OUT, 'result.json')} and ${join(SESSION, 'session.json')}`);
}
