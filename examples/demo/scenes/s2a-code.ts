/**
 * s2a-code: a scene is code, and one command renders it. The code on the left is ten lines of the gallery's
 * kinetic-title scene, read from its source file (nothing retyped), and the piece on the right is that scene drawn
 * live inside this one with `nest`. The command and what it printed come from a real run
 * (examples/demo/capture/terminal.ts).
 */
import { composition, group, keyframes, nest, rect, tween } from '@omni/core';
import '@omni/themes';
import { readFileSync } from 'node:fs';
import { text } from '@omni/text';
import kineticTitle from '../../gallery/kinetic-title/scene.ts';
import terminalData from '../data/terminal.json' with { type: 'json' };
import { captionBar, FPS, ground, H, look, unit, W, wipe } from '../kit.ts';

const u = await unit('s2a-code');
const L = look('clay');
const enter = L.easing('enter');
const FEATURES = { liga: 0, calt: 0 } as const;

// ---------------------------------------------------------------- the code, from the real source file
const source = readFileSync(new URL('../../gallery/kinetic-title/scene.ts', import.meta.url), 'utf8').split('\n');
const start2 = source.findIndex((line, i) => line === '    word({' && source[i + 1] === "      id: 'w2',");
if (start2 < 0) throw new Error('The excerpt of kinetic-title/scene.ts was not found.');
const EXCERPT = source.slice(start2, start2 + 10).map((line) => line.slice(2));

type Span = { text: string; fill: string };
/** Color the code by what each token is: strings, numbers, the two anchor calls, punctuation. */
function highlight(lines: string[]): Span[] {
  const spans: Span[] = [];
  const re = /('[^']*')|(\b\d+\b)|(\bsection\b|\bword\b|\bBEAT\b)|([A-Za-z_]\w*)(?=:)|(\w+)|(\s+)|(.)/g;
  const joined = lines.join('\n');
  for (const m of joined.matchAll(re)) {
    const [token, str, num, call, key] = m;
    const fill = str
      ? L.color('accent2')
      : num
        ? L.color('accent')
        : call
          ? L.color('accent')
          : key
            ? L.color('ink')
            : /^[\s\w]+$/.test(token as string)
              ? L.color('ink')
              : L.color('muted');
    spans.push({ text: token as string, fill });
  }
  return spans;
}

const CODE = { x: 64, y: 120, w: 880, h: 500, pad: 40, size: 30, pitch: 46 };
const codeY = (line: number): number => CODE.y + 52 + line * CODE.pitch;
const tCode = u.cueSeconds('code');
const anchorsWord = u.n.words.find((w) => /anchors/i.test(w.text));
const tAnchors = anchorsWord === undefined ? tCode + 3 : anchorsWord.start + 0.35;

// ---------------------------------------------------------------- the command and its real output
type Printed = { shown: string; lines: string[] };
const RENDER = (terminalData as { commands: Printed[] }).commands.find((c) => c.shown.startsWith('omni render'));
if (RENDER === undefined) throw new Error('No captured omni render in data/terminal.json.');
const STRIP = { x: 64, y: 650, w: 1792, h: 290 };
const tRender = u.cueSeconds('render');
const COMMAND = [...RENDER.shown];
const typeStart = tRender - 0.8;
const typeEnd = typeStart + COMMAND.length * 0.04;
const tEnter = typeEnd + 0.25;
const outputs = RENDER.lines.map((line, i) => ({ line, at: tEnter + 0.3 + i * 0.14 }));
const tPlay = tEnter + 0.2;
const stripY = (i: number) => STRIP.y + 48 + i * 40;

const PIECE = { x: 1000, y: 120, w: 856, h: 481 };

export default composition({
  id: 'demo-s2a-code',
  width: W,
  height: H,
  fps: FPS,
  duration: u.duration,
  seed: 35,
  theme: { id: 'clay' },
  anchors: u.anchors,
  children: [
    ground(L),
    // The code panel, typed from the word that says "code".
    rect({
      id: 'code-panel',
      x: CODE.x + CODE.w / 2,
      y: CODE.y + CODE.h / 2,
      width: CODE.w,
      height: CODE.h,
      radius: 20,
      fill: L.color('surface'),
      stroke: L.color('grid'),
      strokeWidth: 2,
      opacity: tween(0, 1, { start: 0.2, duration: 0.4, easing: enter }),
    }),
    text({
      id: 'code-file',
      text: 'gallery/kinetic-title/scene.ts',
      style: 'label',
      size: 20,
      fill: L.color('muted'),
      anchorX: 1,
      x: CODE.x + CODE.w - 28,
      y: CODE.y + 28,
      opacity: tween(0, 1, { start: 0.4, duration: 0.4, easing: enter }),
    }),
    rect({
      id: 'anchor-highlight',
      x: CODE.x + CODE.w / 2,
      y: (codeY(4) + codeY(5)) / 2,
      width: CODE.w - 28,
      height: CODE.pitch * 2,
      radius: 8,
      fill: `${L.color('accent')}2e`,
      opacity: keyframes([
        [0, 0],
        [tAnchors, 0],
        [tAnchors + 0.3, 1, enter],
        [tRender, 1],
        [tRender + 0.3, 0],
      ]),
    }),
    text({
      id: 'code',
      spans: highlight(EXCERPT),
      style: 'code',
      size: CODE.size,
      features: FEATURES,
      lineHeight: CODE.pitch / CODE.size,
      anchorX: 0,
      anchorY: 0,
      x: CODE.x + CODE.pad,
      y: codeY(0) - CODE.pitch / 2,
      kinetic: { by: 'grapheme', from: { opacity: 0 }, stagger: 1, easing: 'linear' },
      progress: tween(0, 1, { start: tCode, duration: 4.4, easing: 'linear' }),
    }),
    // The piece it draws, live.
    rect({
      id: 'piece-frame',
      x: PIECE.x + PIECE.w / 2,
      y: PIECE.y + PIECE.h / 2,
      width: PIECE.w,
      height: PIECE.h,
      fill: L.color('surface'),
      stroke: L.color('grid'),
      strokeWidth: 2,
      opacity: tween(0, 1, { start: 0.3, duration: 0.4, easing: enter }),
    }),
    text({
      id: 'piece-label',
      text: 'title.mp4',
      style: 'label',
      size: 26,
      fill: L.color('muted'),
      x: PIECE.x + PIECE.w / 2,
      y: PIECE.y + PIECE.h / 2,
      opacity: keyframes([
        [0, 0],
        [0.5, 0],
        [0.9, 1, enter],
        [tPlay, 1],
        [tPlay + 0.2, 0],
      ]),
    }),
    group({
      id: 'piece',
      x: PIECE.x,
      y: PIECE.y,
      scale: PIECE.w / 1920,
      children: [nest(kineticTitle, { id: 'title', start: tPlay, clip: true })],
    }),
    // The command, from the word that says "one command".
    rect({
      id: 'strip',
      x: STRIP.x + STRIP.w / 2,
      y: STRIP.y + STRIP.h / 2,
      width: STRIP.w,
      height: STRIP.h,
      radius: 20,
      fill: L.color('surface'),
      stroke: L.color('grid'),
      strokeWidth: 2,
      opacity: tween(0, 1, { start: tRender - 1.0, duration: 0.4, easing: enter }),
    }),
    text({
      id: 'strip-prompt',
      text: '$',
      style: 'code',
      size: 26,
      fill: L.color('accent'),
      features: FEATURES,
      anchorX: 0,
      x: STRIP.x + 36,
      y: stripY(0),
      window: [typeStart, u.duration + 1],
    }),
    text({
      id: 'strip-command',
      text: keyframes(
        COMMAND.map(
          (_, i) =>
            [typeStart + ((i + 1) / COMMAND.length) * (typeEnd - typeStart), COMMAND.slice(0, i + 1).join('')] as [
              number,
              string,
            ],
        ),
      ),
      style: 'code',
      size: 26,
      fill: L.color('ink'),
      features: FEATURES,
      anchorX: 0,
      x: STRIP.x + 36 + 2 * 15.6,
      y: stripY(0),
      window: [typeStart, u.duration + 1],
    }),
    ...outputs.map((o, i) =>
      text({
        id: `strip-out-${i}`,
        text: o.line.replace(/^\s+/, i === 0 ? '' : '  '),
        style: 'code',
        size: 24,
        fill: i === 0 ? L.color('positive') : L.color('muted'),
        features: FEATURES,
        anchorX: 0,
        x: STRIP.x + 36,
        y: stripY(i + 1),
        window: [o.at, u.duration + 1],
      }),
    ),
    captionBar(u),
    wipe(L.color('accent'), enter),
  ],
});
