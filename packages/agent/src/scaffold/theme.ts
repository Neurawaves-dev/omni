/** The files of `omni new theme`: A theme module. */
import { generated, type Names, type ScaffoldFiles, testHeader } from './names.ts';

export function themeFiles({ name, camel, title }: Names): ScaffoldFiles {
  return {
    'index.ts': `/**
 * ${name}: ${generated('theme')} A theme starts from a built-in and changes
 * what you name. \`defineTheme(..., { aa: true })\` throws if any text color
 * fails WCAG AA against its ground, so a theme that loads is readable.
 * Importing this file registers it under the id "${name}".
 */
import { clay, COLOR_ROLES, type ColorRole, defineTheme, registerTheme } from '@omni/themes';

const base = clay;
const colors = Object.fromEntries(COLOR_ROLES.map((role) => [role, base.colors[role].srgb])) as Record<ColorRole, string>;

export const ${camel}Theme = defineTheme(
  {
    ...base,
    id: '${name}',
    name: '${title}',
    description: 'Clay with a teal accent.',
    colors: { ...colors, accent: '#0f766e' },
  },
  { aa: true },
);

registerTheme(${camel}Theme);
`,
    'README.md': `# ${title} (theme)

${generated('theme')} Change the colors, type, shape and motion in \`index.ts\` (the schema is \`packages/themes/schema/theme.schema.json\`; \`omni docs themes\` lists the tokens). Use it with \`theme: { id: '${name}' }\` after importing this file.

Check it: \`omni theme check ${name}\` once registered, or write the theme as JSON and run \`omni theme check theme.json\`. Test: \`npx vitest run index.test.ts\`.
`,
    'index.test.ts': `${testHeader("import { composition, evaluate, rect } from '@omni/core';\nimport { checkContrast, getTheme, token } from '@omni/themes';")}import { ${camel}Theme } from './index.ts';

describe('${name}', () => {
  it('is registered under its id', () => {
    expect(getTheme('${name}')).toBe(${camel}Theme);
  });

  it('passes WCAG AA', () => {
    expect(checkContrast(${camel}Theme).failures).toEqual([]);
  });

  it('reaches nodes through theme: { id }', () => {
    const ir = composition({
      id: 'test',
      width: 64,
      height: 64,
      fps: 30,
      duration: 1,
      theme: { id: '${name}' },
      children: [rect({ id: 'r', width: 20, height: 20, fill: token('color.accent') })],
    });
    const op = evaluate(ir, 0).ops[0] as { fill: { type: string; color: number[] } };
    expect(op.fill.type).toBe('solid');
    expect(op.fill.color[3]).toBe(1);
  });
});
`,
  };
}
