/**
 * Reference scene for text (T3): 8 s at 1080p30 with an English headline
 * revealed word by word, an Arabic line revealed letter by letter through a
 * mask over its one shaped run, a mixed-direction line (Arabic with an
 * English product name and numbers), an auto-fit card whose box grows while
 * its text refits, text on a curve, and an animated variable weight.
 *
 * Render: pnpm omni render examples/spine/type.ts -o out/type.mp4
 */
import { composition, ellipse, group, path, rect, tween } from '@omni/core';
import { text } from '@omni/text';

const W = 1920;
const H = 1080;

/** The Arabic reference line: "Motion that speaks with every word". */
export const ARABIC_LINE = 'حركة تنطق مع كل كلمة';

/** The mixed-direction line: "Try Omni Studio now, free for 14 days". */
export const MIXED_LINE = ['جرّب ', 'Omni Studio', ' الآن مجانًا لمدة 14 يومًا'];

const CURVE = 'M 1080 960 C 1260 700, 1720 700, 1880 960';

function backdrop() {
  return group({
    id: 'backdrop',
    children: [
      rect({
        id: 'sky',
        x: W / 2,
        y: H / 2,
        width: W,
        height: H,
        fill: {
          type: 'linear',
          from: [0, -H / 2],
          to: [0, H / 2],
          stops: [
            { offset: 0, color: '#0b1220' },
            { offset: 1, color: '#151a33' },
          ],
        },
      }),
      ellipse({
        id: 'glow',
        x: W / 2,
        y: 340,
        width: 1500,
        height: 700,
        fill: {
          type: 'radial',
          center: [0, 0],
          radius: 750,
          stops: [
            { offset: 0, color: 'rgba(99, 102, 241, 0.18)' },
            { offset: 1, color: 'rgba(99, 102, 241, 0)' },
          ],
        },
      }),
    ],
  });
}

/** A small label whose weight moves along the wght axis. */
function label() {
  return text({
    id: 'label',
    text: 'OMNI  TYPE',
    style: 'label',
    size: 28,
    letterSpacing: 9,
    fill: '#94a3b8',
    x: W / 2,
    y: 112,
    opacity: tween(0, 1, { duration: 0.6 }),
    weight: tween(300, 800, { start: 0.2, duration: 7.4, easing: 'sine-in-out' }),
  });
}

/** The English headline, revealed word by word. */
function headline() {
  return text({
    id: 'headline',
    text: 'Motion that lands on every word',
    style: 'display',
    size: 104,
    fill: '#f8fafc',
    width: 1700,
    align: 'center',
    x: W / 2,
    y: 236,
    kinetic: {
      by: 'word',
      from: { opacity: 0, y: 56, scale: 0.92 },
      stagger: 0.38,
      easing: 'cubic-out',
      origin: 'baseline',
    },
    progress: tween(0, 1, { start: 0.3, duration: 1.8, easing: 'linear' }),
  });
}

/** The Arabic line, revealed letter by letter through a mask over its one shaped run (right to left). */
function arabic() {
  return text({
    id: 'arabic',
    text: ARABIC_LINE,
    font: 'Noto Naskh Arabic',
    fallback: [],
    size: 92,
    fill: '#fde68a',
    x: W / 2,
    y: 426,
    kinetic: { by: 'grapheme', stagger: 0.18, easing: 'sine-out' },
    progress: tween(0, 1, { start: 1.6, duration: 2.0, easing: 'linear' }),
  });
}

/** Arabic with an English product name and numbers, words rising in reading order. */
function mixed() {
  const [before, name, after] = MIXED_LINE as [string, string, string];
  return text({
    id: 'mixed',
    spans: [{ text: before }, { text: name, font: 'Inter', weight: 650, fill: '#fbbf24' }, { text: after }],
    font: ['Noto Kufi Arabic', 'Inter'],
    size: 58,
    fill: '#e2e8f0',
    x: W / 2,
    y: 580,
    kinetic: { by: 'word', from: { opacity: 0, y: 36 }, stagger: 0.45, easing: 'quart-out' },
    progress: tween(0, 1, { start: 3.0, duration: 1.4, easing: 'linear' }),
  });
}

/** A card whose box grows while its headline refits (binary search on the font size). */
function card() {
  const width = tween(560, 900, { start: 5.0, duration: 2.2, easing: 'cubic-in-out' });
  return group({
    id: 'card',
    x: 520,
    y: 850,
    opacity: tween(0, 1, { start: 4.2, duration: 0.5 }),
    scale: tween(0.96, 1, { start: 4.2, duration: 0.8, easing: 'cubic-out' }),
    children: [
      rect({
        id: 'card-box',
        width,
        height: 250,
        radius: 28,
        fill: 'rgba(15, 23, 42, 0.9)',
        stroke: '#334155',
        strokeWidth: 2,
      }),
      text({
        id: 'fit',
        text: 'Auto-fit sizes each headline to its box, however long the copy',
        font: 'Inter',
        weight: 700,
        size: 140,
        fill: '#f1f5f9',
        width: tween(500, 840, { start: 5.0, duration: 2.2, easing: 'cubic-in-out' }),
        height: 200,
        fit: 'shrink',
        align: 'center',
        valign: 'middle',
      }),
    ],
  });
}

/** Text on a curve, sliding along it, with its path drawn faintly underneath. */
function curve() {
  return group({
    id: 'curve',
    opacity: tween(0, 1, { start: 4.6, duration: 0.6 }),
    children: [
      path({
        id: 'curve-path',
        d: CURVE,
        stroke: 'rgba(134, 239, 172, 0.35)',
        strokeWidth: 3,
        dash: [10, 12],
        strokeCap: 'round',
      }),
      text({
        id: 'on-curve',
        text: 'text can follow any path',
        font: 'Caveat',
        size: 66,
        weight: 600,
        fill: '#86efac',
        path: CURVE,
        pathAlign: 'center',
        pathOffset: tween(-90, 40, { start: 4.6, duration: 3.4, easing: 'sine-in-out' }),
        // Poses on a path are in the tangent frame: y lifts the words off the dashed guide along its normal.
        kinetic: { by: 'word', from: { opacity: 0, y: -60 }, to: { y: -18 }, stagger: 0.5, easing: 'back-out' },
        progress: tween(0, 1, { start: 4.8, duration: 1.4, easing: 'linear' }),
      }),
    ],
  });
}

export default composition({
  id: 'spine-type',
  width: W,
  height: H,
  fps: 30,
  duration: 8,
  seed: 3,
  children: [backdrop(), label(), headline(), arabic(), mixed(), card(), curve()],
});
