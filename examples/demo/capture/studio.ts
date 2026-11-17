/**
 * Captures the studio's canvas for the demo (T35b): two clips of numbered 1280x800 PNG frames in
 * `out/demo/footage/`, taken by one headless browser on `pnpm -F @omni/studio dev:fake` (127.0.0.1).
 *
 *   studio-tour    the "Anchored timing" scene: it plays frame by frame (the playhead steps three frames between
 *                  frames taken, so the clip is the scene at 10 frames a second), the marker lane is walked with
 *                  `]`, and the inspector reads a node at two playheads.
 *   studio-themes  the theme gallery scene under six scene themes; the playhead and the play state stay put
 *                  across each switch.
 *
 * The page is shown at 80% (CSS zoom) so the timeline, the inspector and the canvas fit in 1280x800 at full
 * sharpness. Stepping by keys makes the capture deterministic: no frame depends on how fast the machine is.
 *
 *   DEMO_STUDIO_PASSWORD=<judge password> node examples/demo/capture/studio.ts [studio-tour|studio-themes]
 */
import { fileURLToPath } from 'node:url';
import { Clip, Driver, FRAME, ORIGIN, openBrowser, signIn, sleep } from './drive.ts';

const password = process.env.DEMO_STUDIO_PASSWORD ?? '';
if (password === '') throw new Error('Set DEMO_STUDIO_PASSWORD to the judge password printed by dev:fake.');
const out = fileURLToPath(new URL('../../../out/demo/footage/', import.meta.url));
const scratch = process.env.KIROCREW_SCRATCH ?? '/tmp';
const only = process.argv[2];

const frameNow = async (d: Driver): Promise<number> => {
  const m = /frame (\d+) of/.exec(await d.text('.tl-frame'));
  return m === null ? Number.NaN : Number(m[1]);
};

/** Open the studio on a scene with the page at 80%, paused at frame 0 when asked. */
async function openScene(d: Driver, scene: string, theme: string | null): Promise<void> {
  await signIn(d, password);
  await d.eval(
    `localStorage.setItem('omni.theme', 'clay'), localStorage.setItem('omni.studio', ${JSON.stringify(JSON.stringify({ scene, theme }))}), true`,
  );
  await d.page.evaluate('location.assign("/studio")', { awaitPromise: false });
  await d.page.waitFor(`location.pathname === '/studio'`, 20_000);
  await d.page.waitFor(
    `document.querySelector('.stage-host canvas:not([data-pending="true"])') !== null && document.querySelector('.tl-track')?.getAttribute('aria-disabled') === 'false'`,
    150_000,
  );
  await d.eval(`document.documentElement.style.zoom = '0.8', true`);
  await sleep(600);
}

const isPlaying = (d: Driver) =>
  d.eval<boolean>(`document.querySelector('.tl-play').getAttribute('aria-label') === 'Pause'`);

async function pause(d: Driver): Promise<void> {
  if (await isPlaying(d)) await d.page.press('Space');
  await d.page.waitFor(`document.querySelector('.tl-play').getAttribute('aria-label') === 'Play'`, 5000);
}

/** Step the playhead forward by `n` frames and wait until the page shows it. */
async function step(d: Driver, n: number): Promise<void> {
  const target = (await frameNow(d)) + n;
  for (let i = 0; i < n; i++) await d.page.press('ArrowRight');
  await d.page.waitFor(`/frame ${target} of/.test(document.querySelector('.tl-frame').textContent)`, 5000);
  await d.settle();
  await sleep(40);
}

async function tour(d: Driver, clip: Clip): Promise<void> {
  await openScene(d, 'anchors', null);
  await pause(d);
  await d.page.press('Home');
  await sleep(300);
  clip.start();
  clip.notes.scene = 'anchors';
  clip.notes.play = [];
  await clip.shot(d, 'open');
  // The scene plays: 3 frames of the scene between frames taken, 4 s at 10 frames a second.
  const total = Number(/of (\d+)/.exec(await d.text('.tl-frame'))?.[1] ?? 120);
  const marks: Record<string, number> = { playFrom: clip.frames.length };
  for (let at = 0; at + 3 < total; at += 3) {
    await step(d, 3);
    await clip.shot(d, 'play');
  }
  marks.playTo = clip.frames.length;
  // The marker lane: jump to each named moment.
  await d.page.press('Home');
  await sleep(300);
  marks.markersFrom = clip.frames.length;
  for (let i = 0; i < 3; i++) {
    await d.page.press(']');
    await d.settle();
    await sleep(350);
    await clip.shot(d, 'marker');
  }
  marks.markersTo = clip.frames.length;
  // The inspector: pick the runner, read it at the start and the end.
  await d.page.press('Home');
  await sleep(300);
  await d.click('.tree-row[data-key="runner"]');
  await d.page.waitFor(`document.querySelector('.detail-id')?.textContent === 'runner'`, 10_000);
  await d.eval('document.activeElement?.blur(), true');
  await sleep(500);
  marks.inspectFrom = clip.frames.length;
  await clip.shot(d, 'inspect');
  await d.page.press('End');
  await d.page.waitFor(
    `Number([...document.querySelectorAll('.props > div')].find((r) => r.querySelector('dt')?.textContent === 'x')?.querySelector('dd')?.textContent) > 1700`,
    10_000,
  );
  await sleep(500);
  await clip.shot(d, 'inspect');
  marks.inspectTo = clip.frames.length;
  clip.notes.marks = marks;
}

const THEMES = ['clay', 'noir', 'terminal', 'chalk', 'swiss', 'blueprint'] as const;

async function themes(d: Driver, clip: Clip): Promise<void> {
  await openScene(d, 'gallery', null);
  await pause(d);
  await d.page.press('Home');
  await sleep(200);
  // Start a little way in, where the title is already on the canvas, then keep stepping through every switch.
  for (let i = 0; i < 6; i++) await step(d, 5);
  await d.page.press('Space'); // play: the playhead keeps moving through every switch
  clip.start();
  clip.notes.scene = 'gallery';
  const marks: Record<string, { from: number; to: number }> = {};
  for (const theme of THEMES) {
    const from = clip.frames.length;
    if (theme !== 'clay') {
      await d.choose('scene-theme', theme);
      await d.page.waitFor(
        `document.querySelectorAll('.stage-host canvas').length === 1 && !document.querySelector('.stage-busy') && document.querySelector('.stage-host canvas')?.getAttribute('aria-label')?.includes(${JSON.stringify(theme)})`,
        60_000,
      );
    }
    for (let i = 0; i < 5; i++) {
      await clip.shot(d, theme);
      await sleep(60);
    }
    marks[theme] = { from, to: clip.frames.length };
  }
  clip.notes.themes = marks;
}

const browser = await openBrowser({ profile: `${scratch}/demo-capture-profile` });
try {
  for (const [name, run] of [
    ['studio-tour', tour],
    ['studio-themes', themes],
  ] as const) {
    if (only !== undefined && only !== name) continue;
    const page = await browser.open(`${ORIGIN}/`, FRAME.width, FRAME.height);
    try {
      const clip = new Clip(`${out}${name}`);
      await run(new Driver(page), clip);
      clip.save();
      console.log(`${name}: ${clip.frames.length} frames in ${clip.dir}`);
    } finally {
      await page.close().catch(() => undefined);
    }
  }
} finally {
  await browser.close();
}
