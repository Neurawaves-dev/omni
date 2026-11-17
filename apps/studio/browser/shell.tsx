/** The app shell: skip link, top bar (product, navigation, budget, theme, account) and the page. */
import { useEffect, useRef } from 'preact/hooks';
import { AccountMenu } from './components/account-menu.tsx';
import { BudgetChip } from './components/budget-chip.tsx';
import { Mark } from './components/icons.tsx';
import { Nav } from './components/nav.tsx';
import { ThemeMenu } from './components/theme-menu.tsx';
import { LibraryPage } from './pages/library.tsx';
import { LivePage } from './pages/live.tsx';
import { StudioPage } from './pages/studio.tsx';
import { ThemesPage } from './pages/themes.tsx';
import { onLinkClick, PAGES, usePage } from './router.ts';

const toHome = onLinkClick('/live');

export function Shell() {
  const page = usePage();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  const label = PAGES.find((p) => p.path === page)?.label ?? 'Live';

  // Each page names the tab. After a move to another page, focus goes to the page so a keyboard or screen reader
  // user starts at its top; the first render keeps the browser's own focus.
  useEffect(() => {
    document.title = `${label} · Omni studio`;
    if (first.current) first.current = false;
    else main.current?.focus({ preventScroll: true });
  }, [label]);

  return (
    <>
      <a class="skip" href="#main">
        Skip to content
      </a>
      <header class="topbar">
        <a class="brand" href="/live" aria-label="Omni studio, live lessons" onClick={toHome}>
          <Mark />
          <span class="display" translate={false}>
            Omni
          </span>
        </a>
        <Nav page={page} />
        <div class="tools">
          <BudgetChip />
          <ThemeMenu />
          <AccountMenu />
        </div>
      </header>
      <main id="main" class="page" ref={main} tabIndex={-1}>
        {page === '/live' && <LivePage />}
        {page === '/studio' && <StudioPage />}
        {page === '/library' && <LibraryPage />}
        {page === '/themes' && <ThemesPage />}
      </main>
    </>
  );
}
