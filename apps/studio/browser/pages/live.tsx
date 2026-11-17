/**
 * The live lesson page, loaded on demand: the engines, the player and the
 * canvas loader are a chunk of their own, so the sign-in page and the shell
 * stay small. A chunk that fails to load (a lost connection) says so and offers
 * another try.
 */
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Notice } from '../components/notice.tsx';

export function LivePage() {
  const [Page, setPage] = useState<ComponentType | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    import('../live/page.tsx').then(
      (m) => current && setPage(() => m.LiveLesson),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  if (Page !== null) return <Page />;
  if (failed) {
    return (
      <section aria-labelledby="page-title">
        <h1 id="page-title">Live lessons</h1>
        <Notice
          kind="error"
          title="The lesson page did not load"
          actions={
            <button type="button" class="btn btn-primary" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </button>
          }
        >
          Check your connection and try again.
        </Notice>
      </section>
    );
  }
  return (
    <section aria-labelledby="page-title" class="live-loading">
      <h1 id="page-title">Live lessons</h1>
      <p role="status" class="muted">
        <span class="spin" aria-hidden="true" /> Loading…
      </p>
    </section>
  );
}
