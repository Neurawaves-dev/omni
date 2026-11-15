/**
 * WASM memory: every CanvasKit object the text package makes is deleted.
 * Long-lived objects (paragraphs, fonts, typefaces, path measures) go when
 * the cache evicts them or the engine is disposed; per-draw objects (text
 * blobs, clip paths, the typefaces getShapedLines hands out) go right away.
 * Thousands of distinct paragraphs leave the WASM heap where it was.
 */
import { type CustomOp, composition, type ExprContext, IDENTITY, normalizeValue } from '@omni/core';
import { createFrameRenderer, createNodeBackend } from '@omni/render';
import type { CanvasKit } from 'canvaskit-wasm';
import { describe, expect, it } from 'vitest';
import { TEXT_DRAWER, TEXT_PROPS, type TextInput, text, textData, textReady } from './index.ts';

type Deletable = { delete(): void; isDeleted(): boolean };

/** Record the objects some CanvasKit factories return while `fn` runs. */
function tracking(ck: CanvasKit, fn: () => void): Deletable[] {
  const made: Deletable[] = [];
  const restore: (() => void)[] = [];
  const wrap = <T extends object>(target: T, key: keyof T, pick: (result: unknown) => unknown[]) => {
    const original = target[key] as unknown as (...args: unknown[]) => unknown;
    (target as Record<keyof T, unknown>)[key] = function (this: unknown, ...args: unknown[]) {
      const result = original.apply(this, args);
      for (const o of pick(result)) if (o !== null && typeof o === 'object') made.push(o as Deletable);
      return result;
    };
    restore.push(() => {
      (target as Record<keyof T, unknown>)[key] = original;
    });
  };
  wrap(ck.TextBlob, 'MakeFromRSXformGlyphs', (r) => [r]);
  wrap(ck.PathBuilder.prototype, 'detachAndDelete', (r) => [r]);
  // Paragraph is bound by embind but missing from the CanvasKit typings.
  const paragraph = (ck as unknown as { Paragraph: { prototype: { getShapedLines: unknown } } }).Paragraph.prototype;
  wrap(paragraph, 'getShapedLines', (r) =>
    (r as { runs: { typeface: unknown }[] }[]).flatMap((line) => line.runs.map((run) => run.typeface)),
  );
  try {
    fn();
  } finally {
    for (const undo of restore) undo();
  }
  return made;
}

/** A text node's props with defaults, normalized the way core hands them to emit. */
function props(input: TextInput): Record<string, unknown> {
  const raw = text(input).props as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(TEXT_PROPS)) out[name] = normalizeValue(def, raw[name] ?? def.default, name);
  return out;
}

describe('WASM memory', () => {
  it('deletes the objects of every draw mode, and the cache objects on dispose', async () => {
    const engine = await textReady({ cacheSize: 8 });
    const backend = await createNodeBackend();
    const surface = backend.createSurface(320, 120);
    const env = backend.env(surface, IDENTITY);
    const inputs: TextInput[] = [
      { text: 'static text' },
      { text: 'kinetic words here', kinetic: { by: 'word' }, progress: 0.5 },
      { text: 'حركة تنطق مع كل كلمة', font: 'Noto Naskh Arabic', kinetic: { by: 'grapheme' }, progress: 0.5 },
      {
        text: 'stepped reveal',
        kinetic: { by: 'grapheme', mode: 'mask', easing: { name: 'steps', count: 1 } },
        progress: 0.5,
      },
      { text: 'on a path', path: 'M 10 100 C 100 0, 200 0, 300 100' },
    ];
    const modes: string[] = [];
    const made = tracking(engine.ck, () => {
      for (const [k, input] of inputs.entries()) {
        const data = textData(props(input), `n${k}`);
        if (data === null) throw new Error('nothing to draw');
        modes.push(data.mode);
        const op = {
          op: 'custom',
          kind: 'text',
          id: `n${k}`,
          matrix: [...IDENTITY],
          opacity: 1,
          blend: 'normal',
          data,
        };
        env.canvas.save();
        TEXT_DRAWER.draw(env, op as unknown as CustomOp, { alpha: 1, blend: 'normal' });
        env.canvas.restore();
      }
    });
    expect(modes).toEqual(['static', 'units', 'mask', 'clip', 'path']);
    expect(made.length).toBeGreaterThan(5);
    expect(made.filter((o) => !o.isDeleted())).toEqual([]);
    const data = textData(props({ text: 'kept' }), 'k');
    if (data === null) throw new Error('nothing laid out');
    const cached = engine.layout(data.spec);
    const fonts = cached.runs.map((r) => r.font as unknown as Deletable);
    engine.dispose();
    expect((cached.paragraph as unknown as Deletable).isDeleted()).toBe(true);
    expect(fonts.every((f) => f.isDeleted())).toBe(true);
    backend.disposeSurface(surface);
    backend.dispose();
  });

  it('keeps the WASM heap flat across thousands of distinct paragraphs and frames', async () => {
    const engine = await textReady({ cacheSize: 16 });
    const ir = composition({
      id: 'leak',
      width: 320,
      height: 180,
      fps: 30,
      durationFrames: 4000,
      children: [
        text({
          id: 'count',
          text: (ctx: ExprContext) => `Frame ${ctx.frame} of a long render, حركة ${ctx.frame % 97}`,
          font: ['Inter', 'Noto Naskh Arabic'],
          size: 22,
          width: 300,
          x: 160,
          y: 60,
          kinetic: { by: 'grapheme' },
          progress: (ctx: ExprContext) => (ctx.frame % 30) / 30,
        }),
        text({
          id: 'path',
          text: (ctx: ExprContext) => `curve ${ctx.frame}`,
          size: 20,
          path: 'M 20 160 C 100 100, 220 100, 300 160',
        }),
      ],
    });
    const renderer = await createFrameRenderer(ir, { background: '#000' });
    const heap = () => (engine.ck as unknown as { HEAPU8: Uint8Array }).HEAPU8.length;
    for (let f = 0; f < 400; f++) renderer.render(f);
    const warm = heap();
    for (let f = 400; f < 4000; f++) renderer.render(f);
    expect(heap()).toBe(warm);
    expect(engine.stats.evicted).toBeGreaterThan(3000);
    renderer.dispose();
  });
});
