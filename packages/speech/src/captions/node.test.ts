import { composition, evaluate, type FrameState, type Paint } from '@omni/core';
import { withPurityGuard } from '@omni/core/test-utils';
import { createFrameRenderer, frameHash } from '@omni/render';
import { type TextOpData, textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import { fakeProvider } from '../fake/fake-provider.ts';
import { captions, narrate, narrationAnchors } from '../index.ts';

beforeAll(async () => {
  await textReady();
});

const solid = (p: Paint | null) => (p?.type === 'solid' ? p.color.map((c) => Math.round(c * 255)) : null);
const YELLOW = [250, 204, 21, 255];
const WHITE = [255, 255, 255, 255];

function textOp(frame: FrameState) {
  const op = frame.ops.find((o) => o.op === 'custom' && o.kind === 'text');
  return op?.op === 'custom' ? (op.data as unknown as TextOpData) : undefined;
}

async function scene(script: string, lang: string, mode: 'plain' | 'highlight' | 'karaoke' = 'highlight') {
  const n = await narrate(script, { provider: fakeProvider({ audio: 'silent' }), lang });
  const ir = composition({
    id: 'captions-test',
    width: 640,
    height: 360,
    fps: 30,
    duration: Math.ceil(n.duration + 1.5),
    anchors: narrationAnchors(n, { start: 0.5 }),
    children: [
      captions({
        id: 'cc',
        narration: n,
        x: 320,
        y: 330,
        size: 28,
        mode,
        ...(lang === 'ar' ? { font: 'Noto Naskh Arabic' } : {}),
      }),
    ],
  });
  return { n, ir };
}

describe('the captions node', () => {
  it('shows the caption being spoken, with the current word highlighted', async () => {
    const { n, ir } = await scene('Every shape starts from a point. Two dots draw a line.', 'en');
    expect(textOp(evaluate(ir, 0.1))).toBeUndefined();
    const w3 = n.words[3] as { start: number; end: number };
    const frame = withPurityGuard(() => evaluate(ir, 0.5 + (w3.start + w3.end) / 2));
    const data = textOp(frame) as TextOpData;
    expect(data.spec.spans.map((s) => s.text).join('')).toBe('Every shape starts from a point.');
    expect(data.fills.map(solid)).toEqual([WHITE, WHITE, WHITE, YELLOW, WHITE, WHITE]);
    expect(data.spec.direction).toBe('ltr');
    // A rounded box behind the text.
    const box = frame.ops.find((o) => o.op === 'rect');
    expect(box?.op === 'rect' && box.rect.width > (data.box.width as number)).toBe(true);
    const later = textOp(evaluate(ir, 0.5 + (n.words[7]?.start as number) + 0.01)) as TextOpData;
    expect(later.spec.spans.map((s) => s.text).join('')).toBe('Two dots draw a line.');
  });

  it('karaoke lights every spoken word; plain lights none', async () => {
    const karaoke = await scene('One two three four.', 'en', 'karaoke');
    const t = 0.5 + (karaoke.n.words[2]?.start as number) + 0.01;
    expect((textOp(evaluate(karaoke.ir, t)) as TextOpData).fills.map(solid)).toEqual([YELLOW, YELLOW, YELLOW, WHITE]);
    const plain = await scene('One two three four.', 'en', 'plain');
    expect((textOp(evaluate(plain.ir, t)) as TextOpData).fills.map(solid)).toEqual([WHITE, WHITE, WHITE, WHITE]);
  });

  it('lays Arabic captions out right to left, and draws the same pixels twice', async () => {
    const { n, ir } = await scene('كل شكل يبدأ من نقطة.', 'ar');
    const t = 0.5 + (n.words[1]?.start as number) + 0.01;
    const data = textOp(evaluate(ir, t)) as TextOpData;
    expect(data.spec.direction).toBe('rtl');
    expect(data.fills.map(solid)[1]).toEqual(YELLOW);
    const frame = Math.round(t * 30);
    const a = await createFrameRenderer(ir);
    const b = await createFrameRenderer(ir);
    try {
      expect(frameHash(a.render(frame))).toBe(frameHash(b.render(frame)));
    } finally {
      a.dispose();
      b.dispose();
    }
  });

  it('reports malformed caption data with its path', () => {
    const ir = composition({
      id: 'bad',
      width: 64,
      height: 64,
      fps: 30,
      duration: 1,
      children: [
        {
          type: 'captions',
          id: 'cc',
          props: { captions: [{ dir: 'ltr', lines: 'nope' }], caption: 0 },
          children: [],
        },
      ],
    });
    expect(() => evaluate(ir, 0)).toThrow(/Caption 0 is not/);
  });
});
