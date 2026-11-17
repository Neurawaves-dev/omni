/**
 * Sign-in for judges. Every way it can go wrong has its own words: wrong
 * credentials, too many tries (with a countdown), the studio out of reach, and
 * a session that ended while the page was open. Errors sit above the form and
 * announce themselves; the field to fix gets the cursor.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { Mark } from '../components/icons.tsx';
import { LessonArt } from '../components/lesson-art.tsx';
import { Notice } from '../components/notice.tsx';
import { ThemeMenu } from '../components/theme-menu.tsx';
import { signIn } from '../session.ts';
import { explainEnded, explainSignIn, type SignInNotice } from '../sign-in-errors.ts';

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Seconds left until `until` (a time in ms). It re-renders the page once a second while a pause runs. */
function useCountdown(until: number | null): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

export function SignIn({ notice: ended }: { notice: 'expired' | 'signed-out' | null }) {
  const [failure, setFailure] = useState<SignInNotice | null>(null);
  const [until, setUntil] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const user = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const wait = useCountdown(until);
  const paused = until !== null && wait > 0;

  useEffect(() => {
    document.title = 'Sign in · Omni studio';
    user.current?.focus();
  }, []);

  // When the pause ends, the pause notice goes with it.
  useEffect(() => {
    if (until !== null && wait === 0) {
      setUntil(null);
      setFailure(null);
      user.current?.focus();
    }
  }, [until, wait]);

  const submit = async (event: Event) => {
    event.preventDefault();
    if (busy || paused) return;
    const form = new FormData(event.currentTarget as HTMLFormElement);
    setBusy(true);
    setFailure(null);
    try {
      await signIn(String(form.get('username') ?? ''), String(form.get('password') ?? ''));
    } catch (error) {
      const explained = explainSignIn(error);
      setFailure(explained);
      if (explained.retryAfterSeconds !== undefined) setUntil(Date.now() + explained.retryAfterSeconds * 1000);
      if (password.current !== null) password.current.value = '';
      if (explained.field === 'username') user.current?.select();
      user.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const message = failure ?? (ended === null ? null : explainEnded(ended));
  const invalid = failure !== null && failure.field === 'username';

  return (
    <div class="signin">
      <header class="signin-top">
        <div class="brand">
          <Mark />
          <span class="display" translate={false}>
            Omni
          </span>
        </div>
        <ThemeMenu />
      </header>
      <main id="main" class="signin-main">
        <section class="signin-intro">
          <h1>Sign in to Omni studio</h1>
          <p class="signin-lede">
            Run a live lesson: a voice tutor explains a topic and draws on the canvas as it speaks, word by word. Use
            the username and password you were sent.
          </p>
          <LessonArt />
        </section>
        <form class="card signin-form" onSubmit={submit} aria-label="Sign in">
          {message !== null && (
            <Notice kind={message.kind} title={message.title}>
              {message.body}
            </Notice>
          )}
          <div class="field">
            <label for="username">Username</label>
            <input
              id="username"
              name="username"
              class="input"
              ref={user}
              autocomplete="username"
              autocapitalize="none"
              spellcheck={false}
              required
              aria-invalid={invalid}
            />
          </div>
          <div class="field">
            <label for="password">Password</label>
            <div class="password-wrap">
              <input
                id="password"
                name="password"
                class="input"
                ref={password}
                // Preact types each input type apart; this one switches between two at run time.
                type={(shown ? 'text' : 'password') as 'password'}
                autocomplete="current-password"
                spellcheck={false}
                required
                aria-invalid={invalid}
              />
              <button
                type="button"
                class="btn btn-ghost password-toggle"
                aria-pressed={shown}
                onClick={() => setShown(!shown)}
              >
                {shown ? 'Hide' : 'Show'}
                <span class="sr-only"> password</span>
              </button>
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-lg" aria-busy={busy} disabled={busy || paused}>
            {busy && <span class="spin" aria-hidden="true" />}
            {busy ? 'Signing in…' : paused ? `Try again in ${clock(wait)}` : 'Sign in'}
          </button>
        </form>
      </main>
    </div>
  );
}
