/** The pages that come next. They say what they will hold and nothing more: no sample data. */
import { onLinkClick, PAGES, type PagePath } from '../router.ts';

const ABOUT: Record<string, { title: string; body: string }> = {
  '/studio': {
    title: 'The studio canvas',
    body: 'Play a composition with a timeline, inspect what is on the canvas, switch themes, and export an MP4 in the browser.',
  },
  '/library': {
    title: 'Your renders',
    body: 'Every render you save lives here. Play it, download it, or delete it.',
  },
  '/themes': {
    title: 'Themes',
    body: 'Browse the built-in looks side by side and see how the same scene reads in each one.',
  },
};

const toLive = onLinkClick('/live');

export function Soon({ page }: { page: PagePath }) {
  const about = ABOUT[page];
  const label = PAGES.find((p) => p.path === page)?.label ?? '';
  return (
    <section class="soon" aria-labelledby="page-title">
      <p class="chip">Coming next</p>
      <h1 id="page-title">{about?.title ?? label}</h1>
      <p class="muted soon-body">{about?.body}</p>
      <a class="btn btn-primary" href="/live" onClick={toLive}>
        Go to live lessons
      </a>
    </section>
  );
}
