/**
 * Reference scene for layout (T4): a title, a body paragraph, a chart
 * placeholder and a caption bar, placed only by relations and containers.
 * Nothing in the foreground has an x or y. The default export is 16:9 at
 * 1920x1080, with the chart beside the text; `vertical` is 9:16 at
 * 1080x1920 with everything stacked, the chart filling what the text and
 * the caption bar leave. Both keep inside their safe zone (EBU graphics-safe
 * for 16:9, the strictest edge of TikTok, Reels and Shorts for 9:16), the
 * text re-wraps to the width the relations give it, and a label rides on
 * top of a growing bar (a relation to a moving node). All four blocks are
 * flagged `avoid`; the layout report shows no overlap at any frame.
 *
 * Render: pnpm omni render examples/spine/layout.ts -o out/layout.mp4  (add --export vertical)
 */
import { type Composition, composition, group, keyframes, rect, tween } from '@omni/core';
import { column, row, stack } from '@omni/layout';
import { text } from '@omni/text';

type Format = 'landscape' | 'vertical';

export const TITLE = 'Layout by relation';
export const BODY =
  'Every box on this screen is placed by a relation or a container, never by a pixel. Change the format and the same scene re-flows to fit the safe zone.';
export const CAPTIONS = ['Say where things go, not how far.', 'Every block stays clear of the others.'];

/** Bar heights as fractions of the tallest, for the chart placeholder. */
const BARS = [0.42, 0.58, 0.5, 0.74, 1, 0.86];
const PEAK = 4;

function backdrop(width: number, height: number) {
  return group({
    id: 'backdrop',
    children: [
      rect({
        id: 'sky',
        x: width / 2,
        y: height / 2,
        width,
        height,
        fill: {
          type: 'linear',
          from: [0, -height / 2],
          to: [0, height / 2],
          stops: [
            { offset: 0, color: '#0b1220' },
            { offset: 1, color: '#141a34' },
          ],
        },
      }),
      // The safe zone, faintly: placed by stretching to it on both axes.
      rect({
        id: 'safe-guide',
        stroke: 'rgba(148, 163, 184, 0.22)',
        strokeWidth: 2,
        dash: [10, 14],
        radius: 12,
        layout: { alignX: { to: 'safe', edge: 'stretch' }, alignY: { to: 'safe', edge: 'stretch' } },
      }),
    ],
  });
}

function title(f: Format) {
  return text({
    id: 'title',
    text: TITLE,
    style: 'display',
    size: f === 'vertical' ? 84 : 96,
    fill: '#f8fafc',
    kinetic: { by: 'word', from: { opacity: 0, y: 48 }, stagger: 0.4, easing: 'cubic-out', origin: 'baseline' },
    progress: tween(0, 1, { start: 0.2, duration: 1.2, easing: 'linear' }),
    layout:
      f === 'vertical'
        ? {
            alignX: { to: 'safe', edge: 'stretch' },
            alignY: { to: 'safe', edge: 'top', margin: 8 },
            safe: true,
            avoid: 24,
          }
        : {
            alignX: { to: 'safe', edge: 'left', margin: 24 },
            alignY: { to: 'safe', edge: 'top', margin: 24 },
            safe: true,
            avoid: 24,
          },
  });
}

function body(f: Format) {
  return text({
    id: 'body',
    text: BODY,
    style: 'body',
    size: f === 'vertical' ? 30 : 34,
    fill: '#cbd5e1',
    kinetic: { by: 'line', from: { opacity: 0, y: 24 }, stagger: 0.5, easing: 'cubic-out' },
    progress: tween(0, 1, { start: 0.9, duration: 1.0, easing: 'linear' }),
    layout:
      f === 'vertical'
        ? { below: { to: 'title', margin: 28 }, alignX: { to: 'safe', edge: 'stretch' }, safe: true, avoid: 24 }
        : {
            below: { to: 'title', margin: 32 },
            alignX: { to: 'title', edge: 'left' },
            // Its width is what the chart leaves: the text wraps to fit.
            leftOf: { to: 'chart', margin: 72 },
            safe: true,
            avoid: 24,
          },
  });
}

/** A chart placeholder: a card holding a label and a row of bars that grow from the bottom. */
function chart(f: Format) {
  const tallest = f === 'vertical' ? 250 : 330;
  const bars = BARS.map((u, i) =>
    rect({
      id: `bar-${i}`,
      radius: [10, 10, 4, 4],
      fill: i === PEAK ? '#f59e0b' : 'rgba(99, 102, 241, 0.85)',
      height: keyframes([
        [1.5 + i * 0.16, 0],
        [2.5 + i * 0.16, u * tallest, 'cubic-out'],
      ]),
      layout: { grow: 1 },
    }),
  );
  return stack({
    id: 'chart',
    padding: 32,
    fill: 'rgba(15, 23, 42, 0.92)',
    stroke: 'rgba(148, 163, 184, 0.35)',
    strokeWidth: 2,
    radius: 28,
    opacity: tween(0, 1, { start: 1.2, duration: 0.5 }),
    scale: tween(0.96, 1, { start: 1.2, duration: 0.8, easing: 'cubic-out' }),
    layout:
      f === 'vertical'
        ? {
            below: { to: 'body', margin: 36 },
            above: { to: 'caption', margin: 36 },
            alignX: { to: 'safe', edge: 'stretch' },
            safe: true,
            avoid: 24,
          }
        : {
            alignX: { to: 'safe', edge: 'right', margin: 24 },
            alignY: { to: 'body', edge: 'top' },
            aspect: 4 / 3,
            safe: true,
            avoid: 24,
          },
    ...(f === 'vertical' ? {} : { width: 760 }),
    children: [
      column({
        id: 'chart-body',
        gap: 20,
        children: [
          text({ id: 'chart-label', text: 'SCENES BUILT PER WEEK', style: 'label', fill: '#94a3b8' }),
          row({ id: 'bars', gap: 18, align: 'end', layout: { grow: 1 }, children: bars }),
        ],
      }),
    ],
  });
}

/** A value label that rides on top of the tallest bar while it grows. */
function peak() {
  return text({
    id: 'peak',
    text: '+38%',
    style: 'title',
    size: 36,
    fill: '#fde68a',
    opacity: tween(0, 1, { start: 2.6, duration: 0.4 }),
    layout: { above: { to: `bar-${PEAK}`, margin: 12 }, alignX: `bar-${PEAK}` },
  });
}

function caption(f: Format) {
  return stack({
    id: 'caption',
    padding: [18, 32, 18, 32],
    fill: 'rgba(2, 6, 23, 0.82)',
    stroke: 'rgba(245, 158, 11, 0.55)',
    strokeWidth: 2,
    radius: 20,
    opacity: tween(0, 1, { start: 0.4, duration: 0.4 }),
    layout:
      f === 'vertical'
        ? {
            alignX: { to: 'safe', edge: 'stretch' },
            alignY: { to: 'safe', edge: 'bottom', margin: 8 },
            safe: true,
            avoid: 24,
          }
        : { alignX: 'safe', alignY: { to: 'safe', edge: 'bottom', margin: 24 }, safe: true, avoid: 24 },
    // Both lines take part in sizing, so the bar keeps its size when the caption changes.
    children: CAPTIONS.map((line, i) =>
      text({
        id: `caption-${i}`,
        text: line,
        style: 'caption',
        size: f === 'vertical' ? 30 : 32,
        align: 'center',
        fill: '#f1f5f9',
        window: i === 0 ? [0, 3] : [3, 6],
      }),
    ),
  });
}

function scene(f: Format): Composition {
  const [width, height] = f === 'vertical' ? [1080, 1920] : [1920, 1080];
  return composition({
    id: f === 'vertical' ? 'spine-layout-vertical' : 'spine-layout',
    width,
    height,
    fps: 30,
    duration: 6,
    children: [backdrop(width, height), title(f), body(f), chart(f), peak(), caption(f)],
  });
}

export default scene('landscape');
export const vertical = scene('vertical');
