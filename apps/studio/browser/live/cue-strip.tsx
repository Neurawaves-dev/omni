/**
 * Cues on a strip as they fire. Each mark sits at the second it was applied; the
 * strip is the first 30 seconds of the lesson and then the latest 90, so
 * marks do not crowd. The shape says what happened (a filled dot fired, a diamond
 * was dropped, a ring was cancelled by an interruption), not only the color. The list
 * underneath the marks is what a screen reader reads.
 */
import type { CueMark } from './lesson.ts';

const WINDOW_MIN = 30;
const WINDOW_MAX = 90;

export const clock = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const label = (c: CueMark): string => `${c.verb}${c.args.length === 0 ? '' : ` ${c.args[0]}`}`;

const STATUS: Record<CueMark['status'], string> = {
  fired: 'applied',
  dropped: 'dropped',
  cancelled: 'cancelled by an interruption',
};

export function CueStrip({ cues, elapsed }: { cues: readonly CueMark[]; elapsed: number }) {
  const end = Math.max(WINDOW_MIN, Math.min(WINDOW_MAX, elapsed + 2));
  const start = Math.max(0, elapsed + 2 - end);
  const shown = cues.filter((c) => c.at >= start);
  const latest = cues[cues.length - 1];
  const odd = cues.some((c) => c.status !== 'fired');
  return (
    <section class="strip" aria-labelledby="strip-title">
      <div class="strip-head">
        <h2 id="strip-title" class="rail-title">
          Cues
        </h2>
        {/* English words and numbers: in a right-to-left lesson they keep their own order. */}
        <bdi class="num muted" dir="ltr">
          {cues.length === 0 ? 'None yet' : `${cues.length} so far`} · {clock(elapsed)}
        </bdi>
      </div>
      <ol class="track" aria-label="Cues in the order they fired">
        {shown.map((c) => (
          <li
            key={c.key}
            class="mark"
            data-status={c.status}
            style={{ insetInlineStart: `${(((c.at - start) / end) * 100).toFixed(2)}%` }}
          >
            <span class="sr-only">
              {label(c)}, {STATUS[c.status]}, at {clock(c.at)}
            </span>
          </li>
        ))}
      </ol>
      <p class="strip-latest muted">
        <bdi>
          {latest === undefined ? 'Each picture or highlight the tutor makes lands here.' : `Latest: ${label(latest)}`}
        </bdi>
        {odd && (
          <bdi class="strip-key" aria-hidden="true">
            {' '}
            ◆ dropped · ○ cancelled
          </bdi>
        )}
      </p>
    </section>
  );
}
