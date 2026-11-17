/** Choosing a lesson: a topic, a language, and which tutor runs it. */
import { Notice } from '../components/notice.tsx';
import { formatPrice, formatUsd } from '../money.ts';
import type { EngineKind } from './lesson.ts';
import { money, words } from './strings.ts';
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
  const t = words(pick.lang).setup;
  const hostedNote = config.hosted.model === 'platform' ? t.hostedPlatform : t.hostedCustom;
  // The hosted agent comes first. Omni's own tutor is offered only when the studio has a model set for it.
  const engines: { id: EngineKind; title: string; note: string; ready: boolean }[] = [
    { id: 'hosted', title: t.hosted, note: hostedNote, ready: config.engines.hosted },
    ...(config.model === null
      ? []
      : [
          {
            id: 'omni' as const,
            title: t.omni,
            note: t.omniNote,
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
      <h2 id="setup-title">{t.title}</h2>
      {ended !== null && (
        <Notice kind="info" title={t.ended}>
          {t.turns(ended.turns)} {t.again}
        </Notice>
      )}
      <fieldset class="field" disabled={busy}>
        <legend class="label">{t.topic}</legend>
        <div class="choices">
          {TOPICS.map((topic) => (
            <label key={topic.id} class="choice">
              <input
                type="radio"
                name="topic"
                value={topic.id}
                checked={pick.topic === topic.id}
                onChange={() => onPick({ ...pick, topic: topic.id })}
              />
              <span class="choice-title">{topic.title[pick.lang]}</span>
              <span class="choice-note">{topic.blurb[pick.lang]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset class="field" disabled={busy}>
        <legend class="label">{t.language}</legend>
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
        <legend class="label">{t.tutor}</legend>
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
                <bdi>{e.ready ? e.note : t.notSetUp}</bdi>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit" class="btn btn-primary btn-lg" disabled={!canStart} aria-busy={busy}>
        {busy && <span class="spin" aria-hidden="true" />}
        {busy ? t.preparing : t.start}
      </button>
      <p class="hint">
        <bdi>
          {pick.engine === 'hosted' && config.hosted.model === 'platform'
            ? t.hostedPrice(
                money(formatPrice(config.hosted.usdPerMinute), pick.lang),
                config.hosted.callMinutes,
                money(formatPrice(config.hosted.holdUsd), pick.lang),
              )
            : t.lessonPrice(config.limits.lessonMinutes, money(formatUsd(config.limits.lessonCapUsd), pick.lang))}
        </bdi>
      </p>
    </form>
  );
}
