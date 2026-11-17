/** The studio canvas, loaded on demand: the player, CanvasKit's loader and the scene compiler are a chunk of its own. */
import { LazyPage } from '../components/lazy-page.tsx';

export const StudioPage = () => (
  <LazyPage title="Studio" name="studio" load={() => import('../studio/page.tsx').then((m) => m.Studio)} />
);
