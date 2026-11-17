/** The render library, loaded on demand. */
import { LazyPage } from '../components/lazy-page.tsx';

export const LibraryPage = () => (
  <LazyPage title="Library" name="library" load={() => import('../library/page.tsx').then((m) => m.Library)} />
);
