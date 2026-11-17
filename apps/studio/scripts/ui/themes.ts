/**
 * The theme gallery (T23b): ten cards with their stills and contrast results, a live preview in one card at a time,
 * "Use this theme" putting a theme on the studio canvas, a phone screen, and the page under every page theme.
 */
import { check, login, scenario, type Ui } from './harness.ts';
import { setPageTheme, waitDrawn } from './studio.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const BUILT_INS = [
  'terminal',
  'clay',
  'swiss',
  'blueprint',
  'chalk',
  'noir',
  'newsroom',
  'playful',
  'scientific',
  'paper',
];

/** Open the gallery signed in, with the page theme and the studio's saved choice set. */
async function openThemes(ui: Ui, page: string): Promise<void> {
  await login(ui);
  await ui.eval(
    `localStorage.setItem('omni.theme', ${JSON.stringify(page)}), localStorage.setItem('omni.studio', JSON.stringify({ scene: 'gallery', theme: 'clay' })), true`,
  );
  await ui.page.evaluate('location.assign("/themes")', { awaitPromise: false });
  await ui.page.waitFor(`document.querySelectorAll('.theme-card').length === 10`, 30_000);
}

const card = (id: string) => `.theme-card:has(img[src$="/${id}.png"])`;

scenario('themes-gallery', async (open) => {
  const ui = await open(1440, 900, '/themes');
  await openThemes(ui, 'clay');
  check((await ui.text('main h1')) === 'Themes', 'the Themes page opens with its own heading');
  const names = await ui.eval<string[]>(
    `[...document.querySelectorAll('.theme-card img')].map((i) => i.src.split('/').pop().replace('.png', ''))`,
  );
  check(
    [...names].sort().join() === [...BUILT_INS].sort().join(),
    `the ten built-in themes are listed (${names.join(', ')})`,
  );
  check((await ui.text('.library-head .chip')).includes('10 of 10 pass WCAG AA'), 'the page says all ten pass WCAG AA');

  // Every still loads (they load as they come near the screen).
  for (const id of BUILT_INS) {
    await ui.eval(
      `document.querySelector(${JSON.stringify(`${card(id)} img`)}).scrollIntoView({ block: 'center' }), true`,
    );
    await ui.page.waitFor(
      `(() => { const i = document.querySelector(${JSON.stringify(`${card(id)} img`)}); return i.complete && i.naturalWidth === 1280; })()`,
      20_000,
    );
  }
  check(true, 'all ten stills load at 1280 px');
  await ui.eval('window.scrollTo(0, 0), true');
  const verdicts = await ui.eval<string[]>(
    `[...document.querySelectorAll('.contrast-verdict')].map((e) => e.textContent.trim().split(' · ')[0])`,
  );
  check(
    verdicts.length === 10 && verdicts.every((v) => v === 'All 16 text pairs pass WCAG AA'),
    `each card reports its contrast results (${verdicts[0]})`,
  );
  await ui.shot('56-themes-1440-light');
  await ui.axe('themes-gallery');

  // The table behind the verdict.
  await ui.click(`${card('noir')} summary`);
  await ui.page.waitFor(
    `document.querySelector(${JSON.stringify(`${card('noir')} .contrast-table`)})?.getClientRects().length > 0`,
    5000,
  );
  const rows = await ui.eval<number>(
    `document.querySelectorAll(${JSON.stringify(`${card('noir')} .contrast-table tbody tr`)}).length`,
  );
  check(rows === 16, `the contrast table lists all 16 pairs (${rows})`);
  await ui.shot('57-themes-contrast-1440-light', card('noir'));
  await ui.axe('themes-contrast');

  // One live preview at a time.
  await ui.click(`${card('noir')} .theme-actions .btn:not(.btn-primary)`);
  await ui.page.waitFor(
    `document.querySelector(${JSON.stringify(`${card('noir')} .theme-canvas`)}) !== null && !document.querySelector(${JSON.stringify(`${card('noir')} .theme-canvas[data-pending]`)})`,
    150_000,
  );
  check(
    await ui.eval<boolean>(
      `document.querySelector(${JSON.stringify(`${card('noir')} .theme-actions .btn[aria-pressed]`)}).getAttribute('aria-pressed') === 'true'`,
    ),
    'the card says its preview is on',
  );
  const label = await ui.eval<string>(
    `document.querySelector(${JSON.stringify(`${card('noir')} .btn-icon`)}).getAttribute('aria-label')`,
  );
  check(label === 'Pause the preview', `the preview plays (${label})`);
  await sleep(1500);
  await ui.shot('58-themes-preview-1440-light', card('noir'));
  await ui.click(`${card('noir')} .btn-icon`);
  check(
    (await ui.eval<string>(
      `document.querySelector(${JSON.stringify(`${card('noir')} .btn-icon`)}).getAttribute('aria-label')`,
    )) === 'Play the preview',
    'the preview can be paused',
  );
  await ui.click(`${card('swiss')} .theme-actions .btn:not(.btn-primary)`);
  await ui.page.waitFor(
    `document.querySelectorAll('.theme-canvas').length === 1 && document.querySelector(${JSON.stringify(`${card('swiss')} .theme-canvas`)}) !== null && !document.querySelector('.theme-canvas[data-pending]')`,
    60_000,
  );
  check(true, 'starting another preview ends the first (one canvas)');
  await ui.axe('themes-preview');
  await ui.keyboard('themes 1440', 160);
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);

  // Use this theme: it lands on the studio canvas.
  await ui.click(`${card('blueprint')} .btn-primary`);
  await ui.page.waitFor(`location.pathname === '/studio'`, 10_000);
  await waitDrawn(ui);
  await ui.page.waitFor(
    `document.querySelector('.stage-host canvas')?.getAttribute('aria-label')?.includes('blueprint')`,
    60_000,
  );
  check(
    (await ui.eval<string>(`document.querySelector('#scene-theme').value`)) === 'blueprint',
    'the studio canvas wears the theme that was chosen',
  );
  await sleep(1200);
  await ui.shot('59-studio-blueprint-1440-light');
  await ui.page.evaluate('history.back()', { awaitPromise: false });
  await ui.page.waitFor(`document.querySelectorAll('.theme-card').length === 10`, 30_000);
  const inUse = await ui.eval<string[]>(
    `[...document.querySelectorAll('.theme-card[data-in-use="true"] img')].map((i) => i.src.split('/').pop())`,
  );
  check(inUse.join() === 'blueprint.png', `the card of the theme in use says so (${inUse.join()})`);
});

scenario('themes-narrow', async (open) => {
  const ui = await open(375, 740, '/themes');
  await openThemes(ui, 'clay-night');
  await ui.eval(`document.querySelector(${JSON.stringify(`${card('terminal')} summary`)}).click(), true`);
  await sleep(300);
  await ui.shot('60-themes-375-dark');
  await ui.shot('61-themes-375-dark-contrast', card('terminal'));
  await ui.axe('themes-375');
  const overflow = await ui.eval<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(overflow <= 0, `no sideways scroll at 375 px (${overflow} px over)`);
  await ui.keyboard('themes 375', 160);
  await setPageTheme(ui, 'clay');
  await ui.page.waitFor(`document.querySelectorAll('.theme-card').length === 10`, 30_000);
  await ui.shot('66-themes-375-light');
  await ui.axe('themes-375-light');
});

/** The page and its cards stay readable under every page theme, and so does the button that deletes. */
scenario('themes-page-themes', async (open) => {
  const ui = await open(1440, 900, '/themes');
  await openThemes(ui, 'clay');
  const ids = [
    'clay',
    'clay-night',
    'paper',
    'swiss',
    'newsroom',
    'scientific',
    'playful',
    'chalk',
    'noir',
    'blueprint',
    'terminal',
  ];
  for (const id of ids) {
    await ui.eval(`localStorage.setItem('omni.theme', ${JSON.stringify(id)}), true`);
    await ui.page.evaluate('location.reload()', { awaitPromise: false });
    await ui.page.waitFor(`document.querySelectorAll('.theme-card').length === 10`, 30_000);
    if (id === 'clay-night') await ui.shot('65-themes-1440-dark');
    // A delete button, put where axe can measure it: it only shows in another state.
    await ui.eval(
      `(() => { const b = document.createElement('button'); b.className = 'btn btn-danger'; b.id = 'probe-danger'; b.textContent = 'Delete'; document.querySelector('main').prepend(b); return true; })()`,
    );
    await ui.axe(`themes-page-${id}`);
    await ui.eval(`document.getElementById('probe-danger')?.remove(), true`);
  }
  await ui.eval(`localStorage.removeItem('omni.theme'), true`);
});
