/**
 * The files of `omni theme new`: the theme a model made, as a module in the
 * theme registry folder. `theme.json` holds the tokens (`omni theme check`
 * reads it), `index.ts` loads and registers them, and `index.test.ts` is the
 * one `omni new theme` writes.
 */
import type { Theme } from '@omni/themes';
import type { Names, ScaffoldFiles } from './names.ts';
import { themeFiles } from './theme.ts';

export type ThemeOrigin = { kind: 'brief'; text: string } | { kind: 'image'; file: string };

const oneLine = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export function generatedThemeFiles(names: Names, theme: Theme, origin: ThemeOrigin): ScaffoldFiles {
  const { name, camel, title } = names;
  const from =
    origin.kind === 'brief' ? `the brief "${oneLine(origin.text, 120)}"` : `the reference image ${origin.file}`;
  return {
    'index.ts': `/**
 * ${name}: a theme made by \`omni theme new\` from ${from.replace(/\*\//g, '* /')}.
 * The tokens are in theme.json. \`defineTheme(..., { aa: true })\` throws if any
 * text color fails WCAG AA against its ground, so a theme that loads is readable.
 * Importing this file registers it under the id "${name}".
 */
import { defineTheme, registerTheme, type ThemeInput } from '@omni/themes';
import tokens from './theme.json' with { type: 'json' };

export const ${camel}Theme = defineTheme(tokens as unknown as ThemeInput, { aa: true });

registerTheme(${camel}Theme);
`,
    'theme.json': `${JSON.stringify(theme, null, 2)}\n`,
    'README.md': `# ${title} (theme)

Made by \`omni theme new\` from ${from}. The tokens are in \`theme.json\` (the schema is \`packages/themes/schema/theme.schema.json\`; \`omni docs themes\` lists them): edit them there. Use it with \`theme: { id: '${name}' }\` after importing \`index.ts\`.

Check it: \`omni theme check theme.json\` (WCAG AA and the schema), or \`omni theme check .\` from this folder. Test: \`npx vitest run index.test.ts\`.
`,
    'index.test.ts': themeFiles(names)['index.test.ts'] as string,
  };
}
