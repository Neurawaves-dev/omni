/**
 * The controls of a running lesson: hold to talk (the button, or Space or Enter
 * on it), interrupt, a typed question, and end. The microphone's level and state
 * sit under the buttons, and typing always works, with or without a microphone.
 */
import { useRef } from 'preact/hooks';
import { HandIcon, MicIcon, MicOffIcon, SendIcon } from '../components/icons.tsx';
import type { Lesson, LessonState } from './lesson.ts';
import { words } from './strings.ts';
import type { Lang } from './topics.ts';

type Props = { lesson: Lesson; state: LessonState; hosted: boolean; lang: Lang };

export function Controls({ lesson, state, hosted, lang }: Props) {
  const t = words(lang);
  const c = t.controls;
  const input = useRef<HTMLInputElement>(null);
  const ready = state.mic === 'ready';
  const spent = state.problem?.kind === 'budget';
  const holdKey = (event: KeyboardEvent) => event.key === ' ' || event.key === 'Enter';

  const submit = (event: Event) => {
    event.preventDefault();
    const el = input.current;
    if (el === null || el.value.trim() === '') return;
    lesson.ask(el.value);
    el.value = '';
  };

  return (
    <div class="controls">
      <div class="controls-row">
        <button
          type="button"
          class="btn btn-primary btn-lg talk"
          aria-pressed={state.talking}
          aria-describedby="mic-status"
          disabled={!ready || spent}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            lesson.pressTalk();
          }}
          onPointerUp={() => lesson.releaseTalk()}
          onPointerCancel={() => lesson.releaseTalk()}
          onKeyDown={(event) => {
            if (!holdKey(event) || event.repeat) return;
            event.preventDefault();
            lesson.pressTalk();
          }}
          onKeyUp={(event) => {
            if (!holdKey(event)) return;
            event.preventDefault();
            lesson.releaseTalk();
          }}
          onBlur={() => lesson.releaseTalk()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {ready ? <MicIcon /> : <MicOffIcon />}
          {state.talking ? c.talking : c.talk}
        </button>
        <button type="button" class="btn btn-lg interrupt" disabled={!state.busy} onClick={() => lesson.interrupt()}>
          <HandIcon />
          {c.interrupt}
        </button>
        <button type="button" class="btn btn-ghost end" onClick={() => void lesson.end()}>
          {t.endLesson}
        </button>
      </div>
      <div class="mic-line">
        <span class="level" data-on={ready} aria-hidden="true">
          <i style={{ transform: `scaleX(${ready ? state.level.toFixed(3) : 0})` }} />
        </span>
        <span id="mic-status" class="hint">
          <bdi>
            {state.talking ? c.recording : c.mic[state.mic]}
            {hosted && ready && !state.talking ? c.hostedHint : ''}
          </bdi>
        </span>
      </div>
      <form class="ask" onSubmit={submit}>
        <label class="sr-only" for="ask">
          {c.ask}
        </label>
        <input
          id="ask"
          ref={input}
          class="input"
          name="question"
          autocomplete="off"
          // The question may be in either language, whatever the page's direction.
          dir="auto"
          enterkeyhint="send"
          placeholder={c.askPlaceholder}
          disabled={spent}
        />
        <button type="submit" class="btn btn-primary send" disabled={spent}>
          <SendIcon />
          {c.send}
        </button>
      </form>
    </div>
  );
}
