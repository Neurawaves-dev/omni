/**
 * SkSL programs that blend two layers: transitions between two subtrees
 * (`a` leaves, `b` arrives) and the track matte. `u_frame` is the
 * composition frame as left, top, width, height in the shader's pixel
 * coordinates, filled in by the renderer.
 */

/** mix(a, b, progress) on premultiplied colors. */
export const CROSSFADE = `
uniform shader a;
uniform shader b;
uniform float progress;

half4 main(float2 xy) {
  return mix(a.eval(xy), b.eval(xy), half(progress));
}
`;

/** A soft-edged wipe along dir (a unit vector): b appears behind the moving edge. */
export const WIPE = `
uniform shader a;
uniform shader b;
uniform float progress;
uniform float softness;
uniform float2 dir;
uniform float4 u_frame;

half4 main(float2 xy) {
  float2 c = u_frame.xy + u_frame.zw * 0.5;
  float extent = 0.5 * (abs(dir.x) * u_frame.z + abs(dir.y) * u_frame.w);
  float s = dot(xy - c, dir) / max(extent, 1.0);
  float soft = max(softness, 0.0001);
  float edge = mix(-1.0 - soft, 1.0 + soft, progress);
  float m = 1.0 - smoothstep(edge - soft, edge, s);
  return mix(a.eval(xy), b.eval(xy), half(m));
}
`;

/** b pushes a out of the frame along dir; the shift is rounded to whole pixels so both stay sharp. */
export const PUSH = `
uniform shader a;
uniform shader b;
uniform float progress;
uniform float2 dir;
uniform float4 u_frame;

half4 main(float2 xy) {
  float2 travel = dir * u_frame.zw;
  float2 shift = floor(travel * progress + 0.5);
  half4 ca = a.eval(xy - shift);
  half4 cb = b.eval(xy - shift + travel);
  return ca + cb * (1.0 - ca.a);
}
`;

/** a zooms in while it fades out, and b settles from an enlarged view. */
export const ZOOM = `
uniform shader a;
uniform shader b;
uniform float progress;
uniform float amount;
uniform float4 u_frame;

half4 main(float2 xy) {
  float2 c = u_frame.xy + u_frame.zw * 0.5;
  float sa = 1.0 + amount * progress;
  float sb = 1.0 + amount * (1.0 - progress);
  half4 ca = a.eval(c + (xy - c) / sa);
  half4 cb = b.eval(c + (xy - c) / sb);
  return mix(ca, cb, half(smoothstep(0.0, 1.0, progress)));
}
`;

/** The track matte: the content `src` times the matte's alpha or luminance, optionally inverted. */
export const MATTE = `
uniform shader src;
uniform shader matte;
uniform float luma;
uniform float invert;

half4 main(float2 xy) {
  half4 c = src.eval(xy);
  half4 m = matte.eval(xy);
  half k = m.a;
  if (luma > 0.5) {
    half3 rgb = m.a > 0.0 ? m.rgb / m.a : half3(0.0);
    k = dot(rgb, half3(0.2126, 0.7152, 0.0722)) * m.a;
  }
  if (invert > 0.5) k = 1.0 - k;
  return c * k;
}
`;
