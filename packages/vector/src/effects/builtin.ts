/**
 * The built-in effects: film grain, vignette, chroma key and LUT grading as
 * SkSL runtime effects, and blur and glow on Skia's native filters. All are
 * written for this engine. Colors are premultiplied in the shaders' inputs
 * and outputs, as Skia hands them over.
 */
import type { EffectDef } from './types.ts';

const GRAIN = `
uniform shader src;
uniform float amount;
uniform float size;
uniform float phase;
uniform float mono;
uniform float4 u_frame;
uniform float u_scale;

float hash13(float3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

half4 main(float2 xy) {
  half4 c = src.eval(xy);
  float cell = max(size * u_scale, 1.0);
  float2 p = floor((xy - u_frame.xy) / cell);
  float ph = floor(phase);
  float n = hash13(float3(p, ph)) - 0.5;
  float3 g = float3(n);
  if (mono < 0.5) {
    g = float3(n, hash13(float3(p + 17.0, ph + 3.0)) - 0.5, hash13(float3(p + 41.0, ph + 7.0)) - 0.5);
  }
  half3 add = half3(g * (amount * 2.0));
  return half4(clamp(c.rgb + add * c.a, half3(0.0), half3(c.a)), c.a);
}
`;

const VIGNETTE = `
uniform shader src;
uniform float amount;
uniform float radius;
uniform float softness;
uniform float roundness;
uniform float2 center;
uniform half4 color;
uniform float4 u_frame;

half4 main(float2 xy) {
  half4 c = src.eval(xy);
  float2 uv = (xy - u_frame.xy) / u_frame.zw;
  float aspect = u_frame.z / u_frame.w;
  float2 d = (uv - center) * 2.0;
  d.x *= mix(1.0, aspect, roundness);
  float v = length(d) / 1.41421356;
  float k = clamp(amount * smoothstep(radius, radius + max(softness, 0.0001), v), 0.0, 1.0) * float(color.a);
  half4 shade = half4(color.rgb * half(k), half(k));
  return c * half(1.0 - k) + shade;
}
`;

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
    sksl: GRAIN,
    uniforms: {
      amount: { type: 'float', default: 0.08, min: 0, max: 1, doc: 'Strength: 0 none, 0.08 subtle film, 0.3 heavy.' },
      size: { type: 'float', default: 1.5, min: 0.5, doc: 'Grain size in composition pixels.' },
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
  },
  {
    name: 'vignette',
    doc: 'Darkens (or tints) the frame toward its edges.',
    coverage: 'frame',
    sksl: VIGNETTE,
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
