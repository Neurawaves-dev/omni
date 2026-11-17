import { attempt, check, login, scenario, signOutIfNeeded } from './harness.ts';

scenario('sign-in', async (open) => {
  const ui = await open(1440, 900);
  await ui.see('#username');
  check((await ui.text('h1')).includes('Sign in'), 'the sign-in page asks to sign in');
  await ui.shot('01-signin-1440-light');
  await ui.axe('sign-in');
  await login(ui);
  check((await ui.text('main h1')) === 'Live lessons', 'signing in opens the live page');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
  await ui.shot('02-signed-in-1440-light');
});

scenario('theme-switch', async (open) => {
  const ui = await open(1440, 900);
  await login(ui);
  const theme = () => ui.eval<string>('document.documentElement.dataset.theme ?? "auto"');
  check((await theme()) === 'auto', 'the theme starts on "match system"');
  await ui.click('.topbar [aria-label^="Theme"]');
  await ui.see('.pop');
  await ui.shot('03-theme-menu-1440-light');
  await ui.click('.theme-row:has(input[value="clay-night"])');
  check((await theme()) === 'clay-night', 'choosing Clay Night sets the theme');
  const scheme = await ui.eval<string>('getComputedStyle(document.documentElement).colorScheme');
  check(scheme === 'dark', `Clay Night is a dark scheme (${scheme})`);
  await ui.shot('04-signed-in-1440-dark');
  await ui.axe('clay-night');
  await ui.page.evaluate('location.reload()', { awaitPromise: false });
  await ui.see('.topbar');
  check((await theme()) === 'clay-night', 'the choice survives a reload');
  await ui.page.press('Escape');
});

scenario('shell', async (open) => {
  const ui = await open(1440, 900, '/live');
  await login(ui);
  await ui.see('.nav');
  check((await ui.text('.nav [aria-current="page"]')).startsWith('Live'), 'the Live page is marked as current');
  const names = await ui.eval<string[]>(`[...document.querySelectorAll('.nav-link')].map((a) => a.textContent)`);
  check(names.join(',') === 'Live,Studio,Library,Themes', `the navigation lists the four pages (${names.join(',')})`);
  await ui.shot('05-shell-live-1440-light');
  await ui.axe('shell-live');
  await ui.keyboard('shell 1440');
  await ui.click('.budget-chip');
  await ui.see('.budget-panel');
  await ui.shot('06-budget-panel-1440-light');
  await ui.page.press('Escape');
  await ui.click('.account-button');
  await ui.see('.account-panel');
  await ui.shot('07-account-menu-1440-light');
  await ui.page.press('Escape');
  await ui.click('.nav-link[href="/library"]');
  await ui.see('.library');
  check((await ui.text('main h1')) === 'Library', 'the Library link opens the library');
  check((await ui.eval<string>('location.pathname')) === '/library', 'the address follows the page');
  await ui.page.waitFor(`document.querySelector('.library-empty, .render-grid') !== null`, 20_000);
  await ui.shot('08-library-1440-light');
  await ui.axe('shell-library');
  await ui.eval('history.back(), true');
  await ui.page.waitFor('location.pathname === "/live"');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
});

// T36a F14: a mistyped address opens the app (it used to answer with raw JSON); the API and missing files stay JSON.
scenario('unknown-route', async (open) => {
  const ui = await open(1440, 900, '/nope');
  await ui.see('#username, .topbar');
  check(
    (await ui.eval<string>('document.contentType')) === 'text/html',
    'an unknown page route answers with HTML, not JSON',
  );
  await login(ui);
  check((await ui.text('main h1')) === 'Live lessons', 'the app opens on an unknown route and shows the live page');
  await ui.shot('70-unknown-route-1440-light');
  await ui.axe('unknown-route');
  const asked = (path: string) =>
    ui.page.evaluate<string>(
      `fetch(${JSON.stringify(path)}).then((r) => r.status + ' ' + r.headers.get('content-type'))`,
    );
  const api = await asked('/api/nope');
  check(/^404 application\/json/.test(api), `/api/nope stays JSON (${api})`);
  const file = await asked('/assets/missing.js');
  check(/^404 application\/json/.test(file), `a missing file stays JSON (${file})`);
  const page = await asked('/nope');
  check(/^404 text\/html/.test(page), `the unknown page route is HTML with a 404 status (${page})`);
});

scenario('narrow', async (open) => {
  const ui = await open(375, 740, '/live');
  await login(ui);
  await ui.see('.nav');
  await ui.shot('09-shell-375-light');
  await ui.axe('shell-375');
  const overflow = await ui.eval<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(overflow <= 0, `no sideways scroll at 375 px (${overflow} px over)`);
  await ui.keyboard('shell 375');
  await ui.click('[aria-label^="Theme"]');
  await ui.see('.pop');
  await ui.shot('10-theme-menu-375-light');
});

scenario('dark', async (open) => {
  const ui = await open(1440, 900, '/live');
  await ui.page.emulateMedia({ 'prefers-color-scheme': 'dark' });
  await ui.eval('localStorage.removeItem("omni.theme"), location.reload(), true').catch(() => undefined);
  await login(ui);
  await ui.see('.topbar');
  const scheme = await ui.eval<string>('getComputedStyle(document.documentElement).colorScheme');
  check(scheme === 'dark', 'with a dark system, "match system" draws Clay Night');
  await ui.shot('11-shell-live-1440-dark');
  await ui.axe('shell-dark');
  await ui.page.emulateMedia({ 'prefers-color-scheme': 'light' });
});

scenario('sign-in-states', async (open) => {
  const ui = await open(1440, 900);
  await signOutIfNeeded(ui);
  check(
    (await ui.text('.notice')).includes('You are signed out') || !(await ui.has('.notice')),
    'signing out is acknowledged or silent',
  );
  await attempt(ui, 'judge', 'not-the-password');
  await ui.see('.notice[role="alert"]');
  check((await ui.text('.notice')).includes('That username or password is not right'), 'a wrong password is explained');
  check((await ui.eval<string>('document.activeElement?.id')) === 'username', 'the cursor returns to the username');
  check((await ui.eval<string>('document.querySelector("#password").value')) === '', 'the wrong password is cleared');
  await ui.shot('12-signin-wrong-1440-light');
  await ui.axe('signin-wrong');
  for (let i = 0; i < 6; i++) await attempt(ui, 'probe', `guess-${i}`);
  await ui.page.waitFor(`document.querySelector('.notice')?.textContent?.includes('Too many tries')`);
  const label = await ui.text('button[type=submit]');
  check(/^Try again in \d+:\d\d$/.test(label.trim()), `the pause shows a countdown on the button (${label.trim()})`);
  check(
    await ui.eval<boolean>('document.querySelector("button[type=submit]").disabled'),
    'the button waits for the pause to end',
  );
  await ui.shot('13-signin-paused-1440-light');
  await ui.axe('signin-paused');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
});

scenario('sign-in-narrow', async (open) => {
  const ui = await open(375, 740);
  await signOutIfNeeded(ui);
  await ui.page.emulateMedia({ 'prefers-color-scheme': 'dark' });
  await ui.eval('localStorage.removeItem("omni.theme"), true');
  await ui.page.evaluate('location.reload()', { awaitPromise: false });
  await ui.see('#username');
  await ui.shot('14-signin-375-dark');
  await ui.axe('signin-375-dark');
  const overflow = await ui.eval<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(overflow <= 0, `no sideways scroll at 375 px (${overflow} px over)`);
  await ui.keyboard('sign-in 375');
  await ui.page.emulateMedia({ 'prefers-color-scheme': 'light' });
});

scenario('session-ended', async (open) => {
  const first = await open(1440, 900, '/live');
  await login(first);
  await first.see('.nav');
  // The same account signs out in another tab: the cookie is shared, so the first tab's session is gone.
  const second = await open(1440, 900, '/live');
  await second.see('.topbar');
  await second.click('.account-button');
  await second.click('.account-out');
  await second.see('#username');
  // A background tab cannot be captured, so the second tab goes away and the first is in front again.
  await second.page.close();
  // Back in the first tab (focus returns), the next call finds the session ended.
  await first.eval('dispatchEvent(new Event("focus")), true');
  await first.page.waitFor(`document.querySelector('.notice')?.textContent?.includes('Your session ended')`);
  check(await first.has('form'), 'an ended session returns the page to sign-in');
  await first.shot('15-signin-expired-1440-light');
  await first.axe('signin-expired');
  await login(first);
  check((await first.text('main h1')) === 'Live lessons', 'signing in again carries on');
});

/** Every theme the menu offers must keep the live page readable: axe checks the contrast of each. */
scenario('themes', async (open) => {
  const ui = await open(1440, 900, '/live');
  await login(ui);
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
    await ui.see('.setup');
    await ui.axe(`theme-${id}`);
    if (id === 'playful' || id === 'terminal') await ui.shot(`32-live-setup-${id}-1440`);
  }
  await ui.eval(`localStorage.removeItem('omni.theme'), true`);
});
