/** The files of `omni new check`: A check module. */
import { generated, type Names, type ScaffoldFiles, testHeader } from './names.ts';

export function checkFiles({ name, camel, title }: Names): ScaffoldFiles {
  return {
    'index.ts': `/**
 * ${name}: ${generated('check')} A check reads a composition and returns the
 * problems it finds, each with a code, a place and a fix hint. This one flags
 * nodes whose own opacity is a constant near 0: usually a leftover, and
 * invisible in every frame. Replace \`run\` with your own rule.
 */
import type { Composition } from '@omni/core';

export type CheckIssue = {
  code: string;
  severity: 'error' | 'warning' | 'info';
  nodeId: string;
  /** Where in the IR, for example \`nodes.card.props.opacity\`. */
  path: string;
  message: string;
  hint: string;
};

export type Check = {
  id: string;
  title: string;
  run(ir: Composition): CheckIssue[];
};

/** Opacity at or below this, as a constant, counts as invisible. */
export const MIN_OPACITY = 0.02;

export const ${camel}Check: Check = {
  id: '${name}',
  title: '${title}: no node is left nearly invisible',
  run(ir) {
    const issues: CheckIssue[] = [];
    for (const node of Object.values(ir.nodes)) {
      const opacity = node.props.opacity;
      if (typeof opacity === 'number' && opacity <= MIN_OPACITY) {
        issues.push({
          code: 'OMNI_CHECK_${name.toUpperCase().replace(/-/g, '_')}',
          severity: 'warning',
          nodeId: node.id,
          path: \`nodes.\${node.id}.props.opacity\`,
          message: \`Node "\${node.id}" has opacity \${opacity}, so it is invisible in every frame.\`,
          hint: 'Animate opacity from 0 with tween() instead, or remove the node.',
        });
      }
    }
    return issues;
  },
};
`,
    'README.md': `# ${title} (check)

${generated('check')} A check is \`run(ir) => issues\`. It must be pure: read the composition, never the clock or the network. Call it from a script or a test: \`${camel}Check.run(ir)\`.

Give every issue a \`code\`, a \`path\` into the IR and a \`hint\` that says what to change: an agent reads the hint, not your source.

Test: \`npx vitest run index.test.ts\`.
`,
    'index.test.ts': `${testHeader("import { composition, rect } from '@omni/core';")}import { ${camel}Check } from './index.ts';

const scene = (opacity: number) =>
  composition({
    id: 'test',
    width: 100,
    height: 100,
    fps: 30,
    duration: 1,
    children: [rect({ id: 'box', width: 10, height: 10, fill: '#fff', opacity })],
  });

describe('${name}', () => {
  it('flags a node whose opacity is a near-zero constant, with a place and a hint', () => {
    const [issue, ...rest] = ${camel}Check.run(scene(0));
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ severity: 'warning', nodeId: 'box', path: 'nodes.box.props.opacity' });
    expect(issue?.hint.length).toBeGreaterThan(10);
  });

  it('is quiet for a visible node', () => {
    expect(${camel}Check.run(scene(0.8))).toEqual([]);
  });

  it('gives the same answer every time', () => {
    expect(${camel}Check.run(scene(0))).toEqual(${camel}Check.run(scene(0)));
  });
});
`,
  };
}
