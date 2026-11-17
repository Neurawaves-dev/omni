/**
 * The render library: the signed-in user's own renders, saved from the studio canvas. Play one in a player at the top,
 * download it under its title, or delete it (after a confirmation, in the card). The studio answers 404 for anyone
 * else's render, so this page only ever sees and changes the user's own.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError } from '../api.ts';
import { CloseIcon, DownloadIcon, FilmIcon, PlayIcon, TrashIcon } from '../components/icons.tsx';
import { Notice } from '../components/notice.tsx';
import { onLinkClick } from '../router.ts';
import { clockText } from '../studio/clock.ts';
import { deleteRender, downloadHref, listRenders, type RenderItem } from './api.ts';

const toStudio = onLinkClick('/studio');

const when = (ms: number): string =>
  new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

function size(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

/** What a card says under the title: size on screen, length, file size and when it was saved. */
function details(item: RenderItem): string {
  const bits: string[] = [];
  if (item.width !== null && item.height !== null) bits.push(`${item.width} × ${item.height}`);
  if (item.duration !== null) bits.push(clockText(item.duration));
  bits.push(size(item.bytes), when(item.uploadedAt ?? item.createdAt));
  return bits.join(' · ');
}

/** A still for a card, loaded only once the card is near the screen: a list of many renders stays light. */
function Thumb({ item }: { item: RenderItem }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (el === null || near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);
  return (
    <div class="thumb" ref={box} aria-hidden="true">
      {near ? (
        // A silent video's frame at 60% of its length, where a scene has settled: the browser decodes it from the first bytes. No controls, not part of the page's reading.
        <video
          src={`${item.content}#t=${((item.duration ?? 1) * 0.6).toFixed(2)}`}
          preload="metadata"
          muted
          playsInline
          tabIndex={-1}
        />
      ) : (
        <FilmIcon size={28} />
      )}
    </div>
  );
}

/** "Delete this render?", in the card. The keyboard lands on Keep, the safe choice. */
function Confirm({
  title,
  busy,
  onDelete,
  onKeep,
}: {
  title: string;
  busy: boolean;
  onDelete(): void;
  onKeep(): void;
}) {
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <fieldset class="render-actions">
      <legend class="sr-only">{`Delete ${title}?`}</legend>
      <p class="render-confirm">Delete this render? It cannot be brought back.</p>
      <button type="button" class="btn btn-danger" disabled={busy} aria-busy={busy} onClick={onDelete}>
        {busy ? <span class="spin" aria-hidden="true" /> : <TrashIcon />}
        Delete
      </button>
      <button type="button" class="btn" ref={keep} disabled={busy} onClick={onKeep}>
        Keep
      </button>
    </fieldset>
  );
}

type Load = { kind: 'loading' } | { kind: 'failed'; problem: string } | { kind: 'ready'; items: RenderItem[] };

export function Library() {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [playing, setPlaying] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const player = useRef<HTMLDivElement>(null);

  const refresh = () => {
    setLoad({ kind: 'loading' });
    listRenders().then(
      (items) => setLoad({ kind: 'ready', items }),
      (error: unknown) => {
        // A 401 has already sent the page back to sign-in.
        if (error instanceof ApiError && error.status === 401) return;
        setLoad({
          kind: 'failed',
          problem:
            error instanceof ApiError && error.status === 0
              ? 'The studio could not be reached. Check your connection.'
              : 'The studio did not answer.',
        });
      },
    );
  };
  useEffect(refresh, []);

  const items = load.kind === 'ready' ? load.items : [];
  const current = items.find((i) => i.id === playing) ?? null;

  const play = (item: RenderItem) => {
    setPlaying(item.id);
    // The player sits above the list: bring it into view and put the keyboard on it.
    requestAnimationFrame(() => {
      player.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      player.current?.querySelector('video')?.focus({ preventScroll: true });
    });
  };

  const remove = async (item: RenderItem) => {
    setBusy(item.id);
    setProblem(null);
    try {
      await deleteRender(item.id);
      if (load.kind === 'ready') {
        const at = load.items.findIndex((i) => i.id === item.id);
        const rest = load.items.filter((i) => i.id !== item.id);
        setLoad({ kind: 'ready', items: rest });
        if (playing === item.id) setPlaying(null);
        setSaid(`Deleted ${item.title}.`);
        // Focus goes to the next card's first control, or to the page heading when the list is empty.
        requestAnimationFrame(() => {
          const next = list.current?.querySelectorAll<HTMLElement>('.render-card')[Math.min(at, rest.length - 1)];
          (
            next?.querySelector<HTMLElement>('button, a') ?? document.querySelector<HTMLElement>('#page-title')
          )?.focus();
        });
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      if (error instanceof ApiError && error.status === 404) {
        // Already gone (deleted in another tab): the list was out of date.
        refresh();
        return;
      }
      setProblem(`“${item.title}” was not deleted. ${error instanceof ApiError ? error.message : 'Try again.'}`);
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  };

  return (
    <div class="library">
      <header class="library-head">
        <div>
          <h1 id="page-title" tabIndex={-1}>
            Library
          </h1>
          <p class="muted studio-lead">Renders you saved from the studio. Play them, download them, or delete them.</p>
        </div>
        {load.kind === 'ready' && items.length > 0 && (
          <p class="chip num">
            {items.length} {items.length === 1 ? 'render' : 'renders'}
          </p>
        )}
      </header>

      <p class="sr-only" role="status">
        {said}
      </p>

      {load.kind === 'failed' && (
        <Notice
          kind="error"
          title="Your renders did not load"
          actions={
            <button type="button" class="btn btn-primary" onClick={refresh}>
              Try again
            </button>
          }
        >
          {load.problem}
        </Notice>
      )}
      {problem !== null && (
        <Notice
          kind="error"
          title="Could not delete"
          actions={
            <button type="button" class="btn btn-ghost" onClick={() => setProblem(null)}>
              Dismiss
            </button>
          }
        >
          {problem}
        </Notice>
      )}

      {load.kind === 'loading' && (
        <p role="status" class="muted">
          <span class="spin" aria-hidden="true" /> Loading your renders…
        </p>
      )}

      {current !== null && (
        <section class="card library-player" ref={player} aria-label={`Playing ${current.title}`}>
          <div class="library-player-head">
            <h2 class="rail-title">{current.title}</h2>
            <button
              type="button"
              class="btn btn-ghost btn-icon"
              aria-label="Close the player"
              onClick={() => setPlaying(null)}
            >
              <CloseIcon />
            </button>
          </div>
          {/* Renders from the studio are silent, so there is no soundtrack to caption. */}
          <video
            key={current.id}
            class="library-video"
            src={current.content}
            controls
            autoplay
            muted
            playsInline
            preload="metadata"
            aria-label={current.title}
            style={{
              '--ar':
                current.width !== null && current.height !== null
                  ? (current.width / current.height).toFixed(4)
                  : '1.7778',
            }}
          />
          <p class="hint num">{details(current)}</p>
        </section>
      )}

      {load.kind === 'ready' && items.length === 0 && (
        <section class="card library-empty" aria-labelledby="empty-title">
          <FilmIcon size={32} />
          <h2 id="empty-title">No renders yet</h2>
          <p class="muted">Export a scene from the studio and it is saved here, ready to play, download or delete.</p>
          <a class="btn btn-primary" href="/studio" onClick={toStudio}>
            Open the studio
          </a>
        </section>
      )}

      {items.length > 0 && (
        <ul class="render-grid" ref={list} aria-label="Your renders">
          {items.map((item) => (
            <li key={item.id} class="card render-card" data-playing={playing === item.id}>
              <Thumb item={item} />
              <div class="render-meta">
                <h2 class="render-title">{item.title}</h2>
                <p class="hint num">{details(item)}</p>
              </div>
              {confirming === item.id ? (
                <Confirm
                  title={item.title}
                  busy={busy === item.id}
                  onDelete={() => void remove(item)}
                  onKeep={() => setConfirming(null)}
                />
              ) : (
                <div class="render-actions">
                  <button
                    type="button"
                    class="btn btn-primary"
                    onClick={() => play(item)}
                    aria-label={`Play ${item.title}`}
                  >
                    <PlayIcon />
                    Play
                  </button>
                  <a class="btn" href={downloadHref(item)} download aria-label={`Download ${item.title}`}>
                    <DownloadIcon />
                    Download
                  </a>
                  <button
                    type="button"
                    class="btn btn-ghost"
                    onClick={() => setConfirming(item.id)}
                    aria-label={`Delete ${item.title}`}
                  >
                    <TrashIcon />
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
