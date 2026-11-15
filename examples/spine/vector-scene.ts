/**
 * The vector reference scene (T9), built from its three generated assets
 * (spine/make-vector.ts) so that Node (spine/vector.ts) and the browser
 * parity page can both build it: the draw node's paint function cannot
 * travel in the IR. Browser-safe.
 *
 * 10 s at 720p30:
 * - 0 to 4.2 s: a logo morphs from a hexagon with a hole to a star with a
 *   hole and back (even-odd fill), under a glow.
 * - 3.4 to 4.2 s: a wipe to the next scene.
 * - 3.4 to 7.5 s: the imported SVG logo rises into view through a feathered
 *   mask, next to the Lottie clip.
 * - 6.6 to 7.5 s: a star shape reveal to the last scene.
 * - 6.6 to 10 s: an inline draw node paints a runtime shader (plasma); a LUT
 *   grade sweeps over it as a regional adjustment layer.
 * - Throughout: vignette and moving grain as the last adjustment layers.
 */
import {
  type Composition,
  composition,
  type ExprContext,
  ellipse,
  group,
  keyframes,
  type NodeSpec,
  path,
  rect,
  tween,
} from '@omni/core';
import {
  adjust,
  draw,
  glow,
  importSvg,
  lottie,
  lottieAsset,
  lottieInfo,
  lottiePlayback,
  lutAsset,
  mask,
  transition,
} from '@omni/vector';

export const W = 1280;
export const H = 720;

export type VectorAssets = { svg: string; lottie: string; cube: string };

/** A regular polygon (or star when `inner` is given) as path data, `turn` = 1 for clockwise. */
function ring(points: number, outer: number, inner: number | null, turn: 1 | -1, phase = -Math.PI / 2): string {
  const count = inner === null ? points : points * 2;
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const r = inner === null || i % 2 === 0 ? outer : inner;
    const a = phase + (turn * i * 2 * Math.PI) / count;
    parts.push(`${(Math.cos(a) * r).toFixed(3)} ${(Math.sin(a) * r).toFixed(3)}`);
  }
  return `M${parts.join(' L')} Z`;
}

/** The two logo shapes: each an outline with a hole, drawn with the even-odd rule. */
export const HEX_LOGO = `${ring(6, 150, null, 1)} ${ring(6, 62, null, -1, -Math.PI / 2 + Math.PI / 6)}`;
export const STAR_LOGO = `${ring(5, 165, 72, 1)} ${ring(5, 42, null, -1, Math.PI / 2)}`;

function background(id: string, from: string, to: string): NodeSpec {
  return rect({
    id,
    x: W / 2,
    y: H / 2,
    width: W,
    height: H,
    fill: {
      type: 'linear',
      from: [-W / 2, -H / 2],
      to: [W / 2, H / 2],
      stops: [
        { offset: 0, color: from },
        { offset: 1, color: to },
      ],
    },
  });
}

/** Scene A: the morphing logo. */
function morphScene(): NodeSpec {
  const d = keyframes([
    [0, HEX_LOGO],
    [0.4, HEX_LOGO],
    [1.6, STAR_LOGO, 'cubic-in-out'],
    [2.2, STAR_LOGO],
    [3.4, HEX_LOGO, 'cubic-in-out'],
  ]);
  return group({
    id: 'scene-morph',
    window: [0, 4.2],
    children: [
      background('morph-bg', '#0b1026', '#2e1065'),
      ellipse({
        id: 'morph-orbit',
        x: W / 2,
        y: H / 2,
        width: 470,
        height: 470,
        stroke: [0.8, 0.85, 1, 0.35],
        strokeWidth: 3,
        dash: [14, 16],
        dashOffset: tween(0, -400, { duration: 4.2, easing: 'linear' }),
      }),
      glow({
        id: 'morph-glow',
        radius: 22,
        intensity: 0.9,
        threshold: 0.35,
        children: [
          path({
            id: 'morph-logo',
            x: W / 2,
            y: H / 2,
            d,
            fillRule: 'evenodd',
            rotation: tween(0, 72, { start: 0.4, duration: 3, easing: 'sine-in-out' }),
            fill: {
              type: 'linear',
              from: [-160, -160],
              to: [160, 160],
              stops: [
                { offset: 0, color: '#fde047' },
                { offset: 0.5, color: '#fb923c' },
                { offset: 1, color: '#ec4899' },
              ],
            },
            stroke: '#fff7ed',
            strokeWidth: 4,
            strokeJoin: 'round',
          }),
        ],
      }),
    ],
  });
}

/** Scene B: the imported SVG logo rising through a feathered mask, and the Lottie clip. */
function importScene(svgText: string, clip: ReturnType<typeof lottieInfo>): NodeSpec {
  const logo = importSvg(svgText, { id: 'svg-logo', width: 380, height: 380 });
  // The matte's top edge rises from below the logo to above it.
  const matte = rect({
    id: 'svg-matte',
    x: 0,
    y: keyframes([
      [4.0, 460],
      [5.6, 60, 'cubic-out'],
    ]),
    width: 440,
    height: 520,
    fill: '#ffffff',
  });
  return group({
    id: 'scene-import',
    window: [3.4, 7.5],
    children: [
      background('import-bg', '#042f2e', '#1e1b4b'),
      group({
        id: 'svg-place',
        x: 420,
        y: H / 2,
        children: [mask(group({ id: 'svg-content', children: [logo.node] }), matte, { id: 'svg-mask', feather: 14 })],
      }),
      rect({
        id: 'lottie-card',
        x: 900,
        y: H / 2,
        width: 360,
        height: 360,
        radius: 48,
        fill: [1, 1, 1, 0.08],
        stroke: [1, 1, 1, 0.25],
        strokeWidth: 2,
      }),
      lottie({
        id: 'lottie-clip',
        asset: 'clip',
        x: 900,
        y: H / 2,
        width: 320,
        height: 320,
        frame: lottiePlayback(clip, { loop: true, offset: -3.4 }),
      }),
    ],
  });
}

const PLASMA = `
uniform float2 origin;
uniform float2 size;
uniform float time;

half4 main(float2 xy) {
  float2 p = (xy - origin - 0.5 * size) / size.y;
  float v = sin(p.x * 7.0 + time) + sin(p.y * 6.0 - time * 0.8) + sin((p.x + p.y) * 5.0 + time * 1.3)
    + sin(length(p * 9.0) - time * 1.7);
  float3 col = 0.5 + 0.5 * cos(6.2831853 * (v * 0.16 + float3(0.0, 0.33, 0.67)));
  return half4(half3(col), 1.0);
}`;

/** Scene C: a draw node with a runtime shader, graded by a sweeping LUT adjustment layer. */
function shaderScene(): NodeSpec {
  const bounds = { x: -520, y: -270, width: 1040, height: 540 };
  return group({
    id: 'scene-shader',
    window: [6.6, 10],
    children: [
      background('shader-bg', '#111827', '#0f172a'),
      group({
        id: 'plasma-card',
        x: W / 2,
        y: H / 2,
        clip: { shape: 'rect', x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, radius: 36 },
        children: [
          draw({
            id: 'plasma',
            bounds,
            deps: ({ t }) => ({ t: Math.round(t * 1000) / 1000 }),
            paint: (canvas, ctx) => {
              const { ck } = ctx;
              const { t } = ctx.deps as { t: number };
              const { x, y, width, height } = ctx.bounds;
              const shader = ctx.shader(PLASMA, { origin: [x, y], size: [width, height], time: t * 1.6 });
              const paint = new ck.Paint();
              paint.setShader(shader);
              canvas.drawRect(ck.XYWHRect(x, y, width, height), paint);
              paint.delete();
              shader.delete();
            },
          }),
          adjust('lut', {
            id: 'plasma-grade',
            lut: 'grade',
            region: keyframes([
              [7.9, { shape: 'rect', x: bounds.x, y: bounds.y, width: 0, height: bounds.height }],
              [
                9.1,
                { shape: 'rect', x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
                'cubic-in-out',
              ],
            ]),
          }),
        ],
      }),
      rect({
        id: 'plasma-frame',
        x: W / 2,
        y: H / 2,
        width: bounds.width,
        height: bounds.height,
        radius: 36,
        stroke: [1, 1, 1, 0.5],
        strokeWidth: 3,
      }),
      rect({
        id: 'grade-edge',
        x: tween(W / 2 + bounds.x, W / 2 + bounds.x + bounds.width, {
          start: 7.9,
          duration: 1.2,
          easing: 'cubic-in-out',
        }),
        y: H / 2,
        width: 4,
        height: bounds.height,
        fill: [1, 1, 1, 0.7],
        opacity: keyframes([
          [7.8, 0],
          [7.9, 1],
          [9.1, 1],
          [9.2, 0],
        ]),
      }),
    ],
  });
}

export function makeVectorScene(assets: VectorAssets): Composition {
  const clip = lottieInfo(assets.lottie);
  const first = transition(morphScene(), importScene(assets.svg, clip), {
    id: 'to-import',
    kind: 'wipe',
    angle: 20,
    softness: 0.12,
    window: [0, 7.5],
    progress: keyframes([
      [3.4, 0],
      [4.2, 1, 'cubic-in-out'],
    ]),
  });
  const second = transition(first, shaderScene(), {
    id: 'to-shader',
    kind: 'shape',
    shape: 'star',
    progress: keyframes([
      [6.6, 0],
      [7.5, 1, 'cubic-in'],
    ]),
  });
  return composition({
    id: 'spine-vector',
    width: W,
    height: H,
    fps: 30,
    duration: 10,
    seed: 9,
    assets: { clip: lottieAsset(assets.lottie), grade: lutAsset(assets.cube) },
    children: [
      second,
      adjust('vignette', { id: 'vignette', amount: 0.55, radius: 0.45, softness: 0.7 }),
      adjust('grain', { id: 'grain', amount: 0.05, size: 1.5, phase: ({ frame }: ExprContext) => frame }),
    ],
  });
}
