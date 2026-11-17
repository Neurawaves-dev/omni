/** The files of `omni new node`: a node type module. */
import { generated, type Names, type ScaffoldFiles, testHeader } from './names.ts';

export function nodeFiles({ name, camel, title }: Names): ScaffoldFiles {
  return {
    'index.ts': `/**
 * ${name}: ${generated('node')} A rounded card node type: width, height,
 * radius and a fill, centered on its origin. Importing this file registers
 * the type, so \`${camel}()\` nodes (and \`{ "type": "${name}" }\` in JSON
 * scenes) evaluate and draw.
 */
import { NON_NEGATIVE, type NodeSpec, node, PAINT, type Paint, registerNodeType } from '@omni/core';

registerNodeType({
  type: '${name}',
  doc: 'A rounded card centered on its origin.',
  props: {
    width: { type: NON_NEGATIVE, default: 240 },
    height: { type: NON_NEGATIVE, default: 140 },
    radius: { type: NON_NEGATIVE, default: 16, doc: 'Corner radius, limited to half the smaller side.' },
    fill: { type: PAINT, default: '#f97316' },
  },
  emit: (ctx) => {
    const { width, height, fill } = ctx.props as { width: number; height: number; fill: Paint | null };
    if (fill === null) return null;
    const radius = Math.min(ctx.props.radius as number, width / 2, height / 2);
    return {
      op: 'rect',
      id: ctx.id,
      matrix: ctx.matrix,
      opacity: ctx.opacity,
      blend: ctx.blend,
      rect: { x: -width / 2, y: -height / 2, width, height },
      radii: [radius, radius, radius, radius],
      fill,
      stroke: null,
    };
  },
});

/** A ${name} node: \`${camel}({ id: 'card', x: 960, y: 540, width: 400, fill: '#22c55e' })\`. */
export function ${camel}(input: Parameters<typeof node>[1] = {}): NodeSpec {
  return node('${name}', input);
}
`,
    'README.md': `# ${title} (node type)

${generated('node')} Edit \`index.ts\`: the \`props\` table is the type's schema (every prop animates like a built-in's), and \`emit\` returns the draw ops for one frame.

\`\`\`ts
import { composition, tween } from '@omni/core';
import { ${camel} } from './index.ts';

export default composition({
  id: 'demo', width: 1280, height: 720, fps: 30, duration: 2,
  children: [${camel}({ id: 'card', x: 640, y: 360, width: tween(0, 400, { duration: 1 }) })],
});
\`\`\`

Test: \`npx vitest run index.test.ts\`. Import \`./index.ts\` (or the folder's \`index.ts\` one level up) before building a composition that uses the type, and render with \`--workers 1\` unless the module is registered as a render worker module.
`,
    'index.test.ts': `${testHeader("import { composition, evaluate, tween } from '@omni/core';")}import { ${camel} } from './index.ts';

const scene = (child: ReturnType<typeof ${camel}>) =>
  composition({ id: 'test', width: 400, height: 300, fps: 30, duration: 1, children: [child] });

describe('${name}', () => {
  it('draws one rounded rect centered on its origin', () => {
    const { ops } = evaluate(scene(${camel}({ id: 'c', x: 200, y: 150, width: 100, height: 60, radius: 12 })), 0);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'rect', id: 'c', rect: { x: -50, y: -30, width: 100, height: 60 }, radii: [12, 12, 12, 12] });
  });

  it('limits the radius to half the smaller side', () => {
    const { ops } = evaluate(scene(${camel}({ id: 'c', width: 100, height: 40, radius: 99 })), 0);
    expect(ops[0]).toMatchObject({ radii: [20, 20, 20, 20] });
  });

  it('animates its props like any node', () => {
    const ir = scene(${camel}({ id: 'c', width: tween(0, 200, { duration: 1, easing: 'linear' }) }));
    const at = (t: number) => (evaluate(ir, t).ops[0] as { rect: { width: number } }).rect.width;
    expect(at(0.5)).toBeCloseTo(100, 5);
    expect(at(1)).toBe(200);
  });

  it('draws nothing without a fill', () => {
    expect(evaluate(scene(${camel}({ id: 'c', fill: null })), 0).ops).toHaveLength(0);
  });
});
`,
  };
}
