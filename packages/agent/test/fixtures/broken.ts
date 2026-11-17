import { composition, rect } from '@omni/core';

// Two nodes with the same id: composition() refuses it.
export default composition({
  id: 'broken',
  width: 320,
  height: 180,
  fps: 30,
  duration: 1,
  children: [rect({ id: 'dup', width: 10, height: 10 }), rect({ id: 'dup', width: 20, height: 20 })],
});
