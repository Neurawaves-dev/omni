/**
 * The render library (T23b): an empty library, a real export from the studio landing in it, playing it, its download
 * link, deleting with a confirmation, a phone screen. The renders are made by the studio's own export in the browser
 * (and copies of that file under other titles), never by anything outside 127.0.0.1.
 */
import { check, login, scenario, type Ui } from './harness.ts';
import { savedRenders, setPageTheme, waitDrawn } from './studio.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A call to the studio's own routes from the signed-in page, with its CSRF token. */
const call = (ui: Ui, method: string, path: string) =>
  ui.page.evaluate<number>(
    `fetch('/api/auth/me').then((r) => r.json()).then((me) => fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, cache: 'no-store', headers: { 'x-csrf-token': me.csrf } })).then((r) => r.status)`,
  );

async function clearLibrary(ui: Ui): Promise<void> {
  for (const r of await savedRenders(ui)) await call(ui, 'DELETE', `/api/renders/${r.id}`);
}

/** Save a copy of a saved file under another title, as a second and third render. */
async function copyRender(ui: Ui, content: string, title: string): Promise<void> {
  await ui.page.evaluate(
    `(async () => {
      const me = await (await fetch('/api/auth/me')).json();
      const bytes = new Uint8Array(await (await fetch(${JSON.stringify(content)})).arrayBuffer());
      const made = await (await fetch('/api/renders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': me.csrf },
        body: JSON.stringify({ title: ${JSON.stringify(title)}, contentType: 'video/mp4', bytes: bytes.length, width: 960, height: 540, fps: 30, duration: 4 }),
      })).json();
      await fetch(made.upload, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'x-csrf-token': me.csrf }, body: bytes });
      return true;
    })()`,
  );
}

const cards = (ui: Ui) => ui.eval<number>(`document.querySelectorAll('.render-card').length`);
const titles = (ui: Ui) =>
  ui.eval<string[]>(`[...document.querySelectorAll('.render-title')].map((e) => e.textContent)`);

scenario('library', async (open) => {
  const ui = await open(1440, 900, '/library');
  await login(ui);
  await ui.eval(`localStorage.setItem('omni.theme', 'clay'), true`);
  await clearLibrary(ui);
  await ui.page.evaluate('location.assign("/library")', { awaitPromise: false });
  await ui.see('.library-empty');
  check((await ui.text('main h1')) === 'Library', 'the Library page opens with its own heading');
  check((await ui.text('.library-empty h2')) === 'No renders yet', 'an empty library says so and points to the studio');
  await ui.shot('52-library-empty-1440-light');
  await ui.axe('library-empty');
  await ui.keyboard('library empty');

  // A real export from the studio lands in the library.
  await ui.click('.library-empty .btn-primary');
  await ui.page.waitFor(`location.pathname === '/studio'`, 10_000);
  await ui.eval(`localStorage.setItem('omni.studio', JSON.stringify({ scene: 'anchors', theme: null })), true`);
  await ui.page.evaluate('location.assign("/studio")', { awaitPromise: false });
  await waitDrawn(ui);
  await ui.click('.export-go');
  await ui.page.waitFor(
    `document.querySelector('.export .notice')?.textContent?.includes('Saved to your library')`,
    300_000,
  );
  await ui.click('.export .notice .btn-primary');
  await ui.page.waitFor(`location.pathname === '/library'`, 10_000);
  await ui.see('.render-card');
  check((await cards(ui)) === 1, 'the exported render is in the library');
  const first = (await savedRenders(ui))[0];
  if (first === undefined) throw new Error('the export did not reach the library');
  check(
    (await titles(ui))[0] === 'Anchored timing in clay',
    `it carries the scene's name and theme (${(await titles(ui))[0]})`,
  );
  const facts = await ui.text('.render-meta .hint');
  check(
    facts.includes('960 × 540') && facts.includes('0:04.00'),
    `the card says its size and length (${facts.trim()})`,
  );
  await ui.page.waitFor(`document.querySelector('.thumb video')?.videoWidth > 0`, 30_000);
  check(true, 'the card shows a still from the video');

  // Two more renders, under other titles, so the list has some length.
  await copyRender(ui, first.content, 'Second take');
  await copyRender(ui, first.content, 'Third take');
  await ui.page.evaluate('location.reload()', { awaitPromise: false });
  await ui.page.waitFor(`document.querySelectorAll('.render-card').length === 3`, 20_000);
  check(
    (await titles(ui)).join('|') === 'Third take|Second take|Anchored timing in clay',
    `the newest is first (${(await titles(ui)).join('|')})`,
  );
  await ui.axe('library-list');
  await ui.keyboard('library 1440', 100);

  // Play.
  await ui.click('.render-card:last-child .btn-primary');
  await ui.page.waitFor(`document.querySelector('.library-video')?.videoWidth > 0`, 30_000);
  const video = await ui.eval<{ w: number; h: number; d: number; name: string }>(
    `(() => { const v = document.querySelector('.library-video'); return { w: v.videoWidth, h: v.videoHeight, d: v.duration, name: v.getAttribute('aria-label') }; })()`,
  );
  check(
    video.w === 960 && video.h === 540 && Math.abs(video.d - 4) < 0.2,
    `the player plays the saved render (${video.w}x${video.h}, ${video.d.toFixed(2)} s)`,
  );
  check(video.name === 'Anchored timing in clay', 'the player is named after the render');
  await sleep(500);
  await ui.shot('53-library-playing-1440-light');
  await ui.axe('library-player');
  await ui.click('.library-player .btn-icon');
  await ui.gone('.library-video');

  // Download: the link saves the file under its title, and it is the file that was exported.
  const download = await ui.page.evaluate<{ disposition: string; size: number; brand: string }>(
    `(() => { const a = [...document.querySelectorAll('.render-card')].at(-1).querySelector('a[download]'); return fetch(a.href).then(async (r) => { const b = await r.arrayBuffer(); return { disposition: r.headers.get('content-disposition'), size: b.byteLength, brand: new TextDecoder().decode(new Uint8Array(b, 4, 4)) }; }); })()`,
  );
  check(
    download.disposition === 'attachment; filename="anchored-timing-in-clay.mp4"' &&
      download.size === first.bytes &&
      download.brand === 'ftyp',
    `the download link gives the exported file as an attachment named after its title (${download.disposition}, ${download.size} B)`,
  );

  // The same list on a phone, in the dark.
  const phone = await open(375, 740, '/library');
  await phone.see('.render-card');
  await phone.eval(`localStorage.setItem('omni.theme', 'clay-night'), true`);
  await phone.page.evaluate('location.reload()', { awaitPromise: false });
  await phone.see('.render-card');
  await phone.page.waitFor(`document.querySelectorAll('.thumb video').length > 0`, 20_000).catch(() => undefined);
  await sleep(800);
  await phone.shot('54-library-375-dark');
  await phone.axe('library-375');
  const overflow = await phone.eval<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  );
  check(overflow <= 0, `no sideways scroll at 375 px (${overflow} px over)`);
  await phone.keyboard('library 375', 100);
  await setPageTheme(phone, 'clay');
  await phone.see('.render-card');
  await sleep(800);
  await phone.shot('64-library-375-light');
  await phone.axe('library-375-light');
  await phone.page.close();

  // The same list in the dark, at full width.
  await setPageTheme(ui, 'clay-night');
  await ui.page.waitFor(`document.querySelectorAll('.render-card').length === 3`, 20_000);
  await sleep(800);
  await ui.shot('63-library-1440-dark');
  await ui.axe('library-dark');

  // Delete asks first, keeps the keyboard on the safe choice, and removes only that render.
  await ui.click('.render-card:first-child .btn-ghost');
  await ui.see('.render-card:first-child fieldset');
  await ui.page.waitFor(`document.activeElement?.textContent?.trim() === 'Keep'`, 5000).catch(() => undefined);
  const focused = await ui.eval<string>(
    `document.activeElement?.tagName + ':' + document.activeElement?.textContent?.trim()`,
  );
  check(focused === 'BUTTON:Keep', `the confirmation puts the keyboard on Keep (${focused})`);
  await ui.shot('55-library-confirm-1440-light');
  await ui.axe('library-confirm');
  await ui.page.press('Enter');
  await ui.gone('.render-card fieldset');
  check((await cards(ui)) === 3, 'Keep keeps the render');
  await ui.click('.render-card:first-child .btn-ghost');
  await ui.click('.render-card:first-child .btn-danger');
  await ui.page.waitFor(`document.querySelectorAll('.render-card').length === 2`, 10_000);
  check(
    (await titles(ui)).join('|') === 'Second take|Anchored timing in clay',
    `only the chosen render went (${(await titles(ui)).join('|')})`,
  );
  check((await ui.text('[role="status"].sr-only')).includes('Deleted Third take.'), 'the deletion is announced');
  check((await savedRenders(ui)).length === 2, 'the server has two renders left');
  check(
    await ui.eval<boolean>(`document.activeElement?.closest('.render-card') !== null`),
    'focus moves to the next card after a delete',
  );
  for (let i = 0; i < 2; i++) {
    await ui.click('.render-card:first-child .btn-ghost');
    await ui.click('.render-card:first-child .btn-danger');
    await ui.page.waitFor(`document.querySelectorAll('.render-card').length === ${1 - i}`, 10_000);
  }
  await ui.see('.library-empty');
  check((await savedRenders(ui)).length === 0, 'deleting the last render leaves the library empty, on the server too');
  const gone = await call(ui, 'GET', first.content);
  check(gone === 404, `a deleted render is gone from the studio, file and all (${gone})`);
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
});
