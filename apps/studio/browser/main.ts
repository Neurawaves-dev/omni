/**
 * The studio's browser entry until T23: sign in, show the budget, sign out,
 * and start a hosted live lesson whose transcript and cues are logged. It
 * talks only to the studio's own /api routes and the room the studio's
 * session creation returns, and holds no secret: the session lives in an
 * HttpOnly cookie, the CSRF token it echoes is per-session and useless
 * without that cookie, and the room token only joins that one call.
 */
import { type HostedLesson, startHostedLesson } from './hosted.ts';

type Me = { user: { username: string; role: string }; csrf: string };
type Budget = { user: { spentUsd: number; capUsd: number }; studio: { remainingUsd: number } };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let csrf = '';

function say(text: string): void {
  $('status').textContent = text;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  if (csrf !== '' && init.method !== undefined && init.method !== 'GET') headers.set('x-csrf-token', csrf);
  const response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  const body = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(body.error?.message ?? `HTTP ${response.status}`);
  return body;
}

async function show(me: Me | null): Promise<void> {
  $('login').hidden = me !== null;
  $('account').hidden = me === null;
  if (me === null) return;
  csrf = me.csrf;
  $('who').textContent = `Signed in as ${me.user.username} (${me.user.role}).`;
  const b = await api<Budget>('/api/budget');
  $('budget').textContent =
    `Spent $${b.user.spentUsd.toFixed(4)} of $${b.user.capUsd.toFixed(2)}; the studio has $${b.studio.remainingUsd.toFixed(2)} left.`;
}

async function start(): Promise<void> {
  $<HTMLFormElement>('login').addEventListener('submit', async (event) => {
    event.preventDefault();
    say('Signing in…');
    try {
      const username = $<HTMLInputElement>('username').value;
      const password = $<HTMLInputElement>('password').value;
      await show(await api<Me>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }));
      say('');
    } catch (error) {
      say((error as Error).message);
    }
  });
  $('logout').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => undefined);
    csrf = '';
    await show(null);
    say('Signed out.');
  });
  let lesson: HostedLesson | null = null;
  const lines = $('lesson-log');
  const log = (line: string) => {
    lines.textContent = `${lines.textContent ?? ''}${line}\n`;
  };
  $('hosted-start').addEventListener('click', async () => {
    if (lesson !== null) return;
    say('Starting a hosted lesson…');
    try {
      lesson = await startHostedLesson({
        csrf,
        log,
        language: new URLSearchParams(location.search).get('lang') ?? 'en',
      });
      $('hosted-start').hidden = true;
      $('hosted-stop').hidden = false;
      say('Speak, or interrupt at any time.');
    } catch (error) {
      say((error as Error).message);
    }
  });
  $('hosted-stop').addEventListener('click', async () => {
    await lesson?.close();
    lesson = null;
    $('hosted-start').hidden = false;
    $('hosted-stop').hidden = true;
    say('The lesson ended.');
  });
  await show(await api<Me>('/api/auth/me').catch(() => null));
}

void start();
