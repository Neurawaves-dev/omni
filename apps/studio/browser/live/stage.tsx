/**
 * The canvas the tutor draws on, 16 by 9. The same canvas element stays in the
 * page from the start, because the player draws into it when the lesson begins;
 * until then a cover says what is coming, and while the lesson is being
 * prepared the cover says what is happening.
 */
import type { RefObject } from 'preact';
import type { LessonState } from './lesson.ts';
import { words } from './strings.ts';
import type { Lang } from './topics.ts';
import { H, W } from './topics.ts';

type Props = {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  phase: LessonState['phase'];
  step: string;
  title: string;
  blurb: string;
  lang: Lang;
};

export function Stage({ canvasRef, phase, step, title, blurb, lang }: Props) {
  return (
    <div class="stage" data-phase={phase}>
      <canvas ref={canvasRef} class="stage-canvas" width={W} height={H} aria-label={words(lang).canvas} role="img" />
      {phase !== 'live' && (
        <div class="stage-cover">
          {phase === 'preparing' ? (
            <p class="stage-step" role="status">
              <span class="spin" aria-hidden="true" />
              {step}
            </p>
          ) : (
            <>
              <p class="display stage-title">{title}</p>
              <p class="muted stage-blurb">{blurb}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
