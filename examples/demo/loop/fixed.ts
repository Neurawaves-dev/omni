/**
 * The title card of `draft.ts` after the fixes `omni check` asked for: every block is placed by relation to the
 * safe zone or to the block above it, and the collision pass has nothing left to move. The demo's agent-loop
 * scene runs `omni check`, `omni sheet` and `omni inspect` on this file and shows what they print.
 */
import { composition, rect, tween } from '@omni/core';
import { text } from '@omni/text';
import { getTheme, tokensOf } from '@omni/themes';

const T = tokensOf(getTheme('clay'));
const ENTER = T['motion.easing.enter'] as string;

export default composition({
  id: 'demo-loop-fixed',
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 3,
  theme: { id: 'clay' },
  children: [
    rect({ id: 'ground', x: 960, y: 540, width: 1920, height: 1080, fill: T['color.bg'] as string }),
    text({
      id: 'title',
      text: 'Launch day: everything ships',
      style: 'headline',
      size: 112,
      anchorX: 0,
      kinetic: { by: 'word', from: { opacity: 0, y: 24 }, stagger: 0.6, easing: ENTER as never },
      progress: tween(0, 1, { start: 0.1, duration: 1.0, easing: 'linear' }),
      layout: { alignX: { to: 'safe', edge: 'left' }, alignY: { to: 'safe', edge: 'center' }, safe: true, avoid: 24 },
    }),
    rect({
      id: 'rule',
      width: 220,
      height: 8,
      fill: T['color.accent'] as string,
      scaleX: tween(0, 1, { start: 0.9, duration: 0.5, easing: ENTER as never }),
      originX: -110,
      layout: { below: { to: 'title', margin: 28 }, alignX: { to: 'title', edge: 'left' } },
    }),
    text({
      id: 'subtitle',
      text: 'One scene, ten looks.',
      style: 'title',
      size: 48,
      anchorX: 0,
      opacity: tween(0, 1, { start: 1.2, duration: 0.5, easing: ENTER as never }),
      layout: { below: { to: 'rule', margin: 28 }, alignX: { to: 'title', edge: 'left' }, safe: true, avoid: 24 },
    }),
    text({
      id: 'note',
      text: 'Made with Omni',
      style: 'caption',
      fill: T['color.muted'] as string,
      anchorX: 1,
      layout: { alignX: { to: 'safe', edge: 'right' }, alignY: { to: 'safe', edge: 'bottom' }, safe: true },
    }),
  ],
});
