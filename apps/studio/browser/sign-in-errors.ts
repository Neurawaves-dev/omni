/**
 * What the sign-in page says for each way signing in can go wrong. Pure text and
 * numbers (no DOM), so a test can check every message against the Worker's real
 * answers. Errors say what happened and what to do next, in the studio's voice.
 */
import { ApiError } from './api.ts';

export type SignInNotice = {
  kind: 'error' | 'info';
  title: string;
  body: string;
  /** For a rate limit: seconds until signing in can work again. */
  retryAfterSeconds?: number;
  /** Which field to send the cursor to. */
  field?: 'username';
};

/** "14 minutes", "1 minute", "40 seconds". */
export function formatWait(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const minutes = Math.ceil(s / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/** The notice for a failed sign-in attempt. */
export function explainSignIn(error: unknown): SignInNotice {
  if (error instanceof ApiError) {
    if (error.code === 'OMNI_STUDIO_BAD_LOGIN') {
      return {
        kind: 'error',
        title: 'That username or password is not right',
        body: 'Check both and try again. Several wrong tries in a row pause the account for a while.',
        field: 'username',
      };
    }
    if (error.code === 'OMNI_STUDIO_RATE_LIMITED' || error.status === 429) {
      const wait = error.retryAfterSeconds ?? 900;
      return {
        kind: 'error',
        title: 'Too many tries',
        body: `Sign-in is paused to protect the account. Wait ${formatWait(wait)}, then try again.`,
        retryAfterSeconds: wait,
      };
    }
    if (error.status === 0) {
      return {
        kind: 'error',
        title: 'The studio cannot be reached',
        body: 'Check your connection and try again.',
      };
    }
    if (error.status === 400) {
      return {
        kind: 'error',
        title: 'Enter your username and password',
        body: 'Both fields are needed to sign in.',
        field: 'username',
      };
    }
  }
  return {
    kind: 'error',
    title: 'Sign-in did not work',
    body: 'Something went wrong on the studio’s side. Try again in a moment.',
  };
}

/** The notice shown above the form when the page returns to sign-in on its own. */
export function explainEnded(reason: 'expired' | 'signed-out'): SignInNotice {
  return reason === 'expired'
    ? {
        kind: 'info',
        title: 'Your session ended',
        body: 'Sessions last a few hours, and end if the owner resets the account. Sign in again to carry on. A lesson that was running has stopped.',
      }
    : { kind: 'info', title: 'You are signed out', body: 'Sign in again whenever you are ready.' };
}
