/** The files of `omni new pack`: A pack module. */
import { generated, type Names, type ScaffoldFiles, testHeader } from './names.ts';

export function packFiles({ name, camel, title, pascal }: Names): ScaffoldFiles {
  return {
    'package.json': `${JSON.stringify(
      {
        name: `@omni/pack-${name}`,
        version: '0.0.0',
        private: true,
        description: `${title} pack for Omni`,
        license: 'Apache-2.0',
        type: 'module',
        sideEffects: ['./index.ts'],
        exports: { '.': './index.ts', './package.json': './package.json' },
        dependencies: { '@omni/core': 'workspace:*', '@omni/render': 'workspace:*' },
        devDependencies: { '@omni/themes': 'workspace:*', vitest: '5.1.0' },
      },
      null,
      2,
    )}\n`,
    'index.ts': `/**
 * ${name}: ${generated('pack')} A pack registers node types for one topic.
 * It never imports another pack, and it takes its look from the theme
 * (\`themedProps\`), not from colors written in the code. Importing this file
 * registers the types and adds it to the render worker modules, so parallel
 * renders load it too.
 */
import {
  defaultRegistry,
  type NodeSpec,
  type NodeTypeDef,
  type NodeTypeRegistry,
  NON_NEGATIVE,
  node,
  PAINT,
  themedProps,
  type Paint,
} from '@omni/core';
import { registerWorkerModule } from '@omni/render';

/** \`${name}.dot\`: a filled circle that takes its fill from the theme's accent. */
export const DOT: NodeTypeDef = {
  type: '${name}.dot',
  doc: 'A filled circle, diameter \`size\`, centered on its origin.',
  themeDefaults: themedProps({ fill: 'color.accent' }),
  props: {
    size: { type: NON_NEGATIVE, default: 40 },
    fill: { type: PAINT, default: '#f97316' },
  },
  emit: (ctx) => {
    const { size, fill } = ctx.props as { size: number; fill: Paint | null };
    if (fill === null) return null;
    return {
      op: 'ellipse',
      id: ctx.id,
      matrix: ctx.matrix,
      opacity: ctx.opacity,
      blend: ctx.blend,
      rect: { x: -size / 2, y: -size / 2, width: size, height: size },
      fill,
      stroke: null,
    };
  },
};

/** Register the pack's node types in \`registry\`. */
export function register${pascal}(registry: NodeTypeRegistry = defaultRegistry): void {
  if (!registry.has(DOT.type)) registry.register(DOT);
}

register${pascal}();
registerWorkerModule(import.meta.url);

/** A dot: \`${camel}Dot({ id: 'd', x: 100, y: 100, size: 60 })\`. */
export function ${camel}Dot(input: Parameters<typeof node>[1] = {}): NodeSpec {
  return node(DOT.type, input);
}
`,
    'README.md': `# @omni/pack-${name}

${generated('pack')} One node type, \`${name}.dot\`, to copy from. Add more to \`index.ts\`: each is a \`NodeTypeDef\` with a \`props\` table and an \`emit\` that returns draw ops.

- Take colors, type and shapes from the theme with \`themedProps({ prop: 'token.key' })\`; a node's own prop still wins.
- Packs never import each other. Depend on \`@omni/core\` and, for drawing hooks, \`@omni/render\`.
- Document the pack in \`docs/agents/${name}.md\` (one page, at most about 150 lines) and add its row to \`docs/agents/INDEX.md\`.

Test: \`npx vitest run index.test.ts\`. In the Omni checkout, make packs with \`omni new pack ${name} --dir packages/packs\` and run \`pnpm install\` to link it.
`,
    'index.test.ts': `${testHeader("import { composition, evaluate } from '@omni/core';\nimport '@omni/themes';")}import { ${camel}Dot, DOT } from './index.ts';

const scene = (theme?: string) =>
  composition({
    id: 'test',
    width: 200,
    height: 200,
    fps: 30,
    duration: 1,
    ...(theme === undefined ? {} : { theme: { id: theme } }),
    children: [${camel}Dot({ id: 'd', x: 100, y: 100, size: 60 })],
  });

describe('@omni/pack-${name}', () => {
  it('registers its node type', () => {
    expect(DOT.type).toBe('${name}.dot');
    const op = evaluate(scene(), 0).ops[0];
    expect(op).toMatchObject({ op: 'ellipse', id: 'd', rect: { x: -30, y: -30, width: 60, height: 60 } });
  });

  it('takes its fill from the theme, and keeps its own default without one', () => {
    const fill = (theme?: string) => (evaluate(scene(theme), 0).ops[0] as { fill: { color: number[] } }).fill.color;
    expect(fill()).not.toEqual(fill('clay'));
    expect(fill('clay')).not.toEqual(fill('terminal'));
  });
});
`,
  };
}
