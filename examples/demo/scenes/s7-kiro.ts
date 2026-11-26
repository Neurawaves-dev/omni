/**
 * s7-kiro: how Omni was built with Kiro, drawn as a blueprint. The four boxes list what is really in the repository:
 * the spec files, the steering files, the hook files and the power's skills, read from `.kiro/` and `kiro/power-omni/`
 * when this scene loads. The hook strip shows the real output of `omni check` on the card the loop scene fixed.
 * `kiroScene(unit)` draws it for any narration with the cues `{show spec}`, `{show steering}`, `{show hooks}` and
 * `{show power}`; the demo uses its own line, the demo film a shorter one.
 */
import { type Composition, composition, group, keyframes, type NodeSpec, path, rect, tween } from '@omni/core';
import '@omni/themes';
import { readdirSync } from 'node:fs';
import { text } from '@omni/text';
import terminalData from '../data/terminal.json' with { type: 'json' };
import { captionBar, FPS, H, look, type Unit, unit, W, wipe } from '../kit.ts';

const L = look('blueprint');
const enter = L.easing('enter');
const FEATURES = { liga: 0, calt: 0 } as const;

const root = new URL('../../../', import.meta.url);
const names = (dir: string, keep: (f: string) => boolean): string[] =>
  readdirSync(new URL(dir, root)).filter(keep).sort();
const md = (f: string) => f.endsWith('.md');

type Box = { title: string; where: string; items: string[]; cue: string };
const BOXES: Box[] = [
  { title: 'Spec', where: '.kiro/specs/omni/', items: names('.kiro/specs/omni/', md), cue: 'spec' },
  { title: 'Steering', where: '.kiro/steering/', items: names('.kiro/steering/', md), cue: 'steering' },
  {
    title: 'Hooks',
    where: '.kiro/hooks/',
    items: names('.kiro/hooks/', (f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')),
    cue: 'hooks',
  },
  {
    title: 'Power',
    where: 'kiro/power-omni/skills/',
    items: names('kiro/power-omni/skills/', () => true),
    cue: 'power',
  },
];

const BOX = { w: 360, h: 470 };
const PITCH = 440;
const CX0 = 96 + BOX.w / 2;
const CY = 520;
const boxCx = (k: number): number => CX0 + k * PITCH;

function boxNode(u: Unit, box: Box, k: number): NodeSpec {
  const start = u.cueSeconds(box.cue) - 0.25;
  const hw = BOX.w / 2;
  const hh = BOX.h / 2;
  const left = -hw + 28;
  return group({
    id: `box-${k}`,
    x: boxCx(k),
    y: CY,
    children: [
      rect({
        id: `box-${k}-fill`,
        width: BOX.w,
        height: BOX.h,
        fill: `${L.color('surface')}cc`,
        opacity: tween(0, 1, { start: start + 0.3, duration: 0.4, easing: enter }),
      }),
      path({
        id: `box-${k}-line`,
        d: `M ${-hw} ${-hh} H ${hw} V ${hh} H ${-hw} Z`,
        stroke: L.color('ink'),
        strokeWidth: 3,
        strokeJoin: 'miter',
        fill: null,
        trimEnd: tween(0, 1, { start, duration: 0.7, easing: enter }),
      }),
      text({
        id: `box-${k}-number`,
        text: `0${k + 1}`,
        style: 'label',
        size: 22,
        fill: L.color('accent'),
        anchorX: 0,
        x: left,
        y: -hh + 40,
        opacity: tween(0, 1, { start: start + 0.4, duration: 0.3, easing: enter }),
      }),
      text({
        id: `box-${k}-title`,
        text: box.title,
        style: 'title',
        size: 52,
        fill: L.color('ink'),
        anchorX: 0,
        x: left,
        y: -hh + 98,
        opacity: tween(0, 1, { start: start + 0.45, duration: 0.3, easing: enter }),
      }),
      text({
        id: `box-${k}-where`,
        text: box.where,
        style: 'code',
        size: 19,
        fill: L.color('muted'),
        features: FEATURES,
        anchorX: 0,
        x: left,
        y: -hh + 148,
        opacity: tween(0, 1, { start: start + 0.55, duration: 0.3, easing: enter }),
      }),
      ...box.items.map((item, i) =>
        text({
          id: `box-${k}-item-${i}`,
          text: item,
          style: 'code',
          size: 22,
          fill: L.color('ink'),
          features: FEATURES,
          anchorX: 0,
          x: left,
          y: -hh + 210 + i * 44,
          opacity: tween(0, 1, { start: start + 0.8 + i * 0.22, duration: 0.3, easing: enter }),
        }),
      ),
    ],
  });
}

/** An arrow from one box to the next, drawn as the next box starts. */
function arrow(u: Unit, k: number): NodeSpec {
  const x1 = boxCx(k) + BOX.w / 2 + 12;
  const x2 = boxCx(k + 1) - BOX.w / 2 - 12;
  const start = u.cueSeconds((BOXES[k + 1] as Box).cue) - 0.5;
  return path({
    id: `arrow-${k}`,
    d: `M ${x1} ${CY} L ${x2} ${CY} M ${x2 - 14} ${CY - 9} L ${x2} ${CY} L ${x2 - 14} ${CY + 9}`,
    stroke: L.color('accent'),
    strokeWidth: 3,
    strokeCap: 'round',
    strokeJoin: 'round',
    fill: null,
    trimEnd: tween(0, 1, { start, duration: 0.5, easing: enter }),
  });
}

// The hook strip: the file is saved, the hook runs omni check, this is what it printed.
const checked = (terminalData as { commands: { shown: string; lines: string[] }[] }).commands.find(
  (c) => c.shown === 'omni check loop/fixed.ts',
);
if (checked === undefined) throw new Error('No captured omni check of loop/fixed.ts in data/terminal.json.');
const RESULT = ((checked.lines[0] as string).split(';')[0] as string).split(', ').slice(0, 4).join(', ');
const STRIP = { x: 96, y: 790, w: 1728, h: 70 };

function hookStrip(u: Unit): NodeSpec[] {
  const tHooks = u.cueSeconds('hooks');
  return [
    rect({
      id: 'hook-strip',
      x: STRIP.x + STRIP.w / 2,
      y: STRIP.y + STRIP.h / 2,
      width: STRIP.w,
      height: STRIP.h,
      stroke: L.color('ink'),
      strokeWidth: 2,
      fill: `${L.color('surface')}cc`,
      opacity: tween(0, 1, { start: tHooks + 0.6, duration: 0.4, easing: enter }),
    }),
    text({
      id: 'hook-save',
      text: 'save loop/fixed.ts',
      style: 'code',
      size: 24,
      fill: L.color('muted'),
      features: FEATURES,
      anchorX: 0,
      x: STRIP.x + 32,
      y: STRIP.y + STRIP.h / 2,
      opacity: tween(0, 1, { start: tHooks + 0.9, duration: 0.3, easing: enter }),
    }),
    text({
      id: 'hook-arrow',
      text: '→  check-scene-on-save  →',
      style: 'code',
      size: 24,
      fill: L.color('accent'),
      features: FEATURES,
      anchorX: 0,
      x: STRIP.x + 32 + 19 * 14.4,
      y: STRIP.y + STRIP.h / 2,
      opacity: tween(0, 1, { start: tHooks + 1.5, duration: 0.3, easing: enter }),
    }),
    text({
      id: 'hook-result',
      text: RESULT,
      style: 'code',
      size: 24,
      fill: L.color('positive'),
      features: FEATURES,
      anchorX: 0,
      x: STRIP.x + 32 + 19 * 14.4 + 26 * 14.4,
      y: STRIP.y + STRIP.h / 2,
      opacity: tween(0, 1, { start: tHooks + 2.3, duration: 0.3, easing: enter }),
    }),
  ];
}

export function kiroScene(u: Unit): Composition {
  const tHooks = u.cueSeconds('hooks');
  return composition({
    id: 'demo-s7-kiro',
    width: W,
    height: H,
    fps: FPS,
    duration: u.duration,
    seed: 35,
    theme: { id: 'blueprint' },
    anchors: u.anchors,
    children: [
      rect({ id: 'ground', x: W / 2, y: H / 2, width: W, height: H, fill: L.color('bg') }),
      rect({ id: 'kicker-mark', x: 103, y: 104, width: 14, height: 14, fill: L.color('accent') }),
      text({
        id: 'kicker-label',
        text: 'HOW IT WAS BUILT',
        style: 'label',
        size: 24,
        fill: L.color('accent'),
        anchorX: 0,
        x: 126,
        y: 104,
        opacity: tween(0, 1, { start: 0.2, duration: 0.3, easing: enter }),
      }),
      text({
        id: 'headline',
        text: 'Built with Kiro',
        style: 'headline',
        size: 72,
        fill: L.color('ink'),
        anchorX: 0,
        x: 96,
        y: 190,
        kinetic: { by: 'grapheme', from: { opacity: 0 }, stagger: 1, easing: 'linear' },
        progress: tween(0, 1, { start: 0.3, duration: 1.0, easing: 'linear' }),
      }),
      ...BOXES.map((box, k) => boxNode(u, box, k)),
      ...[0, 1, 2].map((k) => arrow(u, k)),
      ...hookStrip(u),
      rect({
        id: 'rule',
        x: W / 2,
        y: 772,
        width: 1728,
        height: 2,
        fill: L.color('grid'),
        opacity: keyframes([
          [0, 0],
          [tHooks, 0],
          [tHooks + 0.6, 1],
        ]),
      }),
      captionBar(u, { y: 985 }),
      wipe(L.color('accent'), enter),
    ],
  });
}

export default kiroScene(await unit('s7-kiro'));
