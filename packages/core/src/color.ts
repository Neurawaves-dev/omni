import { OmniError } from './errors.ts';

/** A resolved color: straight-alpha sRGB channels in 0..1, as [r, g, b, a]. */
export type Color = [number, number, number, number];

/** A color as authors write it: a CSS color string or [r, g, b] / [r, g, b, a] in 0..1. */
export type ColorInput = string | readonly [number, number, number] | readonly [number, number, number, number];

// CSS Color 4 named colors.
const NAMED = Object.fromEntries(
  'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32'
    .split(' ')
    .map((pair) => pair.split(':') as [string, string]),
);

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function badColor(input: unknown): never {
  throw new OmniError('OMNI_CORE_BAD_COLOR', `Cannot parse color ${JSON.stringify(input)}.`);
}

function parseHex(hex: string, input: string): Color {
  const digits =
    hex.length === 3 || hex.length === 4
      ? hex
          .split('')
          .map((d) => d + d)
          .join('')
      : hex;
  if (!/^[0-9a-f]+$/i.test(digits) || (digits.length !== 6 && digits.length !== 8)) badColor(input);
  const channel = (i: number): number => Number.parseInt(digits.slice(i * 2, i * 2 + 2), 16) / 255;
  return [channel(0), channel(1), channel(2), digits.length === 8 ? channel(3) : 1];
}

/** Split "a b c / d" or "a, b, c, d" into tokens. */
function splitArgs(body: string): { values: string[]; alpha: string | undefined } {
  const [main = '', alpha] = body.split('/').map((s) => s.trim());
  const values = main.split(/[\s,]+/).filter((s) => s.length > 0);
  if (alpha === undefined && values.length === 4) return { values: values.slice(0, 3), alpha: values[3] };
  return { values, alpha };
}

function num(token: string | undefined, input: string, percentScale: number): number {
  if (token === undefined) badColor(input);
  const isPercent = token.endsWith('%');
  const value = Number(isPercent ? token.slice(0, -1) : token.replace(/deg$/, ''));
  if (!Number.isFinite(value)) badColor(input);
  return isPercent ? (value / 100) * percentScale : value;
}

function alphaOf(token: string | undefined, input: string): number {
  return token === undefined ? 1 : clamp01(num(token, input, 1));
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const f = (n: number): number => {
    const k = (n + hue * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

/** Parse a color input into straight-alpha sRGB in 0..1. Throws OMNI_CORE_BAD_COLOR. */
export function parseColor(input: unknown): Color {
  if (Array.isArray(input)) {
    if (
      (input.length !== 3 && input.length !== 4) ||
      !input.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      badColor(input);
    }
    const [r, g, b, a = 1] = input as number[];
    return [clamp01(r ?? 0), clamp01(g ?? 0), clamp01(b ?? 0), clamp01(a)];
  }
  if (typeof input !== 'string') badColor(input);
  const text = input.trim().toLowerCase();
  if (text === 'transparent') return [0, 0, 0, 0];
  if (text.startsWith('#')) return parseHex(text.slice(1), input);
  const named = NAMED[text];
  if (named !== undefined) return parseHex(named, input);
  const match = /^([a-z]+)\((.*)\)$/.exec(text);
  if (match === null) badColor(input);
  const [, fn, body = ''] = match;
  const { values, alpha } = splitArgs(body);
  if (values.length !== 3) badColor(input);
  switch (fn) {
    case 'rgb':
    case 'rgba': {
      const [r, g, b] = values.map((v) => clamp01(num(v, input, 255) / 255));
      return [r ?? 0, g ?? 0, b ?? 0, alphaOf(alpha, input)];
    }
    case 'hsl':
    case 'hsla': {
      const h = num(values[0], input, 360);
      const s = clamp01(num(values[1], input, 1));
      const l = clamp01(num(values[2], input, 1));
      const [r, g, b] = hslToRgb(h, s, l);
      return [clamp01(r), clamp01(g), clamp01(b), alphaOf(alpha, input)];
    }
    case 'oklch': {
      const l = num(values[0], input, 1);
      const c = num(values[1], input, 0.4);
      const h = (num(values[2], input, 360) * Math.PI) / 180;
      const [r, g, b] = oklabToSrgb(l, c * Math.cos(h), c * Math.sin(h));
      return [clamp01(r), clamp01(g), clamp01(b), alphaOf(alpha, input)];
    }
    default:
      return badColor(input);
  }
}

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** sRGB (0..1) to OKLab. */
export function srgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab to sRGB (0..1, not clamped). */
export function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/**
 * Mix two colors in premultiplied OKLab. u = 0 gives `a` and u = 1 gives `b`
 * exactly; u outside 0..1 extrapolates (springs) and the result is clamped.
 */
export function mixColor(a: Color, b: Color, u: number): Color {
  if (u === 0) return a;
  if (u === 1) return b;
  if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]) return a;
  const [la, aa, ba] = srgbToOklab(a[0], a[1], a[2]);
  const [lb, ab, bb] = srgbToOklab(b[0], b[1], b[2]);
  const alpha = a[3] + (b[3] - a[3]) * u;
  if (alpha <= 0) return [0, 0, 0, 0];
  const mix = (x: number, y: number): number => (x * a[3] + (y * b[3] - x * a[3]) * u) / alpha;
  const [r, g, bl] = oklabToSrgb(mix(la, lb), mix(aa, ab), mix(ba, bb));
  return [clamp01(r), clamp01(g), clamp01(bl), clamp01(alpha)];
}
