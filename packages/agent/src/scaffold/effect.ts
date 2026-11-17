/** The files of `omni new effect`: a shader effect module. */
import { generated, type Names, type ScaffoldFiles, testHeader } from './names.ts';

export function effectFiles({ name, camel, title }: Names): ScaffoldFiles {
  return {
    'index.ts': `/**
 * ${name}: ${generated('effect')} A shader effect that mixes its content
 * toward a tint color. Importing this file registers it, which gives the node
 * types \`fx.${name}\` (applies to its children) and \`adjust.${name}\` (applies
 * to everything drawn before it in the same parent).
 */
import type { NodeSpec } from '@omni/core';
import { fx, registerEffect, type ShaderEffect } from '@omni/vector';

export const ${camel}Effect: ShaderEffect = {
  name: '${name}',
  doc: 'Mix the content toward a tint color.',
  uniforms: {
    amount: { type: 'float', default: 0.5, min: 0, max: 1, doc: '0 leaves the content alone, 1 is fully tinted.' },
    tint: { type: 'color', default: '#ff7a00' },
  },
  sksl: \`
uniform shader src;
uniform float amount;
uniform half4 tint;
half4 main(float2 xy) {
  half4 c = src.eval(xy);
  return half4(mix(c.rgb, tint.rgb * c.a, amount), c.a);
}\`,
};

registerEffect(${camel}Effect);

/** Apply the effect to children: \`${camel}({ amount: 0.8, children: [...] })\`. */
export function ${camel}(input: Parameters<typeof fx>[1] = {}): NodeSpec {
  return fx('${name}', input);
}
`,
    'README.md': `# ${title} (effect)

${generated('effect')} The SkSL in \`index.ts\` declares \`uniform shader src;\` (the content) and one \`uniform\` per entry of \`uniforms\`; each uniform becomes an animatable prop of \`fx.${name}\` and \`adjust.${name}\`. The renderer also fills \`u_frame\`, \`u_scale\` and \`u_size\` (see \`omni docs vector\`).

\`\`\`ts
import { adjust } from '@omni/vector';
import { ${camel} } from './index.ts';

${camel}({ amount: 0.6, tint: '#22d3ee', children: [/* nodes */] });
adjust('${name}', { amount: 0.3 });   // everything drawn before it in the parent
\`\`\`

Test: \`npx vitest run index.test.ts\` (it draws a frame, so it needs the renderer and CanvasKit).
`,
    'index.test.ts': `${testHeader("import { composition, evaluate, rect } from '@omni/core';\nimport { createFrameRenderer } from '@omni/render';")}import { ${camel}, ${camel}Effect } from './index.ts';

const scene = (amount: number) =>
  composition({
    id: 'test',
    width: 64,
    height: 64,
    fps: 30,
    duration: 1,
    children: [${camel}({ amount, children: [rect({ x: 32, y: 32, width: 48, height: 48, fill: '#3b82f6' })] })],
  });

async function hash(amount: number): Promise<string> {
  const renderer = await createFrameRenderer(scene(amount));
  try {
    return renderer.hash(0);
  } finally {
    renderer.dispose();
  }
}

describe('${name}', () => {
  it('defines the uniforms that become props', () => {
    expect(Object.keys(${camel}Effect.uniforms)).toEqual(['amount', 'tint']);
  });

  it('wraps its children in an effect scope', () => {
    const ops = evaluate(scene(0.5), 0).ops;
    expect(ops[0]).toMatchObject({ op: 'begin' });
    expect(ops[0]).toHaveProperty('fx');
  });

  it('draws: the tint changes the pixels, and amount 0 differs from amount 1', async () => {
    const [none, half, full] = [await hash(0), await hash(0.5), await hash(1)];
    expect(new Set([none, half, full]).size).toBe(3);
  });
});
`,
  };
}
