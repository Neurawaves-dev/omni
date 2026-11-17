/**
 * The timeline: play and pause, one frame back and forward, the time, a track to scrub, and a lane of markers for the
 * scene's anchors and cues.
 *
 * It stays smooth because it never re-renders for time. The session calls `watch` on the player's own clock, and
 * the playhead, the fill and the readout are written straight to the DOM (a transform and a text node), which the
 * browser composites without layout. Preact renders the transport and the markers when the scene changes, and not
 * again while it plays.
 */
import { useEffect, useRef } from 'preact/hooks';
import { PauseIcon, PlayIcon, RepeatIcon, StepBackIcon, StepForwardIcon } from '../components/icons.tsx';
import { Popover } from '../components/popover.tsx';
import { clockText } from './clock.ts';
import type { StudioSession, StudioState } from './session.ts';
import { SHORTCUTS } from './shortcuts.ts';

type Props = { session: StudioSession; state: StudioState };

export function Timeline({ session, state }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLOutputElement>(null);
  const frameText = useRef<HTMLSpanElement>(null);
  const { size } = state;
  const ready = state.phase === 'ready' && size !== null;
  const duration = size?.duration ?? 0;
  const total = size?.frames ?? 0;

  // The playhead: one watcher on the player's clock, writing the DOM and nothing else.
  useEffect(() => {
    const el = track.current;
    if (el === null || size === null) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      width = el.clientWidth;
    });
    observer.observe(el);
    let lastFrame = -1;
    let lastAria = -1;
    const stop = session.watch((t, frame) => {
      const p = duration > 0 ? Math.min(1, t / duration) : 0;
      if (head.current !== null) head.current.style.transform = `translate3d(${(p * width).toFixed(2)}px, 0, 0)`;
      if (fill.current !== null) fill.current.style.transform = `scaleX(${p.toFixed(4)})`;
      if (frame === lastFrame) return;
      lastFrame = frame;
      if (readout.current !== null) readout.current.textContent = clockText(t);
      if (frameText.current !== null) frameText.current.textContent = ` · frame ${frame + 1} of ${total}`;
      // A screen reader hears a slider's value change as it moves, so while the scene plays the value is
      // refreshed once a second, and at once for every step, seek and scrub.
      const now = Math.floor(performance.now() / 1000);
      if (session.player?.playing === true && now === lastAria) return;
      lastAria = now;
      el.setAttribute('aria-valuenow', t.toFixed(2));
      el.setAttribute('aria-valuetext', `${clockText(t)} of ${clockText(duration)}, frame ${frame + 1} of ${total}`);
    });
    return () => {
      stop();
      observer.disconnect();
    };
  }, [session, size, duration, total]);

  const at = (event: PointerEvent): number => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const p = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0;
    return Math.min(duration, Math.max(0, p * duration));
  };

  // A drag is tracked here and not through `hasPointerCapture`: capture is what keeps the events coming when the
  // pointer leaves the track, and this is what says whether a drag is under way.
  const dragging = useRef<number | null>(null);
  const onDown = (event: PointerEvent) => {
    if (!ready || event.button !== 0) return;
    const el = event.currentTarget as HTMLElement;
    el.setPointerCapture(event.pointerId);
    el.focus({ preventScroll: true });
    dragging.current = event.pointerId;
    session.scrub(at(event));
  };
  const onMove = (event: PointerEvent) => {
    if (dragging.current === event.pointerId) session.scrub(at(event));
  };
  const onUp = (event: PointerEvent) => {
    if (dragging.current !== event.pointerId) return;
    dragging.current = null;
    const el = event.currentTarget as HTMLElement;
    if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    session.endScrub();
  };

  const markerPercent = (time: number) => `${duration > 0 ? Math.min(100, (time / duration) * 100).toFixed(2) : 0}%`;

  return (
    <section class="timeline" aria-label="Timeline">
      <div class="tl-bar">
        <div class="tl-transport">
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            aria-label="Back one frame"
            title="Back one frame (←)"
            disabled={!ready}
            onClick={() => session.step(-1)}
          >
            <StepBackIcon />
          </button>
          <button
            type="button"
            class="btn btn-primary btn-icon tl-play"
            aria-label={state.playing ? 'Pause' : 'Play'}
            title={state.playing ? 'Pause (Space)' : 'Play (Space)'}
            disabled={!ready}
            onClick={() => session.toggle()}
          >
            {state.playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            aria-label="Forward one frame"
            title="Forward one frame (→)"
            disabled={!ready}
            onClick={() => session.step(1)}
          >
            <StepForwardIcon />
          </button>
        </div>
        <p class="tl-time num">
          <output ref={readout} aria-live="off">
            0:00.00
          </output>
          <span class="muted"> / {clockText(duration)}</span>
          <span class="tl-frame muted" ref={frameText}>
            {' '}
          </span>
        </p>
        <div class="tl-tools">
          <button
            type="button"
            class="btn btn-ghost"
            aria-pressed={state.loop}
            title="Loop (L)"
            disabled={!ready}
            onClick={() => session.setLoop(!state.loop)}
          >
            <RepeatIcon />
            Loop
          </button>
          <Popover
            label="Keyboard shortcuts"
            button="Shortcuts"
            buttonClass="btn btn-ghost"
            align="end"
            placement="above"
          >
            {() => (
              <div class="shortcut-panel">
                <p class="pop-title">Keyboard shortcuts</p>
                <dl class="shortcut-list">
                  {SHORTCUTS.map((s) => (
                    <div key={s.label + s.keys.join()} class="shortcut-row">
                      <dt>{s.label}</dt>
                      <dd>
                        {s.keys.map((k) => (
                          <kbd key={k}>{k}</kbd>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </Popover>
        </div>
      </div>

      <div class="tl-lane" dir="ltr">
        {ready && state.markers.length === 0 ? (
          <p class="tl-none muted">
            This scene has no anchors. Scenes pinned to words, beats or named moments show them here.
          </p>
        ) : (
          <ol class="tl-markers" aria-label="Markers">
            {state.markers.map((m) => (
              <li key={m.id} style={{ insetInlineStart: markerPercent(m.time) }}>
                <button
                  type="button"
                  class="tl-marker"
                  data-kind={m.kind}
                  data-label={`${m.label} · ${clockText(m.time)}`}
                  aria-label={`Go to ${m.kind === 'event' ? 'cue' : m.kind} ${m.label}, at ${clockText(m.time)}`}
                  onClick={() => session.seek(m.time)}
                />
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* A slider with a pointer to scrub and the shortcut keys to step: the page's key handler takes them. */}
      <div
        ref={track}
        class="tl-track"
        dir="ltr"
        role="slider"
        tabIndex={ready ? 0 : -1}
        aria-label="Playhead"
        aria-valuemin={0}
        aria-valuemax={Number(duration.toFixed(2))}
        aria-valuenow={0}
        aria-valuetext="0:00.00"
        aria-disabled={!ready}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <div class="tl-rail" />
        <div class="tl-fill" ref={fill} />
        <div class="tl-head" ref={head} />
      </div>
    </section>
  );
}
