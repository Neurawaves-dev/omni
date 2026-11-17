/** The transcript: what the tutor says, with the word being spoken marked, and what the viewer asked. */
import { useEffect, useRef } from 'preact/hooks';
import type { Line } from './lesson.ts';
import { words } from './strings.ts';
import type { Lang } from './topics.ts';
import { splitWords } from './words.ts';

type Props = {
  lines: readonly Line[];
  active: { line: number; word: number } | null;
  lang: Lang;
};

const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Transcript({ lines, active, lang }: Props) {
  const t = words(lang).transcript;
  const box = useRef<HTMLDivElement>(null);
  const last = lines[lines.length - 1];
  // New words keep the end of the transcript in view, unless the reader scrolled up to read.
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    if (nearEnd) el.scrollTo({ top: el.scrollHeight, behavior: reduced() ? 'auto' : 'smooth' });
  }, [last?.text, lines.length]);

  return (
    <section class="transcript-wrap" aria-labelledby="transcript-title">
      <h2 id="transcript-title" class="rail-title">
        {t.title}
      </h2>
      {/* Not a live region: the tutor is speaking these words aloud. It takes focus so the keyboard can scroll it. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1) */}
      <div class="transcript" ref={box} role="log" aria-live="off" tabIndex={0}>
        {lines.length === 0 && <p class="muted transcript-empty">{t.empty}</p>}
        {lines.map((line) => (
          <div key={line.id} class="line" data-role={line.role}>
            <span class="who">{line.role === 'assistant' ? t.tutor : t.you}</span>
            {line.role === 'assistant' ? (
              <p class="said" lang={lang}>
                {splitWords(line.text).map((word, i) => (
                  // The words never reorder, so their position is their key.
                  <span key={i} class="w" data-on={active?.line === line.id && active.word === i}>
                    {word}{' '}
                  </span>
                ))}
              </p>
            ) : (
              <p class="asked" dir="auto">
                {line.text}
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
