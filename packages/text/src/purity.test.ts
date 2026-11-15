/**
 * R1.5 and P1 for text: evaluating and drawing text frames, from the first
 * font load and shaping through kinetic units, masks, auto-fit and text on a
 * path, never reads the clock, unseeded randomness or timers, and gives the
 * same bytes on every render.
 */
import { composition, tween } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import { createFrameRenderer, frameHash } from '@omni/render';
import { describe, expect, it } from 'vitest';
import { text } from './index.ts';

const ir = composition({
  id: 'text-purity',
  width: 480,
  height: 270,
  fps: 30,
  duration: 1,
  children: [
    text({
      id: 'words',
      text: 'Motion that lands on the word',
      style: 'title',
      fill: '#ffffff',
      x: 240,
      y: 40,
      kinetic: { by: 'word', from: { opacity: 0, y: 20, rotation: -6 } },
      progress: tween(0, 1, { duration: 0.8 }),
    }),
    text({
      id: 'arabic',
      text: 'حركة تنطق مع كل كلمة',
      style: 'arabic',
      fill: '#fde68a',
      x: 240,
      y: 100,
      kinetic: { by: 'grapheme' },
      progress: tween(0, 1, { duration: 0.8 }),
    }),
    text({
      id: 'fit',
      text: 'A headline that has to fit',
      size: 90,
      width: 220,
      height: 70,
      fit: 'shrink',
      x: 120,
      y: 180,
    }),
    text({
      id: 'curve',
      text: 'along the curve',
      font: 'Caveat',
      size: 30,
      fill: '#86efac',
      path: 'M 260 230 C 320 160, 420 160, 470 230',
      pathAlign: 'center',
    }),
    text({ id: 'weight', text: 'Weight', size: 40, x: 380, y: 140, weight: tween(200, 900, { duration: 1 }) }),
  ],
});

describe('purity and determinism of text frames', () => {
  it('loads fonts, shapes and draws every frame without the clock, randomness or timers', async () => {
    const renderer = await createFrameRenderer(ir, { background: '#101820' });
    const first: string[] = [];
    for (let frame = 0; frame < renderer.frameCount; frame++) {
      first.push(withPurityGuard(() => frameHash(renderer.render(frame))));
    }
    renderer.dispose();
    const again = await createFrameRenderer(ir, { background: '#101820', layerCache: { ignoreCost: true } });
    const second: string[] = [];
    for (let frame = renderer.frameCount - 1; frame >= 0; frame--) second[frame] = frameHash(again.render(frame));
    again.dispose();
    expect(second).toEqual(first);
    expect(new Set(first).size).toBeGreaterThan(20);
  });
});
