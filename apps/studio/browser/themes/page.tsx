/**
 * The theme gallery: the ten built-in themes side by side. Each card has the gallery scene's still in that theme, a
 * live preview, the palette, and the contrast results the theme was checked on. "Use this theme" puts it on the
 * studio canvas. Everything shown is the theme's own data (the build reads it from @omni/themes), never a copy.
 */
import { THEME_REPORTS } from 'virtual:theme-report';
import { useState } from 'preact/hooks';
import { choiceStore, choose } from '../choice.ts';
import { navigate } from '../router.ts';
import { useStore } from '../store.ts';
import { ThemeCard } from './card.tsx';
import { verdict } from './contrast.tsx';

export function Themes() {
  const choice = useStore(choiceStore);
  const [live, setLive] = useState<string | null>(null);
  const passing = THEME_REPORTS.filter((t) => verdict(t).all).length;

  return (
    <div class="themes">
      <header class="library-head">
        <div>
          <h1 id="page-title" tabIndex={-1}>
            Themes
          </h1>
          <p class="muted studio-lead">
            One scene, ten looks. Color, type, shape and motion all come from the theme; nothing in the scene names
            them.
          </p>
        </div>
        <p class="chip num">
          {passing} of {THEME_REPORTS.length} pass WCAG AA
        </p>
      </header>
      <ul class="theme-grid" aria-label="Built-in themes">
        {THEME_REPORTS.map((report) => (
          <ThemeCard
            key={report.id}
            report={report}
            inUse={choice.theme === report.id}
            live={live === report.id}
            onLive={(on) => setLive(on ? report.id : null)}
            onUse={() => {
              choose({ theme: report.id });
              navigate('/studio');
              window.scrollTo(0, 0);
            }}
          />
        ))}
      </ul>
    </div>
  );
}
