/** `omni init`: a starter project that renders. */
import { existsSync } from 'node:fs';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentError } from '../errors.ts';
import { defineCommand } from '../framework/types.ts';

/** The Omni packages the starter scene imports. */
const STARTER_PACKAGES = ['core', 'text', 'themes'] as const;

const SCENE = `/**
 * A starter scene: a title that arrives word by word, over a theme's backdrop,
 * with an accent bar that grows under it. Nothing names a color or a font:
 * both come from the theme, so changing \`theme: { id }\` restyles everything.
 *
 *   omni check scene.ts                 problems, before drawing anything
 *   omni inspect scene.ts --at 1        the scene tree at 1 s, as text
 *   omni stills scene.ts --at 0.5,2     PNG key frames to look at
 *   omni render scene.ts -o out/scene.mp4
 */
import { composition, rect, tween } from '@omni/core';
import { text } from '@omni/text';
import { themeBackdrop, token } from '@omni/themes';

const WIDTH = 1280;
const HEIGHT = 720;

export default composition({
  id: 'hello',
  width: WIDTH,
  height: HEIGHT,
  fps: 30,
  duration: 3,
  seed: 1,
  theme: { id: 'clay' },
  children: [
    themeBackdrop({ width: WIDTH, height: HEIGHT }),
    text({
      id: 'title',
      text: 'Hello, Omni',
      style: 'display',
      x: WIDTH / 2,
      y: HEIGHT / 2 - 40,
      width: 1000,
      align: 'center',
      kinetic: { by: 'word', from: { opacity: 0, y: 40 }, stagger: 0.25 },
      progress: tween(0, 1, { duration: 1.2 }),
    }),
    rect({
      id: 'bar',
      x: WIDTH / 2,
      y: HEIGHT / 2 + 90,
      height: 8,
      radius: 4,
      fill: token('color.accent'),
      width: tween(0, 520, { start: 0.6, duration: 0.8, easing: 'cubic-out' }),
    }),
  ],
});
`;

function readme(name: string, bin: string): string {
  return `# ${name}

An Omni project. \`scene.ts\` default-exports a composition; the commands below read it.

\`\`\`sh
omni check scene.ts                      # compile, validation, theme contrast, glyphs, layout
omni inspect scene.ts --at 1             # the scene tree at 1 s, with every value resolved
omni stills scene.ts --at 0.5,2          # PNG key frames in out/stills
omni render scene.ts -o out/scene.mp4    # the video
omni docs                                # the docs index; \`omni docs <topic>\` for one page
\`\`\`

The Omni packages in \`node_modules/@omni\` are links into the checkout that made this project. If \`omni\` is not on your PATH, run \`node ${bin} <command>\`.
`;
}

/** The folder of an installed @omni package, found from this module, or undefined. */
function packageDir(name: string): string | undefined {
  try {
    let dir = dirname(fileURLToPath(import.meta.resolve(`@omni/${name}`)));
    for (let i = 0; i < 6; i++, dir = dirname(dir)) {
      if (existsSync(join(dir, 'package.json')) && basename(dir) === name) return dir;
    }
  } catch {
    // Not resolvable from here: the project then needs its own install.
  }
  return undefined;
}

export type InitResult = { dir: string; files: string[]; linked: string[]; next: string[] };

export async function initProject(dir: string, options: { force: boolean }): Promise<InitResult> {
  const name =
    basename(dir)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'omni-project';
  const bin = fileURLToPath(new URL('../../bin/omni.ts', import.meta.url));
  const files: Record<string, string> = {
    'scene.ts': SCENE,
    'package.json': `${JSON.stringify(
      {
        name,
        private: true,
        type: 'module',
        scripts: { check: 'omni check scene.ts', render: 'omni render scene.ts -o out/scene.mp4' },
      },
      null,
      2,
    )}\n`,
    'README.md': readme(name, bin),
    '.gitignore': 'node_modules/\nout/\n.omni/\n',
  };
  const existing = Object.keys(files).filter((f) => existsSync(join(dir, f)));
  if (existing.length > 0 && !options.force) {
    throw agentError(
      'OMNI_AGENT_EXISTS',
      `${existing.join(', ')} already exist${existing.length === 1 ? 's' : ''} in ${dir}.`,
    );
  }
  await mkdir(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) await writeFile(join(dir, file), text);
  const linked: string[] = [];
  for (const pkg of STARTER_PACKAGES) {
    const target = packageDir(pkg);
    const link = join(dir, 'node_modules', '@omni', pkg);
    if (target === undefined || existsSync(link)) continue;
    await mkdir(dirname(link), { recursive: true });
    await symlink(target, link, 'dir');
    linked.push(`@omni/${pkg}`);
  }
  return {
    dir,
    files: Object.keys(files),
    linked,
    next: [`cd ${dir}`, 'omni check scene.ts', 'omni render scene.ts -o out/scene.mp4'],
  };
}

export const initCommand = defineCommand({
  name: 'init',
  summary: 'Create a starter project (scene.ts, package.json, README) that renders as it is.',
  usage: 'omni init [dir] [--force] [--json]',
  details:
    'Writes scene.ts, package.json, README.md and .gitignore into dir (default: the current folder), and links the @omni packages the scene imports from this checkout into node_modules. Refuses to overwrite files unless --force.',
  args: [
    {
      name: 'dir',
      description: 'The project folder (created if missing). Default: the current folder.',
      optional: true,
    },
  ],
  flags: {
    force: {
      type: 'boolean',
      description: 'Overwrite scene.ts, package.json, README.md and .gitignore if they exist.',
    },
  },
  examples: ['omni init my-video', 'cd my-video && omni render scene.ts -o out/scene.mp4'],
  run: async ({ args, flags, io, print }) => {
    const dir = resolve(io.cwd, args[0] ?? '.');
    const result = await initProject(dir, { force: flags.force });
    print(
      result,
      `Created ${result.files.join(', ')} in ${dir}\n${result.linked.length > 0 ? `Linked ${result.linked.join(', ')} from this checkout.\n` : ''}Next:\n${result.next.map((n) => `  ${n}`).join('\n')}\n`,
    );
    return 0;
  },
});
