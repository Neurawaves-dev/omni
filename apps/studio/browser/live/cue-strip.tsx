/**
 * Cues on a strip as they fire. Each mark sits at the second it was applied; the
 * strip is the first 30 seconds of the lesson and then the latest 90, so
 * marks do not crowd. The shape says what happened (a filled dot fired, a diamond
 * was dropped, a ring was cancelled by an interruption), not only the color. The list
 * underneath the marks is what a screen reader reads. Cues are named in words, in
 * the lesson's language ("Highlight bar 1", "إبراز الشريط ١").
 */
import type { CueMark } from './lesson.ts';
import { clock, cueName, words } from './strings.ts';
import type { Lang } from './topics.ts';

const WINDOW_MIN = 30;
const WINDOW_MAX = 90;

export function CueStrip({ cues, elapsed, lang }: { cues: readonly CueMark[]; elapsed: number; lang: Lang }) {
  const t = words(lang).cues;
  const end = Math.max(WINDOW_MIN, Math.min(WINDOW_MAX, elapsed + 2));
  const start = Math.max(0, elapsed + 2 - end);
  const shown = cues.filter((c) => c.at >= start);
  const latest = cues[cues.length - 1];
  const odd = cues.some((c) => c.status !== 'fired');
  return (
    <section class="strip" aria-labelledby="strip-title">
      <div class="strip-head">
        <h2 id="strip-title" class="rail-title">
          {t.title}
        </h2>
        {/* In the lesson's language and direction, isolated so the count and the clock keep their order. */}
        <bdi class="num muted" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
          {t.count(cues.length)} · {clock(elapsed, lang)}
        </bdi>
      </div>
      <ol class="track" aria-label={t.track}>
        {shown.map((c) => (
          <li
            key={c.key}
            class="mark"
            data-status={c.status}
            style={{ insetInlineStart: `${(((c.at - start) / end) * 100).toFixed(2)}%` }}
          >
            <span class="sr-only">{t.mark(cueName(c, lang), t.status[c.status], clock(c.at, lang))}</span>
          </li>
        ))}
      </ol>
      <p class="strip-latest muted">
        <bdi>{latest === undefined ? t.empty : t.latest(cueName(latest, lang))}</bdi>
        {odd && (
          <bdi class="strip-key" aria-hidden="true">
            {' '}
            {t.key}
          </bdi>
        )}
      </p>
    </section>
  );
}
