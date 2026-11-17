/** The live lesson page, loaded on demand: the engines, the player and the canvas loader are a chunk of its own. */
import { LazyPage } from '../components/lazy-page.tsx';

export const LivePage = () => (
  <LazyPage title="Live lessons" name="lesson" load={() => import('../live/page.tsx').then((m) => m.LiveLesson)} />
);
