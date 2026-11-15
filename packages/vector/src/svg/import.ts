/**
 * SVG import: turns an SVG document into nodes. Supported: svg (viewBox),
 * g, defs, use, path, rect (with rounded corners), circle, ellipse, line,
 * polyline, polygon, linearGradient and radialGradient (with href chains,
 * objectBoundingBox and userSpaceOnUse units, gradientTransform that keeps
 * shapes similar), the transform list, and styles from presentation
 * attributes, `style` attributes and simple <style> rules (tag, .class,
 * #id). Not supported, and reported in `warnings`: text, images, filters,
 * masks, clip paths, patterns, markers, and non-uniform gradient transforms.
 */
import { type ColorInput, type Json, type NodeSpec, node, type PaintInput, parseColor } from '@omni/core';
import { vectorError } from '../errors.ts';
import { type Affine, contourBounds, parsePath, transformContours } from '../path/data.ts';
import { applyCss, parseCss, type Rule } from './css.ts';
import { parseTransform } from './transform.ts';
import { parseXml, type XmlNode } from './xml.ts';

export type SvgOptions = {
  /** Id of the root group; ids of its descendants derive from it. Default "svg". */
  id?: string;
  /** Fit the viewBox inside this size (uniform scale), instead of using the SVG's own size. */
  width?: number;
  height?: number;
  /** Where the local origin sits: the "center" of the picture (default) or its "top-left". */
  origin?: 'center' | 'top-left';
};

export type SvgImport = {
  /** A group holding the picture; place it like any node (x, y, scale, opacity, ...). */
  node: NodeSpec;
  /** The picture's size in local pixels after fitting. */
  width: number;
  height: number;
  /** Things in the file that were not imported. */
  warnings: string[];
};

type Style = {
  fill: string;
  fillOpacity: number;
  fillRule: 'nonzero' | 'evenodd';
  stroke: string;
  strokeOpacity: number;
  strokeWidth: number;
  strokeLinecap: 'butt' | 'round' | 'square';
  strokeLinejoin: 'miter' | 'round' | 'bevel';
  strokeMiterlimit: number;
  strokeDasharray: number[];
  strokeDashoffset: number;
  color: string;
};

const ROOT_STYLE: Style = {
  fill: 'black',
  fillOpacity: 1,
  fillRule: 'nonzero',
  stroke: 'none',
  strokeOpacity: 1,
  strokeWidth: 1,
  strokeLinecap: 'butt',
  strokeLinejoin: 'miter',
  strokeMiterlimit: 4,
  strokeDasharray: [],
  strokeDashoffset: 0,
  color: 'black',
};

const number = (v: string | undefined, fallback: number): number => {
  if (v === undefined) return fallback;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|pc|mm|cm|in|%)?\s*$/.exec(v);
  if (m === null) return fallback;
  const value = Number(m[1]);
  const scale: Record<string, number> = { pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
  return value * (scale[m[2] ?? ''] ?? 1);
};

const fraction = (v: string | undefined, fallback: number): number => {
  if (v === undefined) return fallback;
  const t = v.trim();
  return t.endsWith('%') ? Number(t.slice(0, -1)) / 100 : Number(t);
};

const radians = (deg: number): number => (deg * 180) / Math.PI;

/** Express an affine matrix as the node transform props x, y, rotation, scaleX, scaleY, skewX (T · R · K · S). */
export function matrixProps(m: Affine): Record<string, number> {
  const [a, b, c, d, e, f] = m;
  const sx = Math.hypot(a, b);
  const det = a * d - b * c;
  const props: Record<string, number> = {};
  if (sx === 0) return { scaleX: 0, x: e, y: f };
  const sy = det / sx;
  const rotation = radians(Math.atan2(b, a));
  const kx = (a * c + b * d) / (sx * sy || 1);
  if (e !== 0) props.x = e;
  if (f !== 0) props.y = f;
  if (rotation !== 0) props.rotation = rotation;
  if (sx !== 1) props.scaleX = sx;
  if (sy !== 1) props.scaleY = sy;
  if (kx !== 0) props.skewX = radians(Math.atan(kx));
  return props;
}

const multiply = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];
const translation = (x: number, y: number): Affine => [1, 0, 0, 1, x, y];

class Importer {
  readonly warnings: string[] = [];
  readonly #prefix: string;
  readonly #rules: Rule[] = [];
  readonly #byId = new Map<string, XmlNode>();
  readonly #used = new Set<string>();
  #counter = 0;
  #uses = 0;

  constructor(prefix: string, root: XmlNode) {
    this.#prefix = prefix;
    this.#collect(root);
  }

  #collect(el: XmlNode): void {
    const id = el.attrs.id;
    if (id !== undefined && !this.#byId.has(id)) this.#byId.set(id, el);
    if (el.name === 'style') this.#rules.push(...parseCss(el.text));
    for (const child of el.children) this.#collect(child);
  }

  warn(message: string): void {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }

  #nodeId(el: XmlNode, kind: string): string {
    const raw = el.attrs.id;
    let id =
      raw !== undefined && raw !== ''
        ? `${this.#prefix}.${raw.replace(/[^A-Za-z0-9_.:-]/g, '_')}`
        : `${this.#prefix}.${kind}-${this.#counter++}`;
    while (this.#used.has(id)) id = `${id}_${this.#counter++}`;
    this.#used.add(id);
    return id;
  }

  /** The element's own style declarations: presentation attributes, then CSS rules, then the style attribute. */
  #declared(el: XmlNode): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(el.attrs)) out[key] = value;
    applyCss(this.#rules, el, out);
    if (el.attrs.style !== undefined) {
      for (const part of el.attrs.style.split(';')) {
        const i = part.indexOf(':');
        if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
      }
    }
    return out;
  }

  #style(el: XmlNode, parent: Style): { style: Style; declared: Record<string, string> } {
    const d = this.#declared(el);
    const style: Style = { ...parent };
    if (d.fill !== undefined && d.fill !== 'inherit') style.fill = d.fill;
    if (d['fill-opacity'] !== undefined) style.fillOpacity = fraction(d['fill-opacity'], 1);
    if (d['fill-rule'] === 'evenodd' || d['fill-rule'] === 'nonzero') style.fillRule = d['fill-rule'];
    if (d.stroke !== undefined && d.stroke !== 'inherit') style.stroke = d.stroke;
    if (d['stroke-opacity'] !== undefined) style.strokeOpacity = fraction(d['stroke-opacity'], 1);
    if (d['stroke-width'] !== undefined) style.strokeWidth = number(d['stroke-width'], 1);
    if (d['stroke-linecap'] === 'butt' || d['stroke-linecap'] === 'round' || d['stroke-linecap'] === 'square')
      style.strokeLinecap = d['stroke-linecap'];
    if (d['stroke-linejoin'] === 'miter' || d['stroke-linejoin'] === 'round' || d['stroke-linejoin'] === 'bevel')
      style.strokeLinejoin = d['stroke-linejoin'];
    if (d['stroke-miterlimit'] !== undefined) style.strokeMiterlimit = number(d['stroke-miterlimit'], 4);
    if (d['stroke-dasharray'] !== undefined) {
      style.strokeDasharray =
        d['stroke-dasharray'] === 'none'
          ? []
          : d['stroke-dasharray']
              .split(/[\s,]+/)
              .filter((s) => s !== '')
              .map((s) => number(s, 0));
    }
    if (d['stroke-dashoffset'] !== undefined) style.strokeDashoffset = number(d['stroke-dashoffset'], 0);
    if (d.color !== undefined) style.color = d.color;
    return { style, declared: d };
  }

  /** The paint for a fill or stroke value, in the shape's local space; null for none. */
  #paint(
    value: string,
    opacity: number,
    style: Style,
    bbox: [number, number, number, number] | null,
    shift: [number, number],
  ): PaintInput | null {
    const v = value.trim();
    if (v === 'none' || v === 'transparent') return null;
    const url = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*(.*)$/.exec(v);
    if (url !== null) {
      const gradient = this.#gradient(url[1] as string, opacity, bbox, shift);
      if (gradient !== null) return gradient;
      const fallback = (url[2] ?? '').trim();
      return fallback === '' ? null : this.#paint(fallback, opacity, style, bbox, shift);
    }
    return this.#color(v === 'currentColor' ? style.color : v, opacity);
  }

  #color(value: string, opacity: number): ColorInput | null {
    try {
      const [r, g, b, a] = parseColor(value);
      return [r, g, b, a * opacity];
    } catch {
      this.warn(`Color "${value}" is not supported; the paint was dropped.`);
      return null;
    }
  }

  #gradientAttr(el: XmlNode, name: string, seen = new Set<XmlNode>()): string | undefined {
    if (el.attrs[name] !== undefined) return el.attrs[name];
    const href = el.attrs.href;
    if (href === undefined || !href.startsWith('#')) return undefined;
    const next = this.#byId.get(href.slice(1));
    if (next === undefined || seen.has(next)) return undefined;
    seen.add(el);
    return this.#gradientAttr(next, name, seen);
  }

  #gradientStops(el: XmlNode, seen = new Set<XmlNode>()): XmlNode[] {
    const own = el.children.filter((c) => c.name === 'stop');
    if (own.length > 0) return own;
    const href = el.attrs.href;
    if (href === undefined || !href.startsWith('#')) return [];
    const next = this.#byId.get(href.slice(1));
    if (next === undefined || seen.has(next)) return [];
    seen.add(el);
    return this.#gradientStops(next, seen);
  }

  #gradient(
    id: string,
    opacity: number,
    bbox: [number, number, number, number] | null,
    shift: [number, number],
  ): PaintInput | null {
    const el = this.#byId.get(id);
    if (el === undefined || (el.name !== 'linearGradient' && el.name !== 'radialGradient')) {
      this.warn(`Paint server "#${id}" is not a gradient.`);
      return null;
    }
    const stopEls = this.#gradientStops(el);
    if (stopEls.length === 0) return null;
    let previous = 0;
    const stops = stopEls.map((s) => {
      const d = this.#declared(s);
      const offset = Math.min(1, Math.max(previous, fraction(d.offset, 0)));
      previous = offset;
      const color = parseColorSafe(d['stop-color'] ?? 'black');
      const alpha = fraction(d['stop-opacity'], 1);
      return {
        offset,
        color: [color[0], color[1], color[2], color[3] * alpha * opacity] as [number, number, number, number],
      };
    });
    if (stops.length === 1) stops.push({ ...(stops[0] as (typeof stops)[number]) });
    const spreadAttr = this.#gradientAttr(el, 'spreadMethod');
    const spread = spreadAttr === 'reflect' ? 'mirror' : spreadAttr === 'repeat' ? 'repeat' : 'pad';
    const units = this.#gradientAttr(el, 'gradientUnits') ?? 'objectBoundingBox';
    const transform = parseTransform(this.#gradientAttr(el, 'gradientTransform') ?? '');
    const box = bbox ?? [0, 0, 1, 1];
    const bw = box[2] - box[0];
    const bh = box[3] - box[1];
    const bounding = units === 'objectBoundingBox';
    // Gradient space to the shape's local space.
    let m: Affine = bounding ? multiply([bw, 0, 0, bh, box[0], box[1]], transform) : transform;
    m = multiply(translation(-shift[0], -shift[1]), m);
    const point = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const dimension = (value: string | undefined, fallback: number, along: number): number => {
      if (value === undefined) return fallback;
      const t = value.trim();
      if (t.endsWith('%')) return (Number(t.slice(0, -1)) / 100) * (bounding ? 1 : along);
      return bounding ? Number(t) : number(t, fallback);
    };
    if (el.name === 'linearGradient') {
      const x1 = dimension(this.#gradientAttr(el, 'x1'), 0, bw);
      const y1 = dimension(this.#gradientAttr(el, 'y1'), 0, bh);
      const x2 = dimension(this.#gradientAttr(el, 'x2'), bounding ? 1 : bw, bw);
      const y2 = dimension(this.#gradientAttr(el, 'y2'), 0, bh);
      return { type: 'linear', from: point(x1, y1), to: point(x2, y2), stops, spread };
    }
    const cx = dimension(this.#gradientAttr(el, 'cx'), bounding ? 0.5 : bw / 2, bw);
    const cy = dimension(this.#gradientAttr(el, 'cy'), bounding ? 0.5 : bh / 2, bh);
    const r = dimension(this.#gradientAttr(el, 'r'), bounding ? 0.5 : Math.min(bw, bh) / 2, Math.min(bw, bh));
    const sx = Math.hypot(m[0], m[1]);
    const sy = Math.hypot(m[2], m[3]);
    if (Math.abs(sx - sy) > 1e-6 * Math.max(sx, sy, 1)) {
      this.warn(
        `Radial gradient "#${id}" is stretched (an elliptical gradient); it was drawn circular with the average radius.`,
      );
    }
    return { type: 'radial', center: point(cx, cy), radius: r * ((sx + sy) / 2), stops, spread };
  }

  /** The nodes of the document's root <svg> children. */
  rootNodes(root: XmlNode): NodeSpec[] {
    const { style, declared } = this.#style(root, ROOT_STYLE);
    if (this.#hidden(declared)) return [];
    return root.children.flatMap((child) => this.visit(child, style));
  }

  /** Visit an element and return the nodes it makes. */
  visit(el: XmlNode, parent: Style): NodeSpec[] {
    switch (el.name) {
      case 'defs':
      case 'style':
      case 'title':
      case 'desc':
      case 'metadata':
      case 'linearGradient':
      case 'radialGradient':
      case 'symbol':
      case 'clipPath':
      case 'mask':
      case 'filter':
      case 'pattern':
      case 'marker':
        return [];
      case 'g':
      case 'svg':
      case 'a':
        return this.#group(el, parent);
      case 'use':
        return this.#use(el, parent);
      case 'path':
      case 'rect':
      case 'circle':
      case 'ellipse':
      case 'line':
      case 'polyline':
      case 'polygon':
        return this.#shape(el, parent);
      default:
        this.warn(`<${el.name}> is not supported and was skipped.`);
        return [];
    }
  }

  #common(declared: Record<string, string>): Record<string, Json> {
    const props: Record<string, Json> = {};
    const opacity = fraction(declared.opacity, 1);
    if (opacity !== 1) props.opacity = Math.min(1, Math.max(0, opacity));
    if (declared['clip-path'] !== undefined && declared['clip-path'] !== 'none')
      this.warn('clip-path is not supported and was ignored.');
    if (declared.mask !== undefined && declared.mask !== 'none') this.warn('mask is not supported and was ignored.');
    if (declared.filter !== undefined && declared.filter !== 'none')
      this.warn('filter is not supported and was ignored.');
    return props;
  }

  #hidden(declared: Record<string, string>): boolean {
    return declared.display === 'none' || declared.visibility === 'hidden' || declared.visibility === 'collapse';
  }

  #group(el: XmlNode, parent: Style): NodeSpec[] {
    const { style, declared } = this.#style(el, parent);
    if (this.#hidden(declared)) return [];
    const children = el.children.flatMap((child) => this.visit(child, style));
    if (children.length === 0) return [];
    const m = parseTransform(declared.transform ?? '');
    return [
      node('group', { id: this.#nodeId(el, 'g'), ...this.#common(declared), ...matrixProps(m), children } as never),
    ];
  }

  #use(el: XmlNode, parent: Style): NodeSpec[] {
    const href = el.attrs.href;
    const target = href?.startsWith('#') ? this.#byId.get(href.slice(1)) : undefined;
    if (target === undefined || this.#uses > 200) {
      this.warn(`<use href="${href ?? ''}"> points at nothing that can be drawn.`);
      return [];
    }
    const { style, declared } = this.#style(el, parent);
    if (this.#hidden(declared)) return [];
    this.#uses++;
    const inner =
      target.name === 'symbol' ? target.children.flatMap((c) => this.visit(c, style)) : this.visit(target, style);
    this.#uses--;
    if (inner.length === 0) return [];
    const m = multiply(
      parseTransform(declared.transform ?? ''),
      translation(number(el.attrs.x, 0), number(el.attrs.y, 0)),
    );
    return [
      node('group', {
        id: this.#nodeId(el, 'use'),
        ...this.#common(declared),
        ...matrixProps(m),
        children: inner,
      } as never),
    ];
  }

  #shape(el: XmlNode, parent: Style): NodeSpec[] {
    const { style, declared } = this.#style(el, parent);
    if (this.#hidden(declared)) return [];
    let m = parseTransform(declared.transform ?? '');
    const a = el.attrs;
    let type: 'path' | 'rect' | 'ellipse' = 'path';
    let d = '';
    let box: [number, number, number, number] | null = null;
    // Rect and ellipse nodes are centered; `shift` is the user-space point their local origin sits on.
    let shift: [number, number] = [0, 0];
    const extra: Record<string, Json> = {};
    switch (el.name) {
      case 'path':
        d = a.d ?? '';
        break;
      case 'rect': {
        const x = number(a.x, 0);
        const y = number(a.y, 0);
        const w = number(a.width, 0);
        const h = number(a.height, 0);
        if (w <= 0 || h <= 0) return [];
        let rx = a.rx === undefined ? undefined : number(a.rx, 0);
        let ry = a.ry === undefined ? undefined : number(a.ry, 0);
        rx ??= ry ?? 0;
        ry ??= rx;
        box = [x, y, x + w, y + h];
        if (rx === ry) {
          type = 'rect';
          shift = [x + w / 2, y + h / 2];
          extra.width = w;
          extra.height = h;
          if (rx > 0) extra.radius = Math.min(rx, w / 2, h / 2);
        } else {
          const ex = Math.min(rx, w / 2);
          const ey = Math.min(ry, h / 2);
          d = `M${x + ex} ${y}H${x + w - ex}A${ex} ${ey} 0 0 1 ${x + w} ${y + ey}V${y + h - ey}A${ex} ${ey} 0 0 1 ${x + w - ex} ${y + h}H${x + ex}A${ex} ${ey} 0 0 1 ${x} ${y + h - ey}V${y + ey}A${ex} ${ey} 0 0 1 ${x + ex} ${y}Z`;
        }
        break;
      }
      case 'circle':
      case 'ellipse': {
        const cx = number(a.cx, 0);
        const cy = number(a.cy, 0);
        const rx = el.name === 'circle' ? number(a.r, 0) : number(a.rx, 0);
        const ry = el.name === 'circle' ? rx : number(a.ry, 0);
        if (rx <= 0 || ry <= 0) return [];
        type = 'ellipse';
        shift = [cx, cy];
        box = [cx - rx, cy - ry, cx + rx, cy + ry];
        extra.width = rx * 2;
        extra.height = ry * 2;
        break;
      }
      case 'line':
        d = `M${number(a.x1, 0)} ${number(a.y1, 0)}L${number(a.x2, 0)} ${number(a.y2, 0)}`;
        break;
      default: {
        const pts = (a.points ?? '')
          .split(/[\s,]+/)
          .filter((s) => s !== '')
          .map(Number);
        if (pts.length < 4 || pts.some((p) => !Number.isFinite(p))) return [];
        const pairs: string[] = [];
        for (let i = 0; i + 1 < pts.length; i += 2) pairs.push(`${pts[i]} ${pts[i + 1]}`);
        d = `M${pairs.join('L')}${el.name === 'polygon' ? 'Z' : ''}`;
      }
    }
    if (type === 'path') {
      if (d.trim() === '') return [];
      const contours = parsePath(d);
      const b = contourBounds(contours);
      if (b === null) return [];
      box = b;
      extra.d = d;
      extra.fillRule = style.fillRule;
    } else if (shift[0] !== 0 || shift[1] !== 0) {
      m = multiply(m, translation(shift[0], shift[1]));
    }
    const fill = this.#paint(style.fill, style.fillOpacity, style, box, shift);
    const stroke = this.#paint(style.stroke, style.strokeOpacity, style, box, shift);
    if (fill === null && stroke === null) return [];
    const props: Record<string, Json> = { ...this.#common(declared), ...matrixProps(m), ...extra };
    if (fill !== null) props.fill = fill as Json;
    if (stroke !== null) {
      props.stroke = stroke as Json;
      props.strokeWidth = style.strokeWidth;
      if (style.strokeLinecap !== 'butt') props.strokeCap = style.strokeLinecap;
      if (style.strokeLinejoin !== 'miter') props.strokeJoin = style.strokeLinejoin;
      if (style.strokeMiterlimit !== 4) props.strokeMiter = style.strokeMiterlimit;
      if (style.strokeDasharray.some((v) => v > 0)) props.dash = style.strokeDasharray;
      if (style.strokeDashoffset !== 0) props.dashOffset = style.strokeDashoffset;
    }
    return [node(type, { id: this.#nodeId(el, type), ...props } as never)];
  }
}

function parseColorSafe(value: string): [number, number, number, number] {
  try {
    return parseColor(value);
  } catch {
    return [0, 0, 0, 1];
  }
}

/** The size and view box of the <svg> root. */
function viewOf(root: XmlNode): { vb: [number, number, number, number]; width: number; height: number } {
  const parts = (root.attrs.viewBox ?? '')
    .split(/[\s,]+/)
    .filter((s) => s !== '')
    .map(Number);
  const hasBox =
    parts.length === 4 && parts.every(Number.isFinite) && (parts[2] as number) > 0 && (parts[3] as number) > 0;
  const width = number(root.attrs.width, hasBox ? (parts[2] as number) : 300);
  const height = number(root.attrs.height, hasBox ? (parts[3] as number) : 150);
  const vb: [number, number, number, number] = hasBox
    ? [parts[0] as number, parts[1] as number, parts[2] as number, parts[3] as number]
    : [0, 0, width, height];
  return { vb, width, height };
}

/** Import SVG text as nodes. Throws OMNI_VECTOR_BAD_SVG when it is not an SVG document. */
export function importSvg(text: string, options: SvgOptions = {}): SvgImport {
  const root = parseXml(text);
  if (root.name !== 'svg') throw vectorError('OMNI_VECTOR_BAD_SVG', `The root element is <${root.name}>, not <svg>.`);
  const id = options.id ?? 'svg';
  const importer = new Importer(id, root);
  const { vb, width: ownWidth, height: ownHeight } = viewOf(root);
  const boxW = options.width ?? ownWidth;
  const boxH = options.height ?? ownHeight;
  const scale = Math.min(boxW / vb[2], boxH / vb[3]);
  const width = vb[2] * scale;
  const height = vb[3] * scale;
  const center = (options.origin ?? 'center') === 'center';
  const ox = center ? vb[0] + vb[2] / 2 : vb[0];
  const oy = center ? vb[1] + vb[3] / 2 : vb[1];
  const picture = node('group', {
    id,
    ...(scale !== 1 ? { scale } : {}),
    ...(ox * scale !== 0 ? { x: -ox * scale } : {}),
    ...(oy * scale !== 0 ? { y: -oy * scale } : {}),
    children: importer.rootNodes(root),
  } as never);
  return { node: picture, width, height, warnings: importer.warnings };
}
