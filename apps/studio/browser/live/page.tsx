/**
 * The live lesson page: pick a topic, a language and a tutor, then watch the
 * canvas draw as the tutor speaks. In Arabic the whole page lays out right to
 * left. This module and everything it needs (the engines, the player, CanvasKit's
 * loader) load when the page is opened, not with the sign-in page.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError, api } from '../api.ts';
import { Notice } from '../components/notice.tsx';
import { useStore } from '../store.ts';
import { Controls } from './controls.tsx';
import { CueStrip } from './cue-strip.tsx';
import { Lesson } from './lesson.ts';
import type { Problem } from './problems.ts';
import { type Config, type Pick, Setup } from './setup.tsx';
import { Stage } from './stage.tsx';
import { TOPICS, topicById } from './topics.ts';
import { Transcript } from './transcript.tsx';

const STATE_LABEL = {
  idle: 'Ready',
  listening: 'Listening',
  thinking: 'Thinking…',
  speaking: 'Speaking',
  holding: 'Waiting for a picture',
  disposed: 'Ended',
} as const;

function ProblemNotice({
  problem,
  onRetry,
  onEnd,
  onDismiss,
}: {
  problem: Problem;
  onRetry(): void;
  onEnd(): void;
  onDismiss(): void;
}) {
  const spent = problem.kind === 'budget';
  const kind =
    spent || problem.kind === 'connection' || problem.kind === 'start' || problem.kind === 'config' ? 'error' : 'warn';
  return (
    <Notice
      kind={kind}
      title={problem.title}
      actions={
        <>
          {problem.retry === true && (
            <button type="button" class="btn btn-primary" onClick={onRetry}>
              Try again
            </button>
          )}
          {spent && (
            <button type="button" class="btn" onClick={onEnd}>
              End lesson
            </button>
          )}
          {!spent && (
            <button type="button" class="btn btn-ghost" onClick={onDismiss}>
              Dismiss
            </button>
          )}
        </>
      }
    >
      {problem.body}
    </Notice>
  );
}

export function LiveLesson() {
  const lesson = useMemo(() => new Lesson(), []);
  const s = useStore(lesson.store);
  const [config, setConfig] = useState<Config | 'loading' | 'failed'>('loading');
  const [pick, setPick] = useState<Pick>({ topic: TOPICS[0]?.id ?? 'triangle', lang: 'en', engine: 'hosted' });
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => () => lesson.dispose(), [lesson]);

  const load = () => {
    setConfig('loading');
    api<Config>('/api/config').then(
      (c) => {
        setConfig(c);
        // Start on the hosted agent, or on an engine that is set up here.
        setPick((p) => (c.engines[p.engine] ? p : { ...p, engine: c.engines.hosted ? 'hosted' : 'omni' }));
      },
      (error: unknown) => {
        // A 401 has already sent the page back to sign-in.
        if (!(error instanceof ApiError) || error.status !== 401) setConfig('failed');
      },
    );
  };
  useEffect(load, []);

  const running = s.phase !== 'setup';
  const lang = running ? s.lang : pick.lang;
  const topic = topicById(running ? s.topicId : pick.topic);
  const rtl = lang === 'ar';

  const start = () => {
    const el = canvas.current;
    if (el === null || typeof config === 'string') return;
    void lesson.start({
      canvas: el,
      topic: topicById(pick.topic),
      lang: pick.lang,
      engine: pick.engine,
      model: config.model,
      hostedModel: config.hosted.model,
    });
  };

  return (
    <div class="live" dir={rtl ? 'rtl' : 'ltr'}>
      <header class="live-head">
        <h1 id="page-title">{running ? <span lang={lang}>{topic.title[lang]}</span> : 'Live lessons'}</h1>
        {s.phase === 'live' && (
          <div class="live-pills">
            {s.plan !== null && (
              <p class="chip step-pill">
                <bdi>
                  Step {s.plan.number} of {s.plan.of}:
                </bdi>{' '}
                <span lang={lang}>{s.plan.title}</span>
              </p>
            )}
            <p class="chip state-pill" role="status">
              <span class="dot" data-on={s.engineState === 'speaking'} aria-hidden="true" />
              <bdi>{STATE_LABEL[s.engineState]}</bdi>
            </p>
          </div>
        )}
      </header>
      {config === 'failed' && (
        <Notice
          kind="error"
          title="The studio did not answer"
          actions={
            <button type="button" class="btn btn-primary" onClick={load}>
              Try again
            </button>
          }
        >
          Lessons need the studio. Check your connection and try again.
        </Notice>
      )}
      {s.problem !== null && (
        <ProblemNotice
          problem={s.problem}
          onRetry={() => lesson.retry()}
          onEnd={() => void lesson.end()}
          onDismiss={() => lesson.dismissProblem()}
        />
      )}
      <div class="lesson">
        <div class="lesson-main">
          <Stage
            canvasRef={canvas}
            phase={s.phase}
            step={s.step}
            title={topic.title[lang]}
            blurb={topic.blurb[lang]}
            lang={lang}
          />
          {s.phase === 'live' && (
            <>
              <CueStrip cues={s.cues} elapsed={s.elapsed} />
              <Controls lesson={lesson} state={s} hosted={s.engine === 'hosted'} />
            </>
          )}
        </div>
        <aside class="lesson-rail">
          {s.phase === 'live' ? (
            <Transcript lines={s.lines} active={s.active} lang={lang} />
          ) : typeof config === 'string' ? (
            config === 'loading' ? (
              <div class="card" role="status">
                <span class="spin" aria-hidden="true" />
                <span class="sr-only">Loading…</span>
              </div>
            ) : null
          ) : (
            <Setup
              config={config}
              pick={pick}
              busy={s.phase === 'preparing'}
              ended={s.ended}
              onPick={setPick}
              onStart={start}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
