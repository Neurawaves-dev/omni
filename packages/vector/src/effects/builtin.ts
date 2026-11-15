/**
 * The built-in effects, all written for this engine: film grain (SkSL over a
 * noise texture), chroma key and LUT grading as SkSL runtime effects, and
 * vignette, blur and glow on Skia's native gradients and filters. Colors are
 * premultiplied in the shaders' inputs and outputs, as Skia hands them over.
 *
 * Grain and vignette are frame-wide and run on every frame, so they avoid
 * per-pixel math the CPU raster backend runs slowly (SkSL costs 40 to 1000 ns
 * per pixel there, a gradient about 26 ns): grain looks its noise up in a
 * 64x64 texture made once, and the vignette is a radial gradient whose stops
 * follow a smoothstep. Both also give the GPU no float rounding to disagree
 * on: noise is read at texel centers, cells are counted from pixel centers.
 */
import type { Box, DrawEnv } from '@omni/render';
import type { Image } from 'canvaskit-wasm';
import { drawShaderOver, imageShader, packUniforms, runtimeEffect } from '../skia.ts';
import type { EffectDef, EffectValues, FrameBox } from './types.ts';

const NOISE_SIZE = 64;

const GRAIN = `
uniform shader src;
uniform shader noise;
uniform float amount;
uniform float mono;
uniform float cell;
uniform float2 origin;
uniform float2 offset;

half4 main(float2 xy) {
  half4 c = src.eval(xy);
  float2 p = floor((floor(xy) - origin + 0.5) / cell);
  half3 n = noise.eval(p + offset + 0.5).rgb - 0.5;
  n = mix(n, n.rrr, half(mono));
  return half4(clamp(c.rgb + n * half(amount * 2.0) * c.a, half3(0.0), half3(c.a)), c.a);
}
`;

/** A 32-bit integer hash (lowbias32): the same on every machine. */
function hash32(n: number): number {
  let x = n | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** The grain noise texture, opaque RGBA with independent channels, kept in the backend's image store. */
function noiseImage(env: DrawEnv): Image {
  const id = 'vector:grain-noise';
  if (!env.images.has(id)) {
    const { ck } = env;
    const pixels = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i & 3) === 3 ? 255 : hash32(i + 0x9e3779b9) & 255;
    const image = ck.MakeImage(
      {
        width: NOISE_SIZE,
        height: NOISE_SIZE,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Opaque,
        colorSpace: ck.ColorSpace.SRGB,
      },
      pixels,
      NOISE_SIZE * 4,
    );
    if (image === null) throw new Error('CanvasKit could not make the grain noise image.');
    env.images.adopt(id, id, image);
  }
  return env.images.get(id, id).image;
}

function drawGrain(env: DrawEnv, image: Image, box: Box, values: EffectValues, scale: number, frame: FrameBox) {
  const { ck } = env;
  const program = runtimeEffect(ck, GRAIN);
  const phase = Math.floor(num(values.phase, 0));
  const uniforms = packUniforms(program, {
    amount: num(values.amount, 0),
    mono: num(values.mono, 1),
    cell: Math.max(1, Math.round(num(values.size, 1) * scale)),
    origin: [Math.floor(frame.l - box.l), Math.floor(frame.t - box.t)],
    // Each whole phase shifts the texture by a hashed number of texels: different grain, same cost.
    offset: [hash32(phase * 2 + 1) % NOISE_SIZE, hash32(phase * 2 + 2) % NOISE_SIZE],
  });
  const noise = noiseImage(env).makeShaderOptions(
    ck.TileMode.Repeat,
    ck.TileMode.Repeat,
    ck.FilterMode.Nearest,
    ck.MipmapMode.None,
  );
  const children = [imageShader(ck, image), noise];
  const shader = program.makeShaderWithChildren(uniforms, children);
  drawShaderOver(env, shader, box);
  shader.delete();
  for (const child of children) child.delete();
}

/** Stops of the vignette ramp: enough that the piecewise-linear smoothstep is within 0.3% of the curve. */
const VIGNETTE_STEPS = 12;

function drawVignette(env: DrawEnv, image: Image, box: Box, values: EffectValues, _scale: number, frame: FrameBox) {
  const { ck, canvas } = env;
  canvas.drawImage(image, box.l, box.t, null);
  const [r = 0, g = 0, b = 0, a = 1] = (values.color as readonly number[] | undefined) ?? [];
  const k = Math.min(Math.max(num(values.amount, 0), 0), 1) * a;
  if (!(k > 0) || !(frame.w > 0 && frame.h > 0)) return;
  const radius = Math.max(num(values.radius, 0.5), 0);
  const softness = Math.max(num(values.softness, 0.55), 0.0001);
  const end = radius + softness;
  // The distance v is |d| / sqrt 2, with d running from -1 to 1 across the frame (x stretched by the roundness):
  // a radial gradient of radius `end` under this matrix is v measured in device pixels.
  const stretch = 1 + (frame.w / frame.h - 1) * num(values.roundness, 0);
  const [cx = 0.5, cy = 0.5] = (values.center as readonly number[] | undefined) ?? [];
  const matrix = [
    frame.w / (Math.SQRT2 * stretch),
    0,
    frame.l + cx * frame.w,
    0,
    frame.h / Math.SQRT2,
    frame.t + cy * frame.h,
    0,
    0,
    1,
  ];
  const colors = [ck.Color4f(r, g, b, 0)];
  const positions = [0];
  for (let i = 0; i <= VIGNETTE_STEPS; i++) {
    const s = i / VIGNETTE_STEPS;
    colors.push(ck.Color4f(r, g, b, k * s * s * (3 - 2 * s)));
    positions.push((radius + s * softness) / end);
  }
  const shader = ck.Shader.MakeRadialGradient([0, 0], end, colors, positions, ck.TileMode.Clamp, matrix, 1);
  const paint = new ck.Paint();
  paint.setShader(shader);
  canvas.drawRect(ck.LTRBRect(box.l, box.t, box.r, box.b), paint);
  paint.delete();
  shader.delete();
}

const CHROMA_KEY = `
uniform shader src;
uniform half4 key;
uniform float similarity;
uniform float smoothness;
uniform float spill;

float2 chroma(float3 rgb) {
  return float2(-0.168736 * rgb.r - 0.331264 * rgb.g + 0.5 * rgb.b,
                0.5 * rgb.r - 0.418688 * rgb.g - 0.081312 * rgb.b);
}

half4 main(float2 xy) {
  half4 c = src.eval(xy);
  float3 rgb = c.a > 0.0 ? float3(c.rgb / c.a) : float3(0.0);
  float dist = distance(chroma(rgb), chroma(float3(key.rgb)));
  float alpha = smoothstep(similarity, similarity + max(smoothness, 0.0001), dist);
  float luma = dot(rgb, float3(0.2126, 0.7152, 0.0722));
  float fringe = (1.0 - smoothstep(similarity, similarity + smoothness + 0.2, dist)) * spill;
  rgb = mix(rgb, float3(luma), fringe);
  float a = alpha * float(c.a);
  return half4(half3(rgb * a), half(a));
}
`;

const LUT = `
uniform shader src;
uniform shader lut;
uniform float intensity;
uniform float u_lut_size;

half3 grade(half3 c) {
  float s = u_lut_size;
  float3 v = clamp(float3(c), 0.0, 1.0) * (s - 1.0);
  float b0 = floor(v.b);
  float b1 = min(b0 + 1.0, s - 1.0);
  float fb = v.b - b0;
  half3 lo = lut.eval(float2(b0 * s + v.r + 0.5, v.g + 0.5)).rgb;
  half3 hi = lut.eval(float2(b1 * s + v.r + 0.5, v.g + 0.5)).rgb;
  return mix(lo, hi, half(fb));
}

half4 main(float2 xy) {
  half4 c = src.eval(xy);
  half3 rgb = c.a > 0.0 ? c.rgb / c.a : half3(0.0);
  half3 graded = mix(rgb, grade(rgb), half(intensity));
  return half4(graded * c.a, c.a);
}
`;

const num = (value: number | readonly number[] | undefined, fallback: number): number =>
  typeof value === 'number' ? value : fallback;

export const BUILTIN_EFFECTS: readonly EffectDef[] = [
  {
    name: 'grain',
    doc: 'Film grain: per-cell noise added to the frame. Animate `phase` (for example to the frame number) for moving grain.',
    coverage: 'frame',
    uniforms: {
      amount: { type: 'float', default: 0.08, min: 0, max: 1, doc: 'Strength: 0 none, 0.08 subtle film, 0.3 heavy.' },
      size: {
        type: 'float',
        default: 1.5,
        min: 0.5,
        doc: 'Grain size in composition pixels (rounded to whole device pixels).',
      },
      phase: {
        type: 'float',
        default: 0,
        doc: 'Changes the pattern; whole numbers give different grain. Animate it for moving grain.',
      },
      mono: {
        type: 'bool',
        default: true,
        doc: 'One noise value for all channels (film) instead of per channel (digital).',
      },
    },
    pad: () => 0,
    draw: drawGrain,
  },
  {
    name: 'vignette',
    doc: 'Darkens (or tints) the frame toward its edges.',
    coverage: 'frame',
    uniforms: {
      amount: { type: 'float', default: 0.6, min: 0, max: 1, doc: 'How strong the darkening gets at the corners.' },
      radius: {
        type: 'float',
        default: 0.5,
        min: 0,
        max: 2,
        doc: 'Distance from the center, 0 to 1 (1 = corner), where the effect starts.',
      },
      softness: { type: 'float', default: 0.55, min: 0, max: 2, doc: 'Width of the fade-in.' },
      roundness: {
        type: 'float',
        default: 0,
        min: 0,
        max: 1,
        doc: '0 follows the frame shape (ellipse), 1 is a circle.',
      },
      center: { type: 'vec2', default: [0.5, 0.5], doc: 'Center as fractions of the frame.' },
      color: { type: 'color', default: '#000000', doc: 'The edge color; its alpha scales the effect.' },
    },
    pad: () => 0,
    draw: drawVignette,
  },
  {
    name: 'chroma-key',
    doc: 'Makes a key color transparent, with a soft edge and optional spill suppression. Distances are measured in CbCr chroma space.',
    sksl: CHROMA_KEY,
    uniforms: {
      key: { type: 'color', default: '#00ff00', doc: 'The color to remove.' },
      similarity: {
        type: 'float',
        default: 0.18,
        min: 0,
        max: 1,
        doc: 'How far from the key still counts as the key (0 to about 0.5).',
      },
      smoothness: { type: 'float', default: 0.08, min: 0, max: 1, doc: 'Width of the soft edge.' },
      spill: { type: 'float', default: 0.6, min: 0, max: 1, doc: 'Pulls key-colored fringes toward gray.' },
    },
  },
  {
    name: 'lut',
    doc: 'Color grading with a 3D `.cube` LUT, read from an asset of kind "lut" (see lutAsset).',
    sksl: LUT,
    assets: { lut: 'lut' },
    sampling: 'nearest',
    uniforms: {
      intensity: {
        type: 'float',
        default: 1,
        min: 0,
        max: 1,
        doc: 'Mix between the original (0) and the graded (1) picture.',
      },
    },
  },
  {
    name: 'blur',
    doc: 'Gaussian blur of the content. `radius` is the standard deviation in composition pixels.',
    uniforms: { radius: { type: 'float', default: 8, min: 0, doc: 'Standard deviation in composition pixels.' } },
    pad: (values, scale) => Math.ceil(3 * num(values.radius, 0) * scale) + 1,
    draw(env, image, box, values, scale) {
      const { ck, canvas } = env;
      const sigma = num(values.radius, 0) * scale;
      const paint = new ck.Paint();
      const filter = sigma > 0 ? ck.ImageFilter.MakeBlur(sigma, sigma, ck.TileMode.Decal, null) : null;
      if (filter !== null) paint.setImageFilter(filter);
      canvas.drawImage(image, box.l, box.t, paint);
      filter?.delete();
      paint.delete();
    },
  },
  {
    name: 'glow',
    doc: 'Bloom: the bright parts of the content, blurred, added back on top.',
    uniforms: {
      radius: { type: 'float', default: 16, min: 0, doc: 'Blur standard deviation in composition pixels.' },
      intensity: { type: 'float', default: 0.8, min: 0, max: 4, doc: 'How much of the blurred light is added.' },
      threshold: {
        type: 'float',
        default: 0.5,
        min: 0,
        max: 0.99,
        doc: 'Brightness below which nothing glows (0 to 1).',
      },
    },
    pad: (values, scale) => Math.ceil(3 * num(values.radius, 0) * scale) + 1,
    draw(env, image, box, values, scale) {
      const { ck, canvas } = env;
      const sigma = Math.max(0.01, num(values.radius, 0) * scale);
      const threshold = num(values.threshold, 0.5);
      const gain = num(values.intensity, 0) / (1 - threshold);
      // Bright pass on straight colors: out = (c - threshold) * gain, alpha unchanged.
      const matrix = Float32Array.of(
        gain,
        0,
        0,
        0,
        -threshold * gain,
        0,
        gain,
        0,
        0,
        -threshold * gain,
        0,
        0,
        gain,
        0,
        -threshold * gain,
        0,
        0,
        0,
        1,
        0,
      );
      const bright = ck.ColorFilter.MakeMatrix(matrix);
      const pass = ck.ImageFilter.MakeColorFilter(bright, null);
      const blur = ck.ImageFilter.MakeBlur(sigma, sigma, ck.TileMode.Decal, pass);
      // The light is added to the content only, in a layer of its own, so it never depends on the backdrop.
      canvas.saveLayer(undefined, Float32Array.of(box.l, box.t, box.r, box.b));
      canvas.drawImage(image, box.l, box.t, null);
      const add = new ck.Paint();
      add.setImageFilter(blur);
      add.setBlendMode(ck.BlendMode.Plus);
      canvas.drawImage(image, box.l, box.t, add);
      canvas.restore();
      add.delete();
      blur.delete();
      pass.delete();
      bright.delete();
    },
  },
];
