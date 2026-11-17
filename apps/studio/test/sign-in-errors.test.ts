/** The sign-in page's messages, checked against what the Worker really answers. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorFrom } from '../browser/api.ts';
import { explainEnded, explainSignIn, formatWait } from '../browser/sign-in-errors.ts';
import type { LocalStudio } from '../scripts/local-runtime.ts';
import { Client, start } from './client.ts';

let studio: LocalStudio;
beforeAll(async () => {
  studio = await start();
  await studio.addUser('judge-ui', 'the-right-password-123');
});
afterAll(() => studio.dispose());

/** What the page's `api()` builds from a response. */
async function failure(response: Response) {
  const body = (await response.json()) as { error?: { code?: string; message?: string; hint?: string } };
  return apiErrorFrom(response.status, body.error, response.headers.get('retry-after'));
}

describe('formatWait', () => {
  it('speaks seconds under a minute and rounds minutes up', () => {
    expect(formatWait(1)).toBe('1 second');
    expect(formatWait(40)).toBe('40 seconds');
    expect(formatWait(60)).toBe('1 minute');
    expect(formatWait(61)).toBe('2 minutes');
    expect(formatWait(899.2)).toBe('15 minutes');
    expect(formatWait(0)).toBe('1 second');
  });
});

describe('sign-in messages', () => {
  it('explains a wrong password and sends the cursor to the username', async () => {
    const res = await new Client(studio).login('judge-ui', 'not-it');
    expect(res.status).toBe(401);
    const notice = explainSignIn(await failure(res));
    expect(notice).toMatchObject({ kind: 'error', title: 'That username or password is not right', field: 'username' });
    expect(notice.body).toContain('try again');
  });

  it('answers an unknown user exactly like a wrong password', async () => {
    const res = await new Client(studio).login('nobody-here', 'whatever-it-is');
    expect(explainSignIn(await failure(res)).title).toBe('That username or password is not right');
  });

  it('explains the pause after repeated failures, with the wait the server asked for', async () => {
    const client = new Client(studio);
    let last: Response | undefined;
    for (let i = 0; i < 7; i++) last = await client.login('judge-ui', `wrong-${i}`);
    expect(last?.status).toBe(429);
    const error = await failure(last as Response);
    const notice = explainSignIn(error);
    expect(notice.title).toBe('Too many tries');
    expect(notice.retryAfterSeconds).toBeGreaterThan(800);
    expect(notice.retryAfterSeconds).toBeLessThanOrEqual(900);
    expect(notice.body).toContain('15 minutes');
  });

  it('explains an unreachable studio, a bad request and anything unexpected', () => {
    expect(explainSignIn(apiErrorFrom(0, { code: 'OMNI_STUDIO_OFFLINE' }, null)).title).toBe(
      'The studio cannot be reached',
    );
    expect(explainSignIn(apiErrorFrom(400, { code: 'OMNI_STUDIO_BAD_REQUEST' }, null)).title).toBe(
      'Enter your username and password',
    );
    expect(explainSignIn(apiErrorFrom(500, { code: 'OMNI_STUDIO_INTERNAL' }, null)).title).toBe('Sign-in did not work');
    expect(explainSignIn(new Error('boom')).title).toBe('Sign-in did not work');
  });

  it('knows an ended session when the Worker says 401, and words it for the page', async () => {
    const { signedIn } = await import('./client.ts');
    const { client } = await signedIn(studio, 'judge-ended');
    await client.request('POST', '/api/auth/logout', {});
    const res = await client.request('GET', '/api/auth/me');
    expect(res.status).toBe(401);
    expect((await failure(res)).code).toBe('OMNI_STUDIO_UNAUTHENTICATED');
    expect(explainEnded('expired')).toMatchObject({ kind: 'info', title: 'Your session ended' });
    expect(explainEnded('signed-out').title).toBe('You are signed out');
  });
});
