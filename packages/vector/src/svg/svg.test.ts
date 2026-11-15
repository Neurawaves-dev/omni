import { composition, type NodeSpec } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { pixel, renderFrame } from '../../test/helpers.ts';
import { importSvg, matrixProps } from './import.ts';
import { parseTransform } from './transform.ts';
import { parseXml } from './xml.ts';

const SIMPLE = `<?xml version="1.0"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- a comment -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 50" width="200" height="100">
  <style>
    .warm { fill: #ff8800; stroke: #002244; stroke-width: 4 }
    #special { fill: #00ff00 }
    rect { opacity: 0.5 }
  </style>
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#ff0000"/>
      <stop offset="100%" stop-color="#0000ff" stop-opacity="0.5"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5" href="#sky"/>
    <path id="shared" d="M0 0 L10 0 L10 10 Z"/>
  </defs>
  <g id="layer" transform="translate(10 5) scale(2)" opacity="0.8">
    <rect id="r1" x="0" y="0" width="20" height="10" rx="3" fill="url(#sky)"/>
    <circle class="warm" cx="30" cy="5" r="5"/>
    <circle id="special" class="warm" cx="40" cy="5" r="2"/>
    <ellipse cx="10" cy="20" rx="8" ry="4" style="fill:red;stroke:none"/>
    <line x1="0" y1="30" x2="20" y2="30" stroke="black" stroke-dasharray="4 2"/>
    <polygon points="0,0 10,0 5,8" fill="currentColor" color="purple"/>
    <polyline points="0,0 5,5 10,0" fill="none" stroke="blue" stroke-linecap="round"/>
    <use href="#shared" x="30" y="30" fill="teal"/>
    <path d="M 0 0 h 5 v 5" fill="none" stroke="#123456" stroke-width="1.5" stroke-linejoin="round"/>
  </g>
  <g display="none"><rect width="5" height="5"/></g>
  <text x="1" y="1">hello</text>
</svg>`;

type Spec = NodeSpec & { props: Record<string, unknown> };
const find = (n: NodeSpec, id: string): Spec | undefined => {
  if (n.id === id) return n as Spec;
  for (const c of n.children) {
    const hit = find(c, id);
    if (hit !== undefined) return hit;
  }
  return undefined;
};
const walk = (n: NodeSpec, out: NodeSpec[] = []): NodeSpec[] => {
  out.push(n);
  for (const c of n.children) walk(c, out);
  return out;
};

describe('XML and transforms', () => {
  it('parses elements, attributes, text, CDATA and entities, dropping prefixes', () => {
    const root = parseXml(
      '<a:svg xmlns:a="x"><a:g id="g" xlink:href="#a" title="1 &amp; 2 &#65;"><![CDATA[<raw>]]></a:g><b/></a:svg>',
    );
    expect(root.name).toBe('svg');
    expect(root.children[0]?.attrs).toEqual({ id: 'g', href: '#a', title: '1 & 2 A' });
    expect(root.children[0]?.text).toBe('<raw>');
    expect(root.children).toHaveLength(2);
  });

  it('reports malformed documents', () => {
    for (const bad of ['', '<svg>', '<svg></g>', '<svg><!-- x </svg>', '<svg a="1></svg>']) {
      expect(() => parseXml(bad), bad).toThrowError(/SVG/);
    }
  });

  it('turns a transform list into one matrix, and a matrix into node props', () => {
    expect(parseTransform('translate(10 20) scale(2)')).toEqual([2, 0, 0, 2, 10, 20]);
    const m = parseTransform('rotate(90 10 10)');
    expect(m[0]).toBeCloseTo(0, 12);
    expect(m[1]).toBeCloseTo(1, 12);
    expect(m[4]).toBeCloseTo(20, 12);
    expect(matrixProps([2, 0, 0, 3, 5, 6])).toEqual({ x: 5, y: 6, scaleX: 2, scaleY: 3 });
    const skewed = parseTransform('skewX(20) rotate(30) scale(2 3)');
    const p = matrixProps(skewed);
    const back = [p.scaleX ?? 1, p.scaleY ?? 1, p.rotation ?? 0, p.skewX ?? 0];
    expect(back.every(Number.isFinite)).toBe(true);
  });
});

describe('importSvg', () => {
  const result = importSvg(SIMPLE, { id: 'logo' });

  it('maps the view box into a centered group at the size asked for', () => {
    expect(result.width).toBe(200);
    expect(result.height).toBe(100);
    expect(result.node.id).toBe('logo');
    expect(result.node.props).toMatchObject({ scale: 2, x: -100, y: -50 });
    const fitted = importSvg(SIMPLE, { id: 'f', width: 100, height: 100, origin: 'top-left' });
    expect(fitted.width).toBe(100);
    expect(fitted.height).toBe(50);
    expect(fitted.node.props.scale).toBeUndefined();
    expect(fitted.node.props.x).toBeUndefined();
  });

  it('imports groups with their transform and opacity, shapes with styles, and skips display:none and text', () => {
    const layer = find(result.node, 'logo.layer') as Spec;
    expect(layer.props).toMatchObject({ x: 10, y: 5, scaleX: 2, scaleY: 2, opacity: 0.8 });
    const types = walk(result.node).map((n) => n.type);
    expect(types.filter((t) => t === 'group')).toHaveLength(3); // the root, the layer and the <use>
    expect(result.warnings).toEqual(['<text> is not supported and was skipped.']);
    const r1 = find(result.node, 'logo.r1') as Spec;
    expect(r1.type).toBe('rect');
    expect(r1.props).toMatchObject({ x: 10, y: 5, width: 20, height: 10, radius: 3, opacity: 0.5 });
  });

  it('applies CSS rules by specificity, then the style attribute', () => {
    const circles = walk(result.node).filter((n) => n.type === 'ellipse');
    const warm = circles[0] as Spec;
    expect(warm.props).toMatchObject({ width: 10, height: 10, x: 30, y: 5, strokeWidth: 4 });
    expect(warm.props.fill).toEqual([1, 136 / 255, 0, 1]);
    const special = find(result.node, 'logo.special') as Spec;
    expect(special.props.fill).toEqual([0, 1, 0, 1]);
    const ellipse = circles[2] as Spec;
    expect(ellipse.props.fill).toEqual([1, 0, 0, 1]);
    expect(ellipse.props.stroke).toBeUndefined();
  });

  it('resolves gradients, with stops, stop-opacity, href chains and bounding-box units', () => {
    const r1 = find(result.node, 'logo.r1') as Spec;
    const fill = r1.props.fill as {
      type: string;
      from: number[];
      to: number[];
      stops: { offset: number; color: number[] }[];
    };
    expect(fill.type).toBe('linear');
    // objectBoundingBox x1=0..x2=1 across the rect (local coordinates are centered: -10 to 10).
    expect(fill.from).toEqual([-10, -5]);
    expect(fill.to).toEqual([10, -5]);
    expect(fill.stops).toEqual([
      { offset: 0, color: [1, 0, 0, 1] },
      { offset: 1, color: [0, 0, 1, 0.5] },
    ]);
  });

  it('handles lines, polygons, polylines, currentColor, use and stroke styles', () => {
    const paths = walk(result.node).filter((n) => n.type === 'path') as Spec[];
    const line = paths.find((p) => (p.props.d as string).startsWith('M0 30'));
    expect(line?.props).toMatchObject({ strokeWidth: 1, dash: [4, 2] });
    const polygon = paths.find(
      (p) => (p.props.d as string).endsWith('Z') && (p.props.d as string).includes('5 8'),
    ) as Spec;
    expect(polygon.props.fill).toEqual([128 / 255, 0, 128 / 255, 1]);
    const poly = paths.find((p) => p.props.strokeCap === 'round') as Spec;
    expect(poly.props.fill).toBeUndefined();
    const used = walk(result.node).find((n) => n.id?.includes('use-')) as Spec;
    expect(used.type).toBe('group');
    expect(used.props).toMatchObject({ x: 30, y: 30 });
    const stroked = paths.find((p) => p.props.strokeJoin === 'round') as Spec;
    expect(stroked.props).toMatchObject({ strokeWidth: 1.5, fillRule: 'nonzero' });
  });

  it('gives every node a unique valid id', () => {
    const ids = walk(result.node).map((n) => n.id as string);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_.:-]+$/);
  });

  it('draws the shapes where the SVG puts them', async () => {
    const svg = `<svg viewBox="0 0 100 100" width="100" height="100">
      <rect x="10" y="10" width="30" height="30" fill="#ff0000"/>
      <g transform="translate(50 50) rotate(45)"><rect x="-10" y="-10" width="20" height="20" fill="#0000ff"/></g>
      <circle cx="75" cy="25" r="10" fill="url(#g)"/>
      <defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#00ff00"/></radialGradient></defs>
    </svg>`;
    const picture = importSvg(svg, { id: 'pic', origin: 'top-left' });
    const ir = composition({ id: 's', width: 100, height: 100, fps: 10, duration: 1, children: [picture.node] });
    const r = await renderFrame(ir);
    expect(pixel(r, 25, 25)).toEqual([255, 0, 0, 255]);
    expect(pixel(r, 50, 50)).toEqual([0, 0, 255, 255]);
    // The rotated square's corner reaches up to y = 50 - 14.1.
    expect(pixel(r, 50, 38)).toEqual([0, 0, 255, 255]);
    expect(pixel(r, 41, 41)[2]).toBe(0);
    const center = pixel(r, 75, 25);
    const edge = pixel(r, 75, 17);
    expect(center[0]).toBeGreaterThan(edge[0]);
    expect(edge[1]).toBeGreaterThan(200);
  });

  it('rejects documents that are not SVG', () => {
    expect(() => importSvg('<html/>')).toThrowError(/not <svg>/);
  });
});
