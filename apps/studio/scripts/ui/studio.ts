/**
 * Studio canvas scenarios (T23b): play a scene, keep the timeline smooth, scrub and step, switch the theme live, read
 * nodes in the inspector, markers for anchors, shortcuts, reduced motion, a phone screen. Everything runs on the
 * example scenes served by dev:fake; nothing leaves 127.0.0.1.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { check, login, scenario, type Ui } from './harness.ts';

/** `0:01.20` to seconds. */
export const seconds = (clock: string): number => {
  const m = /^(\d+):(\d\d)\.(\d\d)$/.exec(clock.trim());
  return m === null ? Number.NaN : Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 100;
};

export const readout = async (ui: Ui): Promise<number> => seconds(await ui.text('.tl-time output'));
export const frameNow = async (ui: Ui): Promise<number> => {
  const m = /frame (\d+) of (\d+)/.exec(await ui.text('.tl-frame'));
  return m === null ? Number.NaN : Number(m[1]);
};
export const isPlaying = (ui: Ui) =>
  ui.eval<boolean>(`document.querySelector('.tl-play').getAttribute('aria-label') === 'Pause'`);
const pause = async (ui: Ui) => {
  if (await isPlaying(ui)) await ui.page.press('Space');
  await ui.page.waitFor(`document.querySelector('.tl-play').getAttribute('aria-label') === 'Play'`, 5000);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const hashOf = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Open the studio on a scene (and the page theme), signed in, and wait until its canvas has drawn. */
export async function openStudio(
  ui: Ui,
  options: { scene: string; theme?: string | null; page?: string } = { scene: 'gallery' },
): Promise<void> {
  await login(ui);
  await ui.eval(
    `localStorage.setItem('omni.theme', ${JSON.stringify(options.page ?? 'clay')}), localStorage.setItem('omni.studio', ${JSON.stringify(
      JSON.stringify({ scene: options.scene, theme: options.theme ?? null }),
    )}), true`,
  );
  await ui.page.evaluate('location.assign("/studio")', { awaitPromise: false });
  await ui.page.waitFor(`location.pathname === '/studio'`, 20_000);
  await waitDrawn(ui);
}

/** The canvas on screen has drawn its first frame, and the timeline is live. */
export async function waitDrawn(ui: Ui): Promise<void> {
  await ui.page.waitFor(
    `document.querySelector('.stage-host canvas:not([data-pending="true"])') !== null && document.querySelector('.tl-track')?.getAttribute('aria-disabled') === 'false'`,
    150_000,
  );
}

/** Switch the page's own theme (the chrome, not the scene's), as the theme menu does, and wait for the page. */
export async function setPageTheme(ui: Ui, id: string): Promise<void> {
  await ui.eval(`localStorage.setItem('omni.theme', ${JSON.stringify(id)}), true`);
  await ui.page.evaluate('location.reload()', { awaitPromise: false });
  await ui.see('.topbar');
}

/** Choose from a select as a person does, then wait for what it triggers. */
export async function choose(ui: Ui, id: string, value: string): Promise<void> {
  await ui.eval(
    `(() => { const s = document.querySelector(${JSON.stringify(`#${id}`)}); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
  );
}

/** Click a node row of the inspector's tree by the node's id. */
export async function pickNode(ui: Ui, id: string): Promise<void> {
  const row = `.tree-row[data-key=${JSON.stringify(id)}]`;
  await ui.page.waitFor(`document.querySelector(${JSON.stringify(row)}) !== null`, 20_000);
  await ui.click(row);
  await ui.page.waitFor(`document.querySelector('.detail-id')?.textContent === ${JSON.stringify(id)}`, 10_000);
}

const detailValue = (ui: Ui, name: string) =>
  ui.eval<string>(
    `(() => { const row = [...document.querySelectorAll('.props > div')].find((d) => d.querySelector('dt')?.textContent === ${JSON.stringify(name)}); return row?.querySelector('dd')?.textContent ?? ''; })()`,
  );

scenario('studio-canvas', async (open) => {
  const ui = await open(1440, 900, '/studio');
  await openStudio(ui, { scene: 'gallery' });
  check((await ui.text('main h1')) === 'Studio', 'the Studio page opens with its own heading');
  check(
    (await ui.eval<string>(`document.querySelector('#scene').value`)) === 'gallery',
    'the theme gallery scene is open',
  );
  check(await isPlaying(ui), 'the scene plays when it opens');
  await ui.page.waitFor(`document.querySelectorAll('.tree-row').length > 3`, 20_000);

  // Smooth: while it plays, the playhead moves every animation frame and nothing of the timeline's structure is
  // re-rendered (no child added or removed in the transport, the marker lane or the tools).
  const sample = await ui.page.evaluate<{
    frames: number;
    positions: number;
    mutations: number;
  }>(`new Promise((resolve) => {
    let mutations = 0;
    const watch = new MutationObserver((list) => { mutations += list.length; });
    for (const sel of ['.tl-transport', '.tl-lane', '.tl-tools']) {
      watch.observe(document.querySelector(sel), { subtree: true, childList: true, attributes: true, characterData: true });
    }
    const head = document.querySelector('.tl-head');
    const seen = new Set();
    let frames = 0;
    const end = performance.now() + 1500;
    const tick = () => {
      frames++;
      seen.add(head.style.transform);
      if (performance.now() < end) requestAnimationFrame(tick);
      else { watch.disconnect(); resolve({ frames, positions: seen.size, mutations }); }
    };
    requestAnimationFrame(tick);
  })`);
  check(
    sample.positions >= Math.min(20, sample.frames * 0.5),
    `the playhead moves on the animation frames (${sample.positions} positions in ${sample.frames} frames)`,
  );
  check(
    sample.mutations <= 2,
    `playing does not re-render the transport, the markers or the tools (${sample.mutations} changes in 1.5 s)`,
  );

  await pause(ui);
  check(!(await isPlaying(ui)), 'Space pauses');
  const here = await frameNow(ui);
  await ui.page.press('ArrowRight');
  check(
    (await frameNow(ui)) === here + 1,
    `the right arrow steps one frame forward (${here} -> ${await frameNow(ui)})`,
  );
  await ui.page.press('ArrowLeft');
  check((await frameNow(ui)) === here, 'the left arrow steps one frame back');
  await ui.page.press('Home');
  check((await readout(ui)) === 0, 'Home goes to the first frame');
  await ui.page.press('Shift+ArrowRight');
  check(Math.abs((await readout(ui)) - 1) < 0.04, `Shift and the right arrow skip one second (${await readout(ui)})`);
  await ui.page.press('End');
  check(Math.abs((await readout(ui)) - 4) < 0.04, `End goes to the last frame (${await readout(ui)})`);

  // Scrub with the pointer: press at a quarter of the track, drag to three quarters.
  const box = await ui.eval<{ x: number; y: number; w: number }>(
    `(() => { const r = document.querySelector('.tl-track').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; })()`,
  );
  await ui.page.mouse('move', box.x + box.w * 0.25, box.y);
  await ui.page.mouse('down', box.x + box.w * 0.25, box.y);
  await ui.page.mouse('move', box.x + box.w * 0.5, box.y);
  await ui.page.mouse('move', box.x + box.w * 0.75, box.y);
  await ui.page.mouse('up', box.x + box.w * 0.75, box.y);
  const scrubbed = await readout(ui);
  check(Math.abs(scrubbed - 3) < 0.1, `dragging the track moves the playhead to where it is let go (${scrubbed} s)`);
  check(!(await isPlaying(ui)), 'scrubbing a paused scene leaves it paused');
  const valueText = await ui.eval<string>(`document.querySelector('.tl-track').getAttribute('aria-valuetext')`);
  check(
    /of 0:04\.00, frame \d+ of 120/.test(valueText),
    `the slider reads out its value for a screen reader (${valueText})`,
  );

  // The inspector reads the node at the playhead.
  await pickNode(ui, 'label');
  check((await ui.text('.detail-verdict')).startsWith('Drawn'), 'a settled node is drawn at 3 s');
  const opacityLate = await detailValue(ui, 'opacity');
  // The tree keeps its own keys while it has focus; the shortcuts take over when focus leaves it.
  await ui.eval('document.activeElement?.blur(), true');
  await ui.page.press('Home');
  await ui.page.waitFor(`document.querySelector('.detail-verdict')?.textContent?.startsWith('Not drawn')`, 10_000);
  check(
    (await ui.text('.detail-verdict')).includes('has opacity 0'),
    `the same node at 0 s says why it is not drawn (${(await ui.text('.detail-verdict')).trim()})`,
  );
  check(
    opacityLate === '1' && (await detailValue(ui, 'opacity')) === '0',
    'its resolved opacity follows the playhead (1, then 0)',
  );
  await ui.page.press('End');
  await ui.page.press('Shift+ArrowLeft');
  await ui.page.waitFor(`document.querySelector('.detail-verdict')?.textContent?.startsWith('Drawn')`, 10_000);
  // At 3 s everything has settled and the caption is lit.
  const before = await ui.shot('40-studio-gallery-1440-light');
  await ui.axe('studio-gallery');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);

  // Switch the theme live: the playhead stays, the canvas is replaced, and it looks different.
  await ui.page.press('Home');
  await ui.page.press('Shift+ArrowRight');
  await ui.page.press('Shift+ArrowRight');
  const keptAt = await readout(ui);
  await choose(ui, 'scene-theme', 'noir');
  await ui.page.waitFor(
    `document.querySelectorAll('.stage-host canvas').length === 1 && document.querySelector('.stage-host canvas')?.getAttribute('aria-label')?.includes('noir')`,
    60_000,
  );
  await ui.page.waitFor(`!document.querySelector('.stage-busy')`, 20_000);
  const keptAfter = await readout(ui);
  check(Math.abs(keptAfter - keptAt) < 0.2, `the playhead stays put across a theme change (${keptAt} -> ${keptAfter})`);
  check(
    (await ui.eval<number>(`document.querySelectorAll('.stage-host canvas').length`)) === 1,
    'one canvas remains after the swap',
  );
  const noir = await ui.shot('41-studio-noir-1440-light');
  check(hashOf(noir) !== hashOf(before), 'the canvas looks different in another theme');
  await ui.axe('studio-noir');

  // Shortcuts.
  await ui.click('.tl-tools .pop-wrap button');
  await ui.see('.shortcut-panel');
  await sleep(400);
  check((await ui.text('.shortcut-panel')).includes('Play or pause'), 'the shortcut list names the keys');
  await ui.shot('42-studio-shortcuts-1440-light');
  await ui.axe('studio-shortcuts');
  await ui.page.press('Escape');

  await ui.keyboard('studio 1440', 120);
});

scenario('studio-markers', async (open) => {
  const ui = await open(1440, 900, '/studio');
  await openStudio(ui, { scene: 'anchors', page: 'clay-night' });
  await pause(ui);
  const count = await ui.eval<number>(`document.querySelectorAll('.tl-marker').length`);
  check(count === 4, `the anchors scene shows its four anchors as markers (${count})`);
  const kinds = await ui.eval<string>(
    `[...document.querySelectorAll('.tl-marker')].map((m) => m.dataset.kind).join(',')`,
  );
  check(kinds === 'marker,marker,event,marker', `a cue is told apart from a named moment (${kinds})`);
  await ui.click('.tl-marker[aria-label*="reveal"]');
  check(Math.abs((await readout(ui)) - 1.2) < 0.04, `clicking a marker goes to its time (${await readout(ui)})`);
  await ui.page.press(']');
  check(Math.abs((await readout(ui)) - 2.1) < 0.04, `] goes to the next marker (${await readout(ui)})`);
  await ui.page.press('[');
  check(Math.abs((await readout(ui)) - 1.2) < 0.04, `[ goes to the previous marker (${await readout(ui)})`);

  // The inspector follows an anchored node: the runner starts on "outro" at 3 s.
  await pickNode(ui, 'runner');
  await ui.eval('document.activeElement?.blur(), true');
  await ui.page.press('Home');
  await ui.page.waitFor(`document.querySelector('.detail-id')?.textContent === 'runner'`);
  await ui.page.waitFor(
    `[...document.querySelectorAll('.props > div')].some((d) => d.querySelector('dt')?.textContent === 'x')`,
  );
  const x0 = Number(await detailValue(ui, 'x'));
  await ui.page.press('End');
  await ui.page.waitFor(
    `Number([...document.querySelectorAll('.props > div')].find((d) => d.querySelector('dt')?.textContent === 'x')?.querySelector('dd')?.textContent) > 1700`,
    10_000,
  );
  const x1 = Number(await detailValue(ui, 'x'));
  check(
    x0 === 1360 && x1 === 1760,
    `the runner's x is read from the engine at the playhead (${x0} at 0 s, ${x1} at the end)`,
  );

  // The tree answers the keyboard.
  await ui.eval(`document.querySelector('.tree-row[tabindex="0"]').focus(), true`);
  await ui.page.press('ArrowUp');
  await ui.page.press('Enter');
  const picked = await ui.text('.detail-id');
  check(picked !== 'runner' && picked !== '', `arrow keys and Enter pick a node in the tree (${picked})`);

  await ui.eval(`document.querySelector('.tl-marker[aria-label*="pop"]').focus(), true`);
  await ui.shot('43-studio-markers-1440-dark');
  await ui.axe('studio-markers');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
});

scenario('studio-scenes', async (open) => {
  const ui = await open(1440, 900, '/studio');
  await openStudio(ui, { scene: 'shapes', page: 'chalk' });
  await pause(ui);
  // 333 dots: the tree shows the first twelve of a long list and a row that opens the rest.
  await ui.page.waitFor(`document.querySelectorAll('.tree-row').length > 3`, 20_000);
  await ui.page.press('Home');
  await ui.shot('44-studio-shapes-1440-chalk');
  const rows = await ui.eval<number>(`document.querySelectorAll('.tree-row').length`);
  check(rows < 40, `a scene with hundreds of nodes keeps its tree short (${rows} rows)`);
  await ui.axe('studio-shapes');
  // Each scene opens, and the vertical one takes the shape of a phone screen.
  for (const scene of ['layout', 'layout-vertical']) {
    await choose(ui, 'scene', scene);
    await ui.page.waitFor(
      `document.querySelector('#scene').value === ${JSON.stringify(scene)} && document.querySelectorAll('.stage-host canvas').length === 1 && !document.querySelector('.stage-busy') && !document.querySelector('.stage-host canvas[data-pending]')`,
      90_000,
    );
    await sleep(600);
    check(!(await ui.has('.notice')), `${scene} opens without a problem`);
  }
  const ratio = await ui.eval<number>(
    `(() => { const r = document.querySelector('.studio-stage').getBoundingClientRect(); return r.width / r.height; })()`,
  );
  check(Math.abs(ratio - 9 / 16) < 0.02, `the vertical scene gets a vertical stage (${ratio.toFixed(3)})`);
  await pause(ui);
  await ui.shot('45-studio-vertical-1440-chalk');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
});

scenario('studio-narrow', async (open) => {
  const ui = await open(375, 740, '/studio');
  await openStudio(ui, { scene: 'anchors', page: 'clay-night' });
  await pause(ui);
  await ui.page.press('ArrowRight');
  await ui.shot('46-studio-375-dark');
  await ui.axe('studio-375');
  const overflow = await ui.eval<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  const wide =
    overflow <= 0
      ? []
      : await ui.eval<string[]>(
          `[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))`,
        );
  check(
    overflow <= 0,
    `no sideways scroll at 375 px (${overflow} px over${wide.length > 0 ? `: ${wide.join(' | ')}` : ''})`,
  );
  await ui.shot('47-studio-375-dark-inspector', '.inspector');
  await ui.keyboard('studio 375', 120);
  await setPageTheme(ui, 'clay');
  await waitDrawn(ui);
  await pause(ui);
  await ui.page.press('ArrowRight');
  await ui.shot('62-studio-375-light');
  await ui.axe('studio-375-light');
});

scenario('studio-reduced-motion', async (open) => {
  const ui = await open(1440, 900, '/studio');
  await login(ui);
  await ui.page.emulateMedia({ 'prefers-reduced-motion': 'reduce' });
  await ui.eval(`localStorage.setItem('omni.studio', JSON.stringify({ scene: 'anchors', theme: null })), true`);
  await ui.page.evaluate('location.assign("/studio")', { awaitPromise: false });
  await ui.page.waitFor(`location.pathname === '/studio'`, 20_000);
  await waitDrawn(ui);
  await sleep(700);
  check(!(await isPlaying(ui)), 'with reduced motion the scene opens paused');
  const t = await readout(ui);
  check(t > 1 && t < 3, `it waits on a settled frame, not the first (${t} s)`);
  await ui.page.emulateMedia({ 'prefers-reduced-motion': 'no-preference' });
});

/** The user's saved renders, as the studio lists them. */
export const savedRenders = (ui: Ui) =>
  ui.page.evaluate<
    { id: string; title: string; bytes: number; width: number; height: number; content: string; contentType: string }[]
  >(`fetch('/api/renders').then((r) => r.json()).then((b) => b.renders.filter((x) => x.status === 'ready'))`);

scenario('studio-export', async (open) => {
  const ui = await open(1440, 900, '/studio');
  await openStudio(ui, { scene: 'anchors' });
  await pause(ui);
  const before = (await savedRenders(ui)).length;
  check(
    await ui.eval<boolean>(`document.querySelector('input[name="export-size"]:checked').value === '0.5'`),
    'export starts on half size',
  );
  await ui.shot('48-studio-export-1440-light', '.export');
  await ui.axe('studio-export-idle');

  // Saving fails once (the upload is refused at the network), and the file is still the person's: try again, or download it.
  await ui.eval(
    `(() => { const real = window.fetch; window.__realFetch = real; window.fetch = (input, init) => init?.method === 'PUT' ? Promise.reject(new TypeError('offline')) : real(input, init); return true; })()`,
  );
  await ui.click('.export-go');
  await ui.page.waitFor(`document.querySelector('[role="progressbar"]') !== null`, 60_000);
  await ui.shot('49-studio-export-progress-1440-light', '.export');
  await ui.axe('studio-export-progress');
  await ui.page.waitFor(`document.querySelector('.export .notice')?.textContent?.includes('not saved')`, 300_000);
  check(
    (await ui.text('.export .notice')).includes('could not be reached'),
    'a refused upload says the studio could not be reached',
  );
  check(
    await ui.eval<boolean>(`document.querySelector('.export a[download]')?.href.startsWith('blob:') === true`),
    'the finished video can still be downloaded when saving failed',
  );
  await ui.shot('50-studio-export-unsaved-1440-light', '.export');
  await ui.axe('studio-export-unsaved');
  check((await savedRenders(ui)).length === before, 'nothing was saved by the failed attempt');

  // Back online: Try saving again keeps the same file.
  await ui.eval('window.fetch = window.__realFetch, true');
  await ui.click('.export .notice .btn-primary');
  await ui.page.waitFor(
    `document.querySelector('.export .notice')?.textContent?.includes('Saved to your library')`,
    60_000,
  );
  const after = await savedRenders(ui);
  const mine = after[0];
  check(
    after.length === before + 1 && mine !== undefined,
    `the render is in the library (${before} -> ${after.length})`,
  );
  check(
    mine?.contentType === 'video/mp4' && mine.width === 960 && mine.height === 540 && mine.bytes > 20_000,
    `its record has the type, the size and the byte count of the file (${mine?.width}x${mine?.height}, ${mine?.bytes} B)`,
  );
  const file = await ui.page.evaluate<{ size: number; brand: string }>(
    `fetch(${JSON.stringify(mine?.content ?? '')}).then((r) => r.arrayBuffer()).then((b) => ({ size: b.byteLength, brand: new TextDecoder().decode(new Uint8Array(b, 4, 4)) }))`,
  );
  check(
    file.brand === 'ftyp' && file.size === mine?.bytes,
    `the file served is the MP4 that was exported (${file.size} bytes, ${file.brand})`,
  );
  const played = await ui.page.evaluate<{ w: number; h: number; d: number }>(
    `new Promise((resolve, reject) => { const v = document.createElement('video'); v.muted = true; v.onloadedmetadata = () => resolve({ w: v.videoWidth, h: v.videoHeight, d: v.duration }); v.onerror = () => reject(new Error('the video does not play')); v.src = ${JSON.stringify(mine?.content ?? '')}; })`,
  );
  check(
    played.w === 960 && played.h === 540 && Math.abs(played.d - 4) < 0.2,
    `the browser plays what was saved (${played.w}x${played.h}, ${played.d.toFixed(2)} s)`,
  );
  check(
    await ui.eval<boolean>(
      `document.querySelector('.export a[download]')?.getAttribute('href')?.endsWith('?download=1') === true`,
    ),
    'the saved render has a download link',
  );
  await ui.shot('51-studio-export-saved-1440-light', '.export');
  await ui.axe('studio-export-saved');

  // Cancel: no file, nothing saved.
  await ui.click('.export-go');
  await ui.page.waitFor(
    `Number(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')) > 3`,
    60_000,
  );
  await ui.click('.export .btn:not(.export-go):not(.btn-primary)');
  await ui.page.waitFor(`document.querySelector('.export')?.textContent?.includes('Export canceled')`, 30_000);
  await sleep(500);
  check((await savedRenders(ui)).length === before + 1, 'a canceled export saves nothing');
  check((await ui.has('.export .notice')) === false, 'a canceled export leaves no notice behind');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
});
