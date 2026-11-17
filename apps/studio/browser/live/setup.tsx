/** Choosing a lesson: a topic, a language, and which tutor runs it. */
import { Notice } from '../components/notice.tsx';
import type { EngineKind } from './lesson.ts';
import { LANGS, type Lang, TOPICS } from './topics.ts';

export type Config = {
  model: string;
  engines: { omni: boolean; hosted: boolean };
  limits: { lessonMinutes: number; lessonCapUsd: number };
};

export type Pick = { topic: string; lang: Lang; engine: EngineKind };

type Props = {
  config: Config;
  pick: Pick;
  busy: boolean;
  ended: { turns: number } | null;
  onPick(next: Pick): void;
  onStart(): void;
};

export function Setup({ config, pick, busy, ended, onPick, onStart }: Props) {
  const engines: { id: EngineKind; title: string; note: string; ready: boolean }[] = [
    {
      id: 'omni',
      title: 'Omni’s own tutor',
      note: 'Thinks, speaks one sentence at a time, and draws on each word. Hold the button to talk.',
      ready: config.engines.omni,
    },
    {
      id: 'hosted',
      title: 'Hosted voice agent',
      note: 'A hosted platform runs the call over a live connection. Its call client downloads only if you choose it.',
      ready: config.engines.hosted,
    },
  ];
  const chosen = engines.find((e) => e.id === pick.engine);
  const canStart = chosen?.ready === true && !busy;
  return (
    <form
      class="card setup"
      aria-labelledby="setup-title"
      onSubmit={(event) => {
        event.preventDefault();
        if (canStart) onStart();
      }}
    >
      <h2 id="setup-title">Start a lesson</h2>
      {ended !== null && (
        <Notice kind="info" title="The lesson ended">
          {ended.turns === 1 ? 'It ran for 1 turn.' : `It ran for ${ended.turns} turns.`} Pick a topic to start another.
        </Notice>
      )}
      <fieldset class="field" disabled={busy}>
        <legend class="label">Topic</legend>
        <div class="choices">
          {TOPICS.map((t) => (
            <label key={t.id} class="choice">
              <input
                type="radio"
                name="topic"
                value={t.id}
                checked={pick.topic === t.id}
                onChange={() => onPick({ ...pick, topic: t.id })}
              />
              <span class="choice-title" lang={pick.lang}>
                {t.title[pick.lang]}
              </span>
              <span class="choice-note" lang={pick.lang}>
                {t.blurb[pick.lang]}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset class="field" disabled={busy}>
        <legend class="label">Language</legend>
        <div class="seg">
          {LANGS.map((l) => (
            <label key={l.id}>
              <input
                type="radio"
                name="lang"
                value={l.id}
                checked={pick.lang === l.id}
                onChange={() => onPick({ ...pick, lang: l.id })}
              />
              <span lang={l.id}>{l.native}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset class="field" disabled={busy}>
        <legend class="label">Tutor</legend>
        <div class="choices">
          {engines.map((e) => (
            <label key={e.id} class="choice">
              <input
                type="radio"
                name="engine"
                value={e.id}
                checked={pick.engine === e.id}
                disabled={!e.ready}
                onChange={() => onPick({ ...pick, engine: e.id })}
              />
              <span class="choice-title">
                <bdi>{e.title}</bdi>
              </span>
              <span class="choice-note">
                <bdi>{e.ready ? e.note : 'Not set up on this studio yet.'}</bdi>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit" class="btn btn-primary btn-lg" disabled={!canStart} aria-busy={busy}>
        {busy && <span class="spin" aria-hidden="true" />}
        {busy ? 'Getting ready…' : 'Start lesson'}
      </button>
      <p class="hint">
        <bdi>
          A lesson lasts up to {config.limits.lessonMinutes} minutes and is held to $
          {config.limits.lessonCapUsd.toFixed(2)}. Every turn uses a little of your budget.
        </bdi>
      </p>
    </form>
  );
}
