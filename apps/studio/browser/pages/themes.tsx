/** The theme gallery, loaded on demand: its contrast report is a chunk of its own, and the live preview loads on first use. */
import { LazyPage } from '../components/lazy-page.tsx';

export const ThemesPage = () => (
  <LazyPage title="Themes" name="themes" load={() => import('../themes/page.tsx').then((m) => m.Themes)} />
);
