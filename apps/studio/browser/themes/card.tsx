/**
 * One theme: its still from the gallery, a live preview that plays the gallery scene in it, its palette, fonts and
 * contrast results, and "Use this theme", which puts it on the studio canvas.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { PauseIcon, PlayIcon } from '../components/icons.tsx';
import { Contrast, type Report } from './contrast.tsx';
import type { Preview } from './preview.ts';

type Props = {
  report: Report;
  /** The studio canvas wears this theme now. */
  inUse: boolean;
  /** This card's preview is on. */
  live: boolean;
  onLive(on: boolean): void;
  onUse(): void;
};

type State = 'loading' | 'playing' | 'paused' | 'failed';

const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function ThemeCard({ report, inUse, live, onLive, onUse }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const preview = useRef<Preview | null>(null);
  const [state, setState] = useState<State>('loading');

  // The preview lives while the card is live: a canvas in the still's place, a player on it, and nothing left after.
  useEffect(() => {
    if (!live) return;
    const el = host.current;
    if (el === null) return;
    let current = true;
    setState('loading');
    const canvas = document.createElement('canvas');
    canvas.className = 'theme-canvas';
    canvas.dataset.pending = 'true';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${report.name} theme, playing the gallery scene`);
    el.appendChild(canvas);
    let off: (() => void) | null = null;
    import('./preview.ts')
      .then(({ startPreview }) => startPreview(canvas, report.id))
      .then(
        (started) => {
          if (!current) {
            started.dispose();
            return;
          }
          preview.current = started;
          // Show the canvas once its first frame is in; until then the still stays.
          off = started.player.on('draw', () => {
            off?.();
            delete canvas.dataset.pending;
            setState(started.player.playing ? 'playing' : 'paused');
          });
          if (reduced()) started.player.seek(started.poster);
          else started.player.play();
        },
        () => current && setState('failed'),
      );
    return () => {
      current = false;
      off?.();
      preview.current?.dispose();
      preview.current = null;
      canvas.remove();
    };
  }, [live, report.id, report.name]);

  const toggle = () => {
    const p = preview.current?.player;
    if (p === undefined) return;
    p.toggle();
    setState(p.playing ? 'playing' : 'paused');
  };

  return (
    <li class="card theme-card" data-live={live} data-in-use={inUse}>
      <div class="theme-shot">
        <img
          src={`/gallery/themes/${report.id}.png`}
          width={1280}
          height={720}
          loading="lazy"
          decoding="async"
          alt={`${report.name}: the gallery scene, with a title, a formula, two shapes and a caption`}
        />
        <div class="theme-live" ref={host} />
        {live && state === 'loading' && (
          <p class="chip theme-busy" role="status">
            <span class="spin" aria-hidden="true" />
            Starting the preview…
          </p>
        )}
      </div>

      <div class="theme-head">
        <h2 class="theme-name">{report.name}</h2>
        <span class="chip">{report.mode === 'dark' ? 'Dark' : 'Light'}</span>
        {inUse && <span class="chip theme-use-chip">On the studio canvas</span>}
      </div>
      <p class="theme-about muted">{report.description}</p>

      <ul class="swatches" aria-hidden="true">
        {report.swatch.map((s) => (
          <li key={s.role} style={{ '--sw': s.color }} />
        ))}
      </ul>
      <p class="hint theme-fonts">Type: {report.fonts.join(', ')}</p>

      <Contrast report={report} />

      {live && state === 'failed' && (
        <p class="hint theme-failed" role="alert">
          The preview could not start. The still above is the same scene.
        </p>
      )}

      <div class="theme-actions">
        <button type="button" class="btn btn-primary" onClick={onUse}>
          Use this theme
        </button>
        <button type="button" class="btn" aria-pressed={live} onClick={() => onLive(!live)}>
          {live ? 'Show still' : 'Preview live'}
        </button>
        {live && state !== 'loading' && state !== 'failed' && (
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            aria-label={state === 'playing' ? 'Pause the preview' : 'Play the preview'}
            onClick={toggle}
          >
            {state === 'playing' ? <PauseIcon /> : <PlayIcon />}
          </button>
        )}
      </div>
    </li>
  );
}
