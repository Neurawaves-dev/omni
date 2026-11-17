/**
 * A path router on the History API. The Worker serves the app shell for each of
 * these paths, so a reload or a shared link lands on the same page.
 */
import { useEffect, useState } from 'preact/hooks';

export const PAGES = [
  { path: '/live', label: 'Live', ready: true },
  { path: '/studio', label: 'Studio', ready: false },
  { path: '/library', label: 'Library', ready: false },
  { path: '/themes', label: 'Themes', ready: false },
] as const;

export type PagePath = (typeof PAGES)[number]['path'];

/** The page for a location: "/" is the live page; anything else unknown also falls back to it. */
export const pageFor = (pathname: string): PagePath => PAGES.find((p) => p.path === pathname)?.path ?? '/live';

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (path === location.pathname) return;
  if (options.replace === true) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

/** The current page; re-renders on back, forward and `navigate`. */
export function usePage(): PagePath {
  const [page, setPage] = useState(() => pageFor(location.pathname));
  useEffect(() => {
    const update = () => setPage(pageFor(location.pathname));
    addEventListener('popstate', update);
    return () => removeEventListener('popstate', update);
  }, []);
  return page;
}

/** Click handler for links: keeps the default for modified clicks (new tab, new window). */
export function onLinkClick(path: string) {
  return (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(path);
    window.scrollTo(0, 0);
  };
}
