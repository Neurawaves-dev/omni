/**
 * Live lesson scenarios: a full turn in English and in Arabic on the fake model and the fake voice, a phone
 * screen, push to talk with the browser's fake microphone, and each error state (budget spent, no microphone,
 * a dropped connection, a hosted agent that cannot be joined).
 */
import { attempt, check, LOW, login, PASSWORD, say, scenario, signOutIfNeeded, type Ui } from './harness.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Start from a known theme and a signed-in page on /live. */
export async function ready(ui: Ui, theme: string): Promise<void> {
  await login(ui);
  await ui.eval(`localStorage.setItem('omni.theme', ${JSON.stringify(theme)}), true`);
  await ui.page.evaluate('location.reload()', { awaitPromise: false });
  await ui.see('.topbar');
  await ui.see('.setup');
}

/** Choose a topic, a language and a tutor on the setup form, as a user clicks them. */
async function pick(ui: Ui, topic: string, lang: string, engine = 'omni'): Promise<void> {
  await ui.click(`.setup label:has(input[name="topic"][value="${topic}"])`);
  await ui.click(`.setup label:has(input[name="lang"][value="${lang}"])`);
  await ui.click(`.setup label:has(input[name="engine"][value="${engine}"])`);
}

/** Where a lesson stands, for the report when a wait times out. */
const where = (ui: Ui) =>
  ui.eval<string>(
    `JSON.stringify({ pill: document.querySelector('.state-pill')?.textContent, notice: document.querySelector('.notice')?.textContent, tutor: document.querySelectorAll('.line[data-role=assistant]').length, you: document.querySelectorAll('.line[data-role=user]').length, marks: document.querySelectorAll('.mark').length })`,
  );

/** What the signed-in user has spent so far, read from the ledger itself. */
export const ledgerSpent = (ui: Ui) =>
  ui.page.evaluate<number>(`fetch('/api/budget').then((r) => r.json()).then((b) => b.user.spentUsd)`);

export const live = (ui: Ui) => ui.page.waitFor(`document.querySelector('.state-pill') !== null`, 90_000);
export const idle = (ui: Ui) =>
  ui.page.waitFor(`document.querySelector('.state-pill')?.dataset.state === 'idle'`, 90_000);
export const count = (ui: Ui, selector: string) =>
  ui.eval<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);

/** Wait through a first turn: the tutor's words, the marked word, the cues. Takes a screenshot in the middle. */
export async function firstTurn(ui: Ui, label: string, shot: string, cues: number): Promise<void> {
  await ui.page.waitFor(`document.querySelectorAll('.said .w').length > 4`, 60_000);
  await ui.page.waitFor(`document.querySelector('.w[data-on="true"]') !== null`, 20_000);
  check(true, `${label}: the tutor's words reach the transcript and the spoken word is marked`);
  await ui.page.waitFor(`document.querySelectorAll('.mark').length >= 2`, 30_000);
  await ui.shot(shot);
  await idle(ui);
  const fired = await count(ui, '.mark[data-status="fired"]');
  const odd = await count(ui, '.mark:not([data-status="fired"])');
  check(
    fired >= cues && odd === 0,
    `${label}: ${fired} cues fired on the strip, ${odd} dropped or cancelled (want ${cues}+)`,
  );
}

/** Type a question and wait for the tutor's next answer to finish. */
async function ask(ui: Ui, question: string, answers: number): Promise<void> {
  await ui.fill('#ask', question);
  await ui.page.press('Enter');
  await ui.page.waitFor(`document.querySelectorAll('.line[data-role="assistant"]').length >= ${answers}`, 60_000);
  await idle(ui);
}

scenario('lesson-en', async (open) => {
  const ui = await open(1440, 900, '/live');
  await ready(ui, 'auto');
  await ui.shot('16-live-setup-1440-light');
  await ui.axe('live-setup');
  await ui.keyboard('live setup');
  const spentBefore = await ledgerSpent(ui);
  await pick(ui, 'triangle', 'en');
  await ui.click('.setup button[type=submit]');
  if (await ui.has('.stage-step')) await ui.shot('17-live-preparing-1440-light');
  await live(ui);
  await firstTurn(ui, 'English', '18-lesson-en-mid-1440-light', 5);
  // The ledger is read again once the turn settles. The chip shows whole cents, so a turn that costs a fraction of
  // a cent may leave it unchanged: the check reads the ledger itself.
  const after = await ui.text('.budget-amount');
  const spentAfter = await ledgerSpent(ui);
  check(spentAfter > spentBefore, `the ledger records the turn (${spentBefore} -> ${spentAfter} USD spent)`);
  check(/^\$[\d,]+\.\d\d\s+left$/.test(after.trim()), `the budget shows dollars and cents (${after.trim()})`);
  check(
    (await count(ui, '.line[data-role="user"]')) === 0,
    'the opening request is not shown as something the viewer said',
  );
  await ask(ui, 'Why must the height go straight up?', 2);
  check((await count(ui, '.line[data-role="user"]')) === 1, 'a typed question appears in the transcript');
  check(
    (await ui.text('.strip-latest')).includes('Latest: Highlight'),
    'the strip names the latest cue of the answer in words',
  );
  check(!(await ui.has('.notice')), 'no problem is shown');

  // Push to talk with the browser's fake microphone: hold the button, let go, and the words come back transcribed.
  const box = await ui.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector('.talk').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
  );
  await ui.page.mouse('move', box.x, box.y);
  await ui.page.mouse('down', box.x, box.y);
  await ui.page.waitFor(`document.querySelector('.talk')?.getAttribute('aria-pressed') === 'true'`, 5_000);
  // The fake microphone beeps once in a while, so the peak over a moment is what counts.
  let level = 0;
  for (let i = 0; i < 14; i++) {
    await sleep(100);
    const now = await ui.eval<number>(
      `Number(/scaleX\\(([\\d.]+)\\)/.exec(document.querySelector('.level i').style.transform)?.[1] ?? 0)`,
    );
    level = Math.max(level, now);
  }
  check(level > 0.02, `the microphone level moves while the button is held (${level})`);
  await ui.shot('19-lesson-en-talking-1440-light');
  await ui.page.mouse('up', box.x, box.y);
  await ui.page.waitFor(
    `[...document.querySelectorAll('.asked')].some((p) => p.textContent.includes('hello there'))`,
    30_000,
  );
  check(true, 'what was said while the button was held is transcribed and sent');
  await ui.page.waitFor(`document.querySelectorAll('.line[data-role="assistant"]').length >= 3`, 60_000);
  await idle(ui);

  await ui.shot('20-lesson-en-done-1440-light');
  await ui.axe('lesson-en');
  await ui.keyboard('lesson running');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
  await ui.click('.end');
  await ui.see('.setup');
  check((await ui.text('.notice')).includes('The lesson ended'), 'ending the lesson returns to the setup with a note');
});

scenario('lesson-ar', async (open) => {
  const ui = await open(1440, 900, '/live');
  await ready(ui, 'auto');
  await pick(ui, 'fractions', 'ar');
  check(
    await ui.eval<boolean>(`document.querySelector('.live').dir === 'rtl'`),
    'choosing Arabic lays the page out right to left',
  );
  // T36a F08: the setup reads in Arabic once Arabic is chosen.
  check((await ui.text('#setup-title')) === 'ابدأ درسًا', 'the setup title is in Arabic');
  check((await ui.text('.setup button[type=submit]')) === 'ابدأ الدرس', 'the start button is in Arabic');
  await ui.shot('21-live-setup-ar-1440-light');
  await ui.axe('live-setup-ar');
  await ui.click('.setup button[type=submit]');
  await live(ui);
  await firstTurn(ui, 'Arabic', '22-lesson-ar-mid-1440-light', 7);
  check(
    await ui.eval<boolean>(`document.querySelector('.said').lang === 'ar'`),
    'the tutor’s words are marked as Arabic',
  );
  check(await ui.eval<boolean>(`document.querySelector('.live').dir === 'rtl'`), 'the lesson stays right to left');
  const count = await ui.eval<string>(
    `(() => { const e = document.querySelector('.strip-head bdi'); return getComputedStyle(e).direction + ':' + e.textContent; })()`,
  );
  check(
    /^rtl:[٠-٩]+ حتى الآن · [٠-٩]+:[٠-٩]{2}$/.test(count),
    `the cue count and the clock are in Arabic with Arabic-Indic digits (${count})`,
  );
  const chrome = await ui.eval<string>(
    `JSON.stringify([document.querySelector('#transcript-title').textContent, document.querySelector('#strip-title').textContent, document.querySelector('.line[data-role=assistant] .who').textContent, document.querySelector('.talk').textContent, document.querySelector('.interrupt').textContent, document.querySelector('.ask .send').textContent, document.querySelector('.state-pill').textContent])`,
  );
  check(
    chrome === JSON.stringify(['النص', 'الإشارات', 'المعلّم', 'اضغط مطوّلًا للتحدث', 'مقاطعة', 'إرسال', 'جاهز']),
    `the lesson's interface is in Arabic (${chrome})`,
  );
  const latest = await ui.text('.strip-latest');
  check(
    latest.startsWith('الأحدث: ') && !/[a-z]/i.test(latest),
    `the latest cue is named in Arabic words, with no raw id (${latest})`,
  );
  check(
    await ui.eval<boolean>(
      `getComputedStyle(document.querySelector('.ask .send svg')).transform.startsWith('matrix(-1')`,
    ),
    'the Send icon points right to left',
  );
  await ui.shot('23-lesson-ar-done-1440-light');
  await ui.axe('lesson-ar');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
  await ui.click('.end');
  await ui.see('.setup');
  check((await ui.text('.notice')).includes('انتهى الدرس'), 'the note after the lesson is in Arabic');
});

scenario('lesson-ar-narrow', async (open) => {
  const ui = await open(375, 740, '/live');
  await ready(ui, 'clay-night');
  await pick(ui, 'speed', 'ar');
  await ui.shot('27-live-setup-ar-375-dark');
  await ui.click('.setup button[type=submit]');
  await live(ui);
  await ui.page.waitFor(`document.querySelectorAll('.mark').length >= 3`, 60_000);
  await idle(ui);
  await ui.shot('28-lesson-ar-375-dark');
  const overflow = await ui.eval<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(overflow <= 0, `no sideways scroll in an Arabic lesson at 375 px (${overflow} px over)`);
  await ui.axe('lesson-ar-375');
  check(ui.problems().length === 0, `no console errors or CSP violations (${ui.problems().join(' | ')})`);
  await ui.click('.end');
  await ui.see('.setup');
});

scenario('lesson-narrow', async (open) => {
  const ui = await open(375, 740, '/live');
  await ready(ui, 'clay-night');
  await ui.shot('24-live-setup-375-dark');
  await ui.axe('live-setup-375');
  await pick(ui, 'speed', 'en');
  await ui.click('.setup button[type=submit]');
  await live(ui);
  await ui.page.waitFor(`document.querySelectorAll('.mark').length >= 3`, 60_000);
  await ui.shot('25-lesson-375-dark');
  await idle(ui);
  await ui.shot('26-lesson-375-dark-controls', '.controls');
  const overflow = await ui.eval<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(overflow <= 0, `no sideways scroll at 375 px (${overflow} px over)`);
  await ui.axe('lesson-375');
  await ui.keyboard('lesson 375');
  await ui.click('.end');
  await ui.see('.setup');
});

scenario('lesson-budget', async (open) => {
  const ui = await open(1440, 900, '/live');
  await signOutIfNeeded(ui);
  await attempt(ui, LOW, PASSWORD);
  await ui.see('.topbar');
  await ui.see('.setup');
  await pick(ui, 'triangle', 'en');
  await ui.click('.setup button[type=submit]');
  await ui.page.waitFor(`document.querySelector('.notice')?.textContent?.includes('Not enough budget')`, 90_000);
  check(
    (await ui.text('.notice')).includes('cost more than the $0.0002 you have left'),
    'the notice says what is left against what the turn needs',
  );
  check(
    await ui.eval<boolean>(`document.querySelector('#ask').disabled`),
    'questions cannot be sent once the budget is spent',
  );
  await ui.shot('27-lesson-budget-spent-1440-light');
  await ui.axe('lesson-budget');
  await ui.click('.notice .btn:not(.btn-primary)');
  await ui.see('.setup');
  await signOutIfNeeded(ui);
  await login(ui);
});

scenario('lesson-no-microphone', async (open) => {
  const ui = await open(1440, 900, '/live');
  await ready(ui, 'auto');
  await ui.eval(
    `navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Requested device not found', 'NotFoundError')), true`,
  );
  await pick(ui, 'triangle', 'en');
  await ui.click('.setup button[type=submit]');
  await live(ui);
  await ui.page.waitFor(`document.querySelector('.notice')?.textContent?.includes('No microphone found')`, 30_000);
  check(await ui.eval<boolean>(`document.querySelector('.talk').disabled`), 'push to talk is off without a microphone');
  await idle(ui);
  await ask(ui, 'Show me the formula again.', 2);
  check(true, 'typed questions still work without a microphone');
  await ui.shot('28-lesson-no-microphone-1440-light');
  await ui.axe('lesson-no-mic');
  await ui.click('.end');
  await ui.see('.setup');
});

scenario('lesson-dropped', async (open) => {
  const ui = await open(1440, 900, '/live');
  await ready(ui, 'auto');
  await pick(ui, 'triangle', 'en');
  await ui.click('.setup button[type=submit]');
  await live(ui);
  await firstTurn(ui, 'Before the drop', '29-lesson-before-drop-1440-light', 5);
  // The network goes away for the model and the voice: what a page sees when the connection drops.
  await ui.eval(
    `globalThis.__fetch = fetch, globalThis.fetch = (u, i) => /\\/api\\/(llm|voice)/.test(String(u)) ? Promise.reject(new TypeError('Failed to fetch')) : globalThis.__fetch(u, i), true`,
  );
  await ui.fill('#ask', 'And what if the base is longer?');
  await ui.page.press('Enter');
  await ui.page.waitFor(`document.querySelector('.notice')?.textContent?.includes('The connection dropped')`, 30_000);
  await ui.shot('30-lesson-connection-dropped-1440-light');
  await ui.axe('lesson-dropped');
  await ui.eval('globalThis.fetch = globalThis.__fetch, true');
  await ui.click('.notice .btn-primary');
  await ui.page
    .waitFor(`document.querySelectorAll('.line[data-role="assistant"]').length >= 2`, 60_000)
    .catch(async (error) => {
      say(`stuck after Try again: ${await where(ui)}`);
      for (const line of ui.page.log.slice(-6)) say(`  page log: ${line.slice(0, 300)}`);
      throw error;
    });
  await idle(ui);
  check(!(await ui.has('.notice')), 'trying again after the connection is back carries on');
  await ui.click('.end');
  await ui.see('.setup');
});

/** Which engines the studio says are set up: what the page reads from /api/config. */
export const engines = (ui: Ui) =>
  ui.page.evaluate<{ omni: boolean; hosted: boolean }>(
    `fetch('/api/config').then((r) => r.json()).then((c) => c.engines)`,
  );

// T36a F01: on dev:fake the first click of "Start lesson" runs a lesson. The hosted agent is not offered there (the mock
// platform cannot hold a call), so nothing is picked and the page does not start on a tutor that cannot work.
scenario('lesson-first-click', async (open) => {
  const ui = await open(1440, 900, '/live');
  await ready(ui, 'auto');
  const set = await engines(ui);
  if (set.hosted) {
    say('skip lesson-first-click: this studio offers the hosted agent (dev:fake --mock-hosted)');
    return;
  }
  check(set.omni, 'the studio sets up Omni’s own engine');
  const offered = await ui.eval<string>(
    `[...document.querySelectorAll('.setup input[name="engine"]')].map((i) => i.value + (i.checked ? ' (chosen)' : '') + (i.disabled ? ' (off)' : '')).join(', ')`,
  );
  check(offered === 'omni (chosen)', `only Omni’s own tutor is offered, and it is chosen (${offered})`);
  await ui.shot('67-live-setup-first-click-1440-light');
  await ui.click('.setup button[type=submit]');
  await live(ui);
  check(!(await ui.has('.notice')), 'the first click opens no error');
  await firstTurn(ui, 'First click', '68-lesson-first-click-1440-light', 5);
  check(!(await ui.has('.notice')), 'no problem is shown after the first turn');
  await ui.click('.end');
  await ui.see('.setup');
});

scenario('lesson-hosted', async (open) => {
  const ui = await open(1440, 900, '/live');
  await ready(ui, 'auto');
  if (!(await engines(ui)).hosted) {
    say('skip lesson-hosted: no hosted agent here; run dev:fake with --mock-hosted for this scenario');
    return;
  }
  const chunks = () =>
    ui.eval<string[]>(`performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /livekit/.test(n))`);
  check((await chunks()).length === 0, 'the call client (LiveKit) is not downloaded with the page');
  // T36a F06: after a call that cannot connect, the chip equals the ledger. The page reads the ledger while the hold is
  // open (a focus event right after the session is made, as in the audit), and the end of the call is slowed so the
  // hold is still open at that moment; the chip must then follow the release.
  const spentBefore = await ledgerSpent(ui);
  const chipBefore = (await ui.text('.budget-amount')).trim();
  await ui.eval(
    `(() => { const f = globalThis.fetch; globalThis.fetch = async (u, i) => { const url = String(u); if (/\\/end$/.test(url)) await new Promise((r) => setTimeout(r, 1500)); const r = await f(u, i); if (url === '/api/live/sessions' && i?.method === 'POST' && r.ok) setTimeout(() => dispatchEvent(new Event('focus')), 30); return r; }; return true; })()`,
  );
  await pick(ui, 'triangle', 'en', 'hosted');
  await ui.click('.setup button[type=submit]');
  await ui.page.waitFor(`document.querySelector('.notice') !== null`, 60_000);
  check((await chunks()).length === 1, 'choosing the hosted agent downloads the call client, as a chunk of its own');
  check(
    (await ui.text('.notice')).includes('Could not join the hosted agent'),
    'a call that cannot connect is explained',
  );
  await ui.shot('31-lesson-hosted-no-call-1440-light');
  // While the call's hold is open the panel says what is held.
  await ui.click('.budget-chip');
  await ui.see('.budget-panel');
  const held = await ui.text('.budget-panel');
  check(/held for the call/.test(held), `the budget panel names the hold while the call is open (${held.slice(-110)})`);
  await ui.shot('69-lesson-hosted-hold-panel-1440-light');
  await ui.page.press('Escape');
  // Then the hold is given back (the call is charged for the seconds it was open), and the chip follows the ledger.
  let spent = Number.NaN;
  for (let i = 0; i < 120 && !(spent - spentBefore < 0.05); i++) {
    await sleep(100);
    spent = await ledgerSpent(ui);
  }
  check(
    spent - spentBefore < 0.05,
    `the failed call's hold is released in the ledger (${spentBefore} -> ${spent} USD spent)`,
  );
  const chipOf = async () => {
    const left = await ui.page.evaluate<number>(
      `fetch('/api/budget').then((r) => r.json()).then((b) => Math.min(b.user.remainingUsd, b.studio.remainingUsd))`,
    );
    return `$${(Math.floor(left * 100 + 1e-9) / 100).toFixed(2)} left`;
  };
  const wanted = await chipOf();
  await ui.page
    .waitFor(`document.querySelector('.budget-amount')?.textContent.trim() === ${JSON.stringify(wanted)}`, 6_000)
    .catch(() => undefined);
  const chipAfter = (await ui.text('.budget-amount')).trim();
  check(
    chipAfter === wanted,
    `the chip equals the ledger after the failed join (${chipBefore} -> ${chipAfter}, ledger ${wanted})`,
  );
  await sleep(1500);
  const settled = (await ui.text('.budget-amount')).trim();
  check(settled === (await chipOf()), `and it stays equal to the ledger (${settled})`);
  await ui.click('.budget-chip');
  await ui.see('.budget-panel');
  const after = await ui.text('.budget-panel');
  check(!/held for the call/.test(after), 'the hold note is gone from the panel with the hold');
  await ui.page.press('Escape');
  await ui.axe('lesson-hosted');
});
