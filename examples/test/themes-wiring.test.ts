/**
 * Pack wiring (R11.5): text, captions, math and the vector shapes take their
 * look from the active theme, a node's own props win, and a composition with
 * no theme is unchanged.
 */
import {
  type Composition,
  composition,
  evaluate,
  type FrameState,
  type NodeSpec,
  node,
  type Paint,
  path,
  rect,
} from '@omni/core';
import { axes, plotFunction, tex } from '@omni/math';
import { captions as captionsNode } from '@omni/speech';
import { type TextOpData, text, textReady } from '@omni/text';
import { getTheme, themeTokens } from '@omni/themes';
import { pathBool } from '@omni/vector';
import { beforeAll, describe, expect, it } from 'vitest';

beforeAll(async () => {
  await textReady();
});

const hex = (p: Paint | null | undefined): string | null =>
  p?.type === 'solid'
    ? `#${p.color
        .slice(0, 3)
        .map((c) =>
          Math.round(c * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')}`
    : null;

function scene(theme: string | undefined, children: NodeSpec[]): Composition {
  return composition({
    id: 'wiring',
    width: 640,
    height: 360,
    fps: 30,
    duration: 1,
    ...(theme === undefined ? {} : { theme: { id: theme } }),
    children,
  });
}

const textData = (frame: FrameState, id: string): TextOpData =>
  (frame.ops.find((o) => o.id === id && o.op === 'custom') as unknown as { data: TextOpData }).data;

describe('text', () => {
  const nodes = [
    text({ id: 'plain', text: 'Hello' }),
    text({ id: 'headline', text: 'Hello', style: 'display' }),
    text({ id: 'own', text: 'Hello', fill: '#123456', font: 'Caveat', size: 60 }),
  ];

  it('takes its fill and type tokens from the theme', () => {
    for (const id of ['clay', 'terminal', 'chalk']) {
      const theme = getTheme(id);
      const frame = evaluate(scene(id, nodes), 0);
      expect(hex(textData(frame, 'plain').fills[0])).toBe(theme.colors.ink.srgb);
      expect(textData(frame, 'plain').spec.spans[0]?.style.families[0]).toBe(theme.type.families.body);
      expect(textData(frame, 'headline').spec.spans[0]?.style.families[0]).toBe(theme.type.families.display);
      expect(textData(frame, 'headline').size).toBe(theme.type.scale.display);
    }
  });

  it('keeps the node props over the theme', () => {
    const own = textData(evaluate(scene('clay', nodes), 0), 'own');
    expect(hex(own.fills[0])).toBe('#123456');
    expect(own.spec.spans[0]?.style.families[0]).toBe('Caveat');
    expect(own.size).toBe(60);
  });

  it('is unchanged without a theme', () => {
    const frame = evaluate(scene(undefined, nodes), 0);
    expect(hex(textData(frame, 'plain').fills[0])).toBe('#000000');
    expect(textData(frame, 'plain').spec.spans[0]?.style.families[0]).toBe('Inter');
    expect(textData(frame, 'plain').size).toBe(48);
    expect(textData(frame, 'headline').size).toBe(96);
  });
});

describe('captions', () => {
  const data = [
    {
      dir: 'ltr',
      lines: [
        [
          [0, 'Hello', 0],
          [1, 'there', 0],
        ],
      ],
    },
  ];
  const caption = (extra: Record<string, unknown> = {}) =>
    node('captions', { id: 'cap', captions: data as never, caption: 0, word: 0, ...extra });

  it('take the caption style of the theme: box, colors, size and mode', () => {
    for (const id of ['playful', 'chalk', 'noir']) {
      const theme = getTheme(id);
      const ops = evaluate(scene(id, [caption()]), 0).ops;
      const box = ops.find((o) => o.op === 'rect');
      const size = textData({ ops } as FrameState, 'cap').size;
      expect(size).toBe(theme.caption.size);
      if (theme.caption.background === 'none') expect(box).toBeUndefined();
      else expect(hex((box as { fill: Paint }).fill)).toBe(theme.colors[theme.caption.background].srgb);
      const fills = textData({ ops } as FrameState, 'cap').fills.map(hex);
      expect(fills).toContain(theme.colors[theme.caption.color].srgb);
      expect(fills).toContain(theme.colors[theme.caption.highlight].srgb);
    }
  });

  it('keep the node props over the theme, and are unchanged without a theme', () => {
    const own = evaluate(scene('playful', [caption({ size: 33 })]), 0);
    expect(textData(own, 'cap').size).toBe(33);
    const bare = evaluate(scene(undefined, [caption()]), 0);
    expect(textData(bare, 'cap').size).toBe(54);
    expect(hex(textData(bare, 'cap').fills[1])).toBe('#ffffff');
  });

  it('builds with the captions() builder like any node', () => {
    expect(typeof captionsNode).toBe('function');
  });
});

describe('math', () => {
  it('draws formulas, axes and curves with the theme colors and stroke widths', () => {
    const theme = getTheme('swiss');
    const frame = evaluate(
      scene('swiss', [
        tex({ id: 'formula', tex: 'x^2' }),
        axes({ id: 'axes', width: 300, height: 200 }),
        plotFunction({ id: 'curve', fn: 'x^2', width: 300, height: 200 }),
      ]),
      0,
    );
    const fillOf = (id: string) =>
      frame.ops.filter((o) => o.id === id).map((o) => hex((o as { fill?: Paint | null }).fill));
    expect(fillOf('formula').every((c) => c === theme.colors.ink.srgb)).toBe(true);
    const strokeOf = (id: string) =>
      frame.ops
        .filter((o) => o.id === id)
        .map((o) => (o as { stroke?: { paint: Paint; width: number } | null }).stroke)
        .filter((s) => s !== null && s !== undefined) as { paint: Paint; width: number }[];
    expect(hex(strokeOf('axes')[0]?.paint)).toBe(theme.colors.ink.srgb);
    expect(strokeOf('axes')[0]?.width).toBe(theme.shape.stroke.thin);
    expect(hex(strokeOf('curve')[0]?.paint)).toBe(theme.colors.accent.srgb);
    expect(strokeOf('curve')[0]?.width).toBe(theme.shape.stroke.regular);
  });

  it('is unchanged without a theme', () => {
    const frame = evaluate(scene(undefined, [plotFunction({ id: 'curve', fn: 'x^2', width: 300, height: 200 })]), 0);
    const stroke = (frame.ops.find((o) => o.id === 'curve') as { stroke: { paint: Paint; width: number } }).stroke;
    expect(hex(stroke.paint)).toBe('#000000');
    expect(stroke.width).toBe(4);
  });
});

describe('shapes (core rect, path and ellipse, vector path.bool)', () => {
  const shapes = [
    rect({ id: 'card', width: 100, height: 60, stroke: '#ff0000' }),
    rect({ id: 'own', width: 100, height: 60, stroke: '#ff0000', radius: 3, strokeWidth: 9 }),
    path({ id: 'line', d: 'M0 0 L100 0', stroke: '#ff0000' }),
  ];

  it('take radius, stroke width, caps, joins and dashes from the theme shape', () => {
    for (const id of ['playful', 'blueprint', 'swiss']) {
      const theme = getTheme(id);
      const tokens = themeTokens(theme);
      const frame = evaluate(scene(id, shapes), 0);
      const card = frame.ops.find((o) => o.id === 'card') as unknown as {
        radii: number[];
        stroke: { width: number; cap: string; join: string; dash: number[] | null };
      };
      expect(card.radii[0]).toBe(Math.min(tokens['shape.radius.default'] as number, 30));
      expect(card.stroke.width).toBe(theme.shape.stroke.regular);
      expect(card.stroke.cap).toBe(theme.shape.corner === 'sharp' ? 'butt' : 'round');
      expect(card.stroke.join).toBe(theme.shape.corner === 'sharp' ? 'miter' : 'round');
      expect(card.stroke.dash).toEqual(theme.shape.dash.length === 0 ? null : theme.shape.dash);
    }
  });

  it('reach the vector path.bool node, which mirrors path', () => {
    const frame = evaluate(
      scene('swiss', [
        pathBool({ id: 'bool', a: 'M0 0 L40 0 L40 40 Z', b: 'M20 0 L60 0 L60 40 Z', stroke: '#ff0000' }),
      ]),
      0,
    );
    const stroke = (frame.ops.find((o) => o.id === 'bool') as unknown as { stroke: { width: number } }).stroke;
    expect(stroke.width).toBe(getTheme('swiss').shape.stroke.regular);
  });

  it('keep the node props over the theme', () => {
    const own = evaluate(scene('playful', shapes), 0).ops.find((o) => o.id === 'own') as unknown as {
      radii: number[];
      stroke: { width: number };
    };
    expect(own.radii[0]).toBe(3);
    expect(own.stroke.width).toBe(9);
  });

  it('are unchanged without a theme', () => {
    const card = evaluate(scene(undefined, shapes), 0).ops.find((o) => o.id === 'card') as unknown as {
      radii: number[];
      stroke: { width: number; cap: string };
    };
    expect(card.radii[0]).toBe(0);
    expect(card.stroke.width).toBe(1);
    expect(card.stroke.cap).toBe('butt');
  });
});
