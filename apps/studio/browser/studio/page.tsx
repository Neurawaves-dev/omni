/**
 * The studio canvas: pick a scene, play it with a timeline, switch its theme, read any node in the inspector, and
 * export an MP4 to the library. The page loads with the heavy half (the player, CanvasKit, the scene compiler), so the
 * sign-in page and the shell stay small.
 */
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { choiceStore, choose } from '../choice.ts';
import { Notice } from '../components/notice.tsx';
import { useStore } from '../store.ts';
import { THEMES } from '../theme.ts';
import { SCENES, sceneById } from './catalog.ts';
import { ExportCard } from './export-card.tsx';
import { Inspector } from './inspector.tsx';
import { StudioSession } from './session.ts';
import { handleKey } from './shortcuts.ts';
import { Timeline } from './timeline.tsx';

/** The ten built-in looks a scene can wear (the page's own Clay Night is not a scene theme). */
const SCENE_THEMES = THEMES.filter((t) => t.id !== 'clay-night');

function Select({
  id,
  label,
  value,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange(value: string): void;
  children: preact.ComponentChildren;
}) {
  return (
    <div class="field studio-pick">
      <label class="label" for={id}>
        {label}
      </label>
      <div class="select">
        <select
          id={id}
          class="input"
          value={value}
          onChange={(event) => onChange((event.target as HTMLSelectElement).value)}
        >
          {children}
        </select>
      </div>
    </div>
  );
}

export function Studio() {
  const session = useMemo(() => new StudioSession(), []);
  const state = useStore(session.store);
  const choice = useStore(choiceStore);
  const host = useRef<HTMLDivElement>(null);
  const opened = useRef<{ scene: string; theme: string | null } | null>(null);

  useEffect(() => {
    if (host.current !== null) session.mount(host.current);
    return () => session.dispose();
  }, [session]);

  // The shortcuts listen on the page, so they work with focus on the canvas or nowhere in particular (a click on the
  // canvas leaves focus on the page itself); handleKey leaves a field, a button or the node tree its own keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && handleKey(session, event)) event.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [session]);

  // Open what the choice says. A new theme on the same scene keeps the playhead; a new scene starts over.
  useEffect(() => {
    const before = opened.current;
    opened.current = { scene: choice.scene, theme: choice.theme };
    void session.open(choice.scene, choice.theme, before !== null && before.scene === choice.scene);
  }, [session, choice.scene, choice.theme]);

  const entry = sceneById(choice.scene);
  const ratio = state.size === null ? 16 / 9 : state.size.width / state.size.height;

  return (
    <div class="studio">
      <header class="studio-head">
        <div>
          <h1 id="page-title">Studio</h1>
          <p class="muted studio-lead">{entry.blurb}</p>
        </div>
        <div class="studio-picks">
          <Select id="scene" label="Scene" value={choice.scene} onChange={(scene) => choose({ scene })}>
            {SCENES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </Select>
          <Select
            id="scene-theme"
            label="Theme"
            value={choice.theme ?? ''}
            onChange={(theme) => choose({ theme: theme === '' ? null : theme })}
          >
            <option value="">Scene’s own look</option>
            {SCENE_THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </div>
      </header>

      {state.problem !== null && (
        <Notice
          kind="error"
          title={state.problem.title}
          actions={
            <button type="button" class="btn btn-primary" onClick={() => void session.open(choice.scene, choice.theme)}>
              Try again
            </button>
          }
        >
          {state.problem.body}
        </Notice>
      )}

      <div class="studio-grid">
        <div class="studio-main">
          <div class="stage studio-stage" data-phase={state.phase} style={{ '--ar': ratio.toFixed(4) }}>
            <div class="stage-host" ref={host} />
            {state.phase !== 'ready' && (
              <div class="stage-cover">
                {state.phase === 'loading' ? (
                  <p class="stage-step" role="status">
                    <span class="spin" aria-hidden="true" />
                    {state.step}
                  </p>
                ) : (
                  <p class="muted">The canvas could not start.</p>
                )}
              </div>
            )}
            {state.busy && (
              <p class="chip stage-busy" role="status">
                <span class="spin" aria-hidden="true" />
                {state.step}
              </p>
            )}
          </div>
          <Timeline session={session} state={state} />
          <ExportCard session={session} state={state} />
        </div>
        <aside class="studio-rail">
          <Inspector session={session} studio={state} />
        </aside>
      </div>
    </div>
  );
}
