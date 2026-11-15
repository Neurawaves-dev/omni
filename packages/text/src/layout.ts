/**
 * From a text node's resolved props to its op data: content and styles,
 * auto-fit, shaping through the cached engine, placement in the node's box,
 * and the frame's kinetic state (units, a cluster-safe mask, or glyphs on a
 * path). Shaping at evaluation time puts the text's real bounds and unit
 * geometry in the FrameState, where checks and layout can read them.
 * Browser-safe: no Node modules.
 */
import type { Mat2D, Paint, Rect } from '@omni/core';
import { type ContentSpan, paragraphSpec, resolveContent, type TextContent } from './content.ts';
import { currentEngine } from './engine.ts';
import { textError } from './errors.ts';
import { type FitMode, fitScale } from './fit.ts';
import { isRest, parseKinetic, poseMatrix, REST, unitPoses } from './kinetic.ts';
import type { TextMaskEntry, TextOpData, TextStroke, TextUnitDraw } from './op-data.ts';
import type { TextAlignName } from './paragraph.ts';
import { type PathAlign, placeOnPath } from './path-text.ts';
import { isBlank } from './segment.ts';
import { resolveStyle } from './style.ts';
import { type UnitGeometry, unitGeometry } from './units.ts';

const VALIGN = { top: 0, middle: 0.5, bottom: 1 } as const;
const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];

function bad(path: string, message: string): never {
  throw textError('OMNI_TEXT_BAD_STYLE', message, { path });
}

const offsetRect = (r: Rect, dx: number, dy: number): Rect => ({
  x: r.x + dx,
  y: r.y + dy,
  width: r.width,
  height: r.height,
});

const grow = (r: Rect, by: number): Rect => ({
  x: r.x - by,
  y: r.y - by,
  width: r.width + 2 * by,
  height: r.height + 2 * by,
});

function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (a === null) return b;
  if (b === null) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** The bounding box of a rect under a matrix. */
function transformRect(m: Readonly<Mat2D>, r: Rect): Rect {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x, r.y + r.height],
    [r.x + r.width, r.y + r.height],
  ] as const) {
    xs.push(m[0] * x + m[2] * y + m[4]);
    ys.push(m[1] * x + m[3] * y + m[5]);
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function strokeOf(p: Readonly<Record<string, unknown>>): TextStroke | null {
  const paint = p.stroke as Paint | null;
  const width = p.strokeWidth as number;
  if (paint === null || width <= 0) return null;
  return { paint, width, join: p.strokeJoin as TextStroke['join'] };
}

/** How far a stroke reaches past the glyph outlines (miters can spike). */
const strokeOutset = (s: TextStroke | null): number => (s === null ? 0 : (s.width / 2) * (s.join === 'miter' ? 4 : 1));

function ellipsisOf(value: unknown, path: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') bad(path, `Expected a string or null, got ${JSON.stringify(value)}.`);
  return value;
}

/** Content for text on a path: one line, so newlines become spaces. */
function oneLine(content: TextContent): TextContent {
  const spans: ContentSpan[] = content.spans.map((s) => ({
    ...s,
    text: s.text.replace(/\r\n|[\n\r\u2028\u2029]/g, ' '),
  }));
  return { text: spans.map((s) => s.text).join(''), spans };
}

function pivot(unit: UnitGeometry, origin: 'center' | 'baseline', ox: number, oy: number): [number, number] {
  const b = unit.box as Rect;
  const x = ox + b.x + b.width / 2;
  return [x, oy + (origin === 'baseline' ? unit.baseline : b.y + b.height / 2)];
}

/**
 * The resolved op data of a text node from its props (as emit receives
 * them): shaped, fitted, placed and posed. null when nothing would draw.
 */
export function textData(p: Readonly<Record<string, unknown>>, id: string): TextOpData | null {
  const at = `nodes.${id}.props`;
  const pathData = (p.path as string).trim();
  const onPath = pathData !== '';
  let content = resolveContent(p, id);
  if (onPath) content = oneLine(content);
  if (isBlank(content.text)) return null;
  const engine = currentEngine(`nodes.${id}`);
  const maxLines = p.maxLines === null ? null : Math.max(1, Math.floor(p.maxLines as number));
  const params = {
    align: p.align as TextAlignName,
    direction: p.direction as 'auto' | 'ltr' | 'rtl',
    width: onPath ? null : (p.width as number | null),
    maxLines: onPath ? null : maxLines,
    ellipsis: ellipsisOf(p.ellipsis, `${at}.ellipsis`),
  };

  let scale = 1;
  let overflow = false;
  const fit = p.fit as FitMode;
  if (fit !== 'none' && !onPath) {
    const width = p.width as number | null;
    const height = p.height as number | null;
    if (width === null || height === null) bad(`${at}.fit`, `fit "${fit}" needs both width and height.`);
    const first = content.spans[0] as ContentSpan;
    const result = fitScale(engine, (s) => paragraphSpec(content, params, s, at), {
      mode: fit,
      width,
      height,
      baseSize: resolveStyle(first.layers, at).size,
      minSize: Math.max(1, p.minSize as number),
      maxSize: (p.maxSize as number | null) ?? height,
    });
    scale = result.scale;
    overflow = result.overflow;
  }
  const spec = paragraphSpec(content, params, scale, at);
  const sp = engine.layout(spec);
  overflow ||= sp.exceeded;
  const stroke = strokeOf(p);
  const pad = strokeOutset(stroke) + 1;
  const fills = content.spans.map((s) => s.fill);
  const kinetic = parseKinetic(p.kinetic, `${at}.kinetic`);
  const progress = p.progress as number;
  const base = {
    v: 1 as const,
    spec,
    size: spec.spans[0]?.style.size ?? 0,
    fills,
    stroke,
    lines: sp.lines.length,
    overflow,
  };

  if (onPath) {
    const measure = engine.path(pathData);
    if (measure === null) {
      throw textError(
        'OMNI_TEXT_BAD_PATH',
        `Path ${JSON.stringify(pathData.slice(0, 60))} does not parse or has no length.`,
        { path: `${at}.path` },
      );
    }
    let poseOf: (run: number, glyph: number) => typeof REST | null = () => null;
    if (kinetic !== null) {
      // Glyphs on a path move one by one, so joined scripts move by whole words.
      const by = kinetic.by === 'grapheme' && sp.joined ? 'word' : kinetic.by;
      const units = unitGeometry(sp, by, engine.ck);
      const poses = unitPoses(kinetic, units.length, progress);
      const owner = sp.runs.map((run) => new Int32Array(run.glyphs.length).fill(-1));
      for (const unit of units)
        for (const part of unit.parts) for (const g of part.indices) (owner[part.run] as Int32Array)[g] = unit.index;
      const opacityOnly = kinetic.mode === 'mask';
      poseOf = (run, glyph) => {
        const u = (owner[run] as Int32Array)[glyph] as number;
        const pose = u < 0 ? null : (poses[u]?.pose ?? null);
        if (pose === null || isRest(pose)) return null;
        return opacityOnly ? { ...REST, opacity: pose.opacity } : pose;
      };
    }
    const placed = placeOnPath(sp, measure, p.pathOffset as number, p.pathAlign as PathAlign, poseOf);
    if (placed.ink === null || placed.alpha.every((a) => a <= 0)) return null;
    return {
      ...base,
      origin: [0, 0],
      box: placed.ink,
      ink: grow(placed.ink, pad),
      mode: 'path',
      path: { xf: placed.xf, a: placed.alpha },
    };
  }

  const boxW = (p.width as number | null) ?? sp.width;
  const boxH = (p.height as number | null) ?? sp.height;
  const bx = 0 - (p.anchorX as number) * boxW;
  const by = 0 - (p.anchorY as number) * boxH;
  const vy = p.height === null ? 0 : (boxH - sp.height) * VALIGN[p.valign as keyof typeof VALIGN];
  const [ox, oy] = [bx, by + vy];
  const box: Rect = { x: bx, y: by, width: boxW, height: boxH };
  const staticInk = sp.ink === null ? null : grow(offsetRect(sp.ink, ox, oy), pad);
  const staticData = (): TextOpData => ({ ...base, origin: [ox, oy], box, ink: staticInk, mode: 'static' });
  if (kinetic === null) return staticData();

  const units = unitGeometry(sp, kinetic.by, engine.ck);
  const poses = unitPoses(kinetic, units.length, progress);
  // Per-letter effects on joined scripts reveal through a mask over the one shaped run (P12).
  const masked = kinetic.mode === 'mask' || (kinetic.by === 'grapheme' && sp.joined);
  if (masked) {
    const alphas = poses.map((u) => u.pose.opacity);
    if (alphas.every((a) => a >= 1)) return staticData();
    const mask: TextMaskEntry[] = [];
    for (const [i, unit] of units.entries()) {
      const a = alphas[i] as number;
      if (a <= 0 || unit.maskRects.length === 0) continue;
      mask.push({ s: unit.start, e: unit.end, a, rects: unit.maskRects.map((r) => offsetRect(r, ox, oy)) });
    }
    if (mask.length === 0) return null;
    const clip = mask.every((m) => m.a >= 1);
    return { ...base, origin: [ox, oy], box, ink: staticInk, mode: clip ? 'clip' : 'mask', by: kinetic.by, mask };
  }

  if (poses.every((u) => isRest(u.pose))) return staticData();
  const draws: TextUnitDraw[] = [];
  let ink: Rect | null = null;
  for (const [i, unit] of units.entries()) {
    const pose = (poses[i] as { pose: typeof REST }).pose;
    if (pose.opacity <= 0 || unit.parts.length === 0 || unit.box === null) continue;
    const m = isRest(pose) ? IDENTITY : poseMatrix(pose, ...pivot(unit, kinetic.origin, ox, oy));
    draws.push({ i, m, o: pose.opacity });
    if (unit.ink !== null) ink = unionRect(ink, transformRect(m, offsetRect(unit.ink, ox, oy)));
  }
  if (draws.length === 0) return null;
  return {
    ...base,
    origin: [ox, oy],
    box,
    ink: ink === null ? null : grow(ink, pad),
    mode: 'units',
    by: kinetic.by,
    units: draws,
  };
}
