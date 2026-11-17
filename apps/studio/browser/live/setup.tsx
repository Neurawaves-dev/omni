/** Choosing a lesson: a topic, a language, and which tutor runs it. */
import { Notice } from '../components/notice.tsx';
import { formatPrice } from '../money.ts';
import type { EngineKind } from './lesson.ts';
import { LANGS, type Lang, TOPICS } from './topics.ts';

export type Config = {
  /** The model Omni's own engine asks for; null when the studio sets none, so only the hosted agent is offered. */
  model: string | null;
  engines: { omni: boolean; hosted: boolean };
  /** The hosted agent: who writes its replies, what a minute costs, and what a call holds against the budget. */
  hosted: { model: 'platform' | 'custom'; usdPerMinute: number; callMinutes: number; holdUsd: number };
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
  const hostedNote =
    config.hosted.model === 'platform'
      ? 'A hosted platform runs the call over a live connection, and its own model teaches from a lesson plan. Its call client downloads only if you choose it.'
      : 'A hosted platform runs the call over a live connection. Its call client downloads only if you choose it.';
  // The hosted agent comes first. Omni's own tutor is offered only when the studio has a model set for it.
  const engines: { id: EngineKind; title: string; note: string; ready: boolean }[] = [
    { id: 'hosted', title: 'Hosted voice agent', note: hostedNote, ready: config.engines.hosted },
    ...(config.model === null
      ? []
      : [
          {
            id: 'omni' as const,
            title: 'Omni’s own tutor',
            note: 'Thinks, speaks one sentence at a time, and draws on each word. Hold the button to talk.',
            ready: config.engines.omni,
          },
        ]),
  ];
  // A tutor that is not set up is offered only when none is, so the page can say so; next to one that works it is noise.
  const shown = engines.some((e) => e.ready) ? engines.filter((e) => e.ready) : engines;
  const chosen = shown.find((e) => e.id === pick.engine);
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
      <fieldset class="field" disabled={busy} data-choices={shown.length}>
        <legend class="label">Tutor</legend>
        <div class="choices">
          {shown.map((e) => (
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
          {pick.engine === 'hosted' && config.hosted.model === 'platform'
            ? `A hosted lesson is billed by the minute, at about ${formatPrice(config.hosted.usdPerMinute)} a minute, and lasts up to ${config.hosted.callMinutes} minutes. ${formatPrice(config.hosted.holdUsd)} is held from your budget while it runs, and what it did not use is given back when it ends.`
            : `A lesson lasts up to ${config.limits.lessonMinutes} minutes and is held to $${config.limits.lessonCapUsd.toFixed(2)}. Every turn uses a little of your budget.`}
        </bdi>
      </p>
    </form>
  );
}
