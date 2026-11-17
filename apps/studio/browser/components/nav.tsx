/** The main navigation. Studio, Library and Themes are the next pages, so they say so. */
import { onLinkClick, PAGES, type PagePath } from '../router.ts';

export function Nav({ page }: { page: PagePath }) {
  return (
    <nav class="nav" aria-label="Main">
      {PAGES.map((p) => (
        <a
          key={p.path}
          href={p.path}
          class="nav-link"
          aria-current={page === p.path ? 'page' : undefined}
          onClick={onLinkClick(p.path)}
        >
          {p.label}
          {!p.ready && <span class="nav-soon">Soon</span>}
        </a>
      ))}
    </nav>
  );
}
