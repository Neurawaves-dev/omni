/**
 * The first draft of a title card, with problems on purpose: a glyph the font does not have, a block that
 * leaves the safe zone, and two blocks on top of each other. `omni check` lists all three with their paths
 * (the agent-loop scene of the demo shows that output), and `fixed.ts` is the same card after the fixes.
 * This file is the one demo scene that is meant to fail its check; a test pins the three codes.
 */
import { composition, rect } from '@omni/core';
import { text } from '@omni/text';
import '@omni/themes';

export default composition({
  id: 'demo-loop-draft',
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 3,
  theme: { id: 'clay' },
  children: [
    rect({ id: 'ground', x: 960, y: 540, width: 1920, height: 1080, fill: '#f6f1e7' }),
    text({
      id: 'title',
      text: 'Launch day: everything ships',
      style: 'headline',
      size: 112,
      x: 160,
      y: 300,
      anchorX: 0,
      layout: { safe: true, avoid: 24 },
    }),
    text({
      id: 'subtitle',
      text: 'One scene, ten looks.',
      style: 'title',
      size: 48,
      x: 170,
      y: 308,
      anchorX: 0,
      layout: { safe: true, avoid: 24 },
    }),
    text({
      id: 'note',
      text: 'Made with Omni',
      style: 'caption',
      x: 1890,
      y: 1050,
      anchorX: 1,
      layout: { safe: true },
    }),
  ],
});
