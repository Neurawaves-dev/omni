/** The files of `omni new transition`: a named transition module. */
import { generated, type Names, type ScaffoldFiles, testHeader } from './names.ts';

export function transitionFiles({ name, camel, title }: Names): ScaffoldFiles {
  return {
    'index.ts': `/**
 * ${name}: ${generated('transition')} A named transition between two scenes:
 * \`${camel}(from, to, { progress })\` is the built-in \`transition\` node with
 * this look's settings, so it draws in every renderer.
 */
import type { NodeSpec } from '@omni/core';
import { type TransitionInput, transition } from '@omni/vector';

/** The look: change these, or add any option \`transition\` takes (see \`omni docs vector\`). */
export const ${camel}Options = { kind: 'wipe', angle: 30, softness: 0.15 } as const satisfies TransitionInput;

/** Show \`from\`, then \`to\`: animate \`progress\` from 0 to 1. */
export function ${camel}(from: NodeSpec, to: NodeSpec, input: TransitionInput = {}): NodeSpec {
  return transition(from, to, { ...${camel}Options, ...input });
}
`,
    'README.md': `# ${title} (transition)

${generated('transition')} Edit \`${camel}Options\` in \`index.ts\`: the kinds are crossfade, wipe, push, zoom and shape.

\`\`\`ts
import { tween } from '@omni/core';
import { ${camel} } from './index.ts';

${camel}(sceneA, sceneB, { progress: tween(0, 1, { start: 1, duration: 0.6 }) });
\`\`\`

Test: \`npx vitest run index.test.ts\` (it draws frames, so it needs the renderer and CanvasKit).
`,
    'index.test.ts': `${testHeader("import { composition, group, type NodeSpec, rect } from '@omni/core';\nimport { createFrameRenderer } from '@omni/render';")}import { ${camel}, ${camel}Options } from './index.ts';

const a = (): NodeSpec => group({ id: 'a', children: [rect({ x: 32, y: 32, width: 64, height: 64, fill: '#ef4444' })] });
const b = (): NodeSpec => group({ id: 'b', children: [rect({ x: 32, y: 32, width: 64, height: 64, fill: '#3b82f6' })] });

async function hash(children: NodeSpec[]): Promise<string> {
  const renderer = await createFrameRenderer(
    composition({ id: 'test', width: 64, height: 64, fps: 30, duration: 1, children }),
  );
  try {
    return renderer.hash(0);
  } finally {
    renderer.dispose();
  }
}

describe('${name}', () => {
  it('uses its own settings, and lets the caller override them', () => {
    expect(${camel}Options.kind).toBe('wipe');
    const spec = ${camel}(a(), b(), { progress: 0.5, angle: 90 });
    expect(spec.type).toBe('transition');
    expect(spec.props.angle).toBe(90);
    expect(spec.props.softness).toBe(${camel}Options.softness);
  });

  it('shows only the first scene at progress 0 and only the second at progress 1', async () => {
    expect(await hash([${camel}(a(), b(), { progress: 0 })])).toBe(await hash([a()]));
    expect(await hash([${camel}(a(), b(), { progress: 1 })])).toBe(await hash([b()]));
  });

  it('shows a mix in between', async () => {
    const middle = await hash([${camel}(a(), b(), { progress: 0.5 })]);
    expect(middle).not.toBe(await hash([a()]));
    expect(middle).not.toBe(await hash([b()]));
  });
});
`,
  };
}
