/**
 * A page loaded on demand: its code (the player, the engines, CanvasKit's loader) is a chunk of its own, so the
 * sign-in page and the shell stay small. A chunk that fails to load (a lost connection) says so and offers another try.
 */
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Notice } from './notice.tsx';

type Props = {
  /** The page's heading while it loads. */
  title: string;
  /** What the page is called in "The ... page did not load". */
  name: string;
  load(): Promise<ComponentType>;
};

export function LazyPage({ title, name, load }: Props) {
  const [Page, setPage] = useState<ComponentType | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    load().then(
      (page) => current && setPage(() => page),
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
        <h1 id="page-title">{title}</h1>
        <Notice
          kind="error"
          title={`The ${name} page did not load`}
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
      <h1 id="page-title">{title}</h1>
      <p role="status" class="muted">
        <span class="spin" aria-hidden="true" /> Loading…
      </p>
    </section>
  );
}
