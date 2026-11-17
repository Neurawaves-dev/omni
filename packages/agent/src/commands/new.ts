/** `omni new <kind> <name>`: a module with `index.ts`, `README.md` and a passing test, added to its registry folder. */
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { defaultRegistry } from '@omni/core';
import { agentError } from '../errors.ts';
import { shown } from '../frames.ts';
import { defineCommand } from '../framework/types.ts';
import { scaffoldFiles } from '../scaffold/kinds.ts';
import { KIND_ALIASES, KIND_SUMMARY, KINDS, type Kind, type Names, REGISTRY_DIRS } from '../scaffold/names.ts';

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const RESERVED = new Set(
  'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await async implements interface package private protected public arguments eval'.split(
    ' ',
  ),
);

/** `my-card` as `myCard`, `My Card` and `MyCard`. */
export function namesFor(name: string): Names {
  const parts = name.split('-');
  const pascal = parts.map((p) => `${p[0]?.toUpperCase() ?? ''}${p.slice(1)}`).join('');
  return {
    name,
    pascal,
    camel: `${pascal[0]?.toLowerCase() ?? ''}${pascal.slice(1)}`,
    title: parts.map((p) => `${p[0]?.toUpperCase() ?? ''}${p.slice(1)}`).join(' '),
  };
}

export function resolveKind(raw: string): Kind {
  const kind = KIND_ALIASES[raw] ?? raw;
  if (!(KINDS as readonly string[]).includes(kind)) {
    throw agentError('OMNI_AGENT_UNKNOWN_KIND', `Omni cannot scaffold "${raw}". Kinds: ${KINDS.join(', ')}.`);
  }
  return kind as Kind;
}

export function checkName(kind: Kind, name: string): Names {
  if (!NAME.test(name)) {
    throw agentError(
      'OMNI_AGENT_BAD_NAME',
      `"${name}" is not a valid name: use lower case letters, digits and hyphens, starting with a letter.`,
    );
  }
  const names = namesFor(name);
  if (RESERVED.has(names.camel)) {
    throw agentError(
      'OMNI_AGENT_BAD_NAME',
      `"${name}" would be the JavaScript keyword "${names.camel}". Pick another name.`,
    );
  }
  if (kind === 'node' && defaultRegistry.has(name)) {
    throw agentError('OMNI_AGENT_BAD_NAME', `"${name}" is already a node type. Pick another name.`);
  }
  return names;
}

export type NewResult = {
  kind: Kind;
  name: string;
  /** The module's folder. */
  dir: string;
  files: string[];
  /** The registry folder's `index.ts`, which now exports the module. */
  registry: string;
  /** What to run to see the test pass. */
  test: string;
};

const BARREL_HEAD = (kind: Kind): string =>
  `// The ${kind} registry: every module \`omni new ${kind}\` made, exported by name.\n// Import this file to load them all.\n`;

/** Write a module's files into its registry folder and add it to the folder's barrel. Refuses to overwrite without `force`. */
export async function writeModule(
  kind: Kind,
  names: Names,
  files: Readonly<Record<string, string>>,
  options: { cwd: string; dir?: string; force: boolean },
): Promise<NewResult> {
  const registryDir = resolve(options.cwd, options.dir ?? REGISTRY_DIRS[kind]);
  const dir = join(registryDir, names.name);
  const existing = Object.keys(files).filter((f) => existsSync(join(dir, f)));
  if (existing.length > 0 && !options.force) {
    throw agentError('OMNI_AGENT_EXISTS', `${shown(options.cwd, dir)} already has ${existing.join(', ')}.`);
  }
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  const barrel = join(registryDir, 'index.ts');
  const line = `export * as ${names.camel} from './${names.name}/index.ts';\n`;
  if (!existsSync(barrel)) await writeFile(barrel, `${BARREL_HEAD(kind)}${line}`);
  else if (!(await readFile(barrel, 'utf8')).includes(line)) {
    const text = await readFile(barrel, 'utf8');
    await appendFile(barrel, `${text.endsWith('\n') ? '' : '\n'}${line}`);
  }
  return {
    kind,
    name: names.name,
    dir,
    files: Object.keys(files),
    registry: barrel,
    test: `npx vitest run ${shown(options.cwd, join(dir, 'index.test.ts'))}`,
  };
}

/** Write the module and add it to the registry folder's barrel. */
export async function scaffold(
  rawKind: string,
  rawName: string,
  options: { cwd: string; dir?: string; force: boolean },
): Promise<NewResult> {
  const kind = resolveKind(rawKind);
  const names = checkName(kind, rawName);
  return writeModule(kind, names, scaffoldFiles(kind, names), options);
}

export const newCommand = defineCommand({
  name: 'new',
  summary: 'Scaffold a node type, effect, transition, check, theme, sound preset or pack, with a passing test.',
  usage: 'omni new <kind> <name> [--dir <folder>] [--force] [--json]',
  details: `Writes <folder>/<name>/index.ts, README.md and index.test.ts, and adds \`export * as <name> from './<name>/index.ts'\` to <folder>/index.ts (the registry folder). The test passes as written.\n\nKinds, and the folder each goes in by default:\n${KINDS.map((k) => `  ${k.padEnd(11)}${REGISTRY_DIRS[k].padEnd(13)}${KIND_SUMMARY[k]}`).join('\n')}\n\nNames are lower case letters, digits and hyphens.`,
  args: [
    { name: 'kind', description: `One of ${KINDS.join(', ')}.` },
    { name: 'name', description: 'The module name, for example my-card.' },
  ],
  flags: {
    dir: {
      type: 'string',
      value: 'folder',
      description: 'The registry folder to put the module in (default: by kind, under the current folder).',
    },
    force: { type: 'boolean', description: 'Overwrite the module files if they exist.' },
  },
  examples: ['omni new node my-card', 'omni new theme sunrise', 'omni new pack finance --dir packages/packs'],
  run: async ({ args, flags, io, print }) => {
    const result = await scaffold(args[0] as string, args[1] as string, {
      cwd: io.cwd,
      ...(flags.dir === undefined ? {} : { dir: flags.dir }),
      force: flags.force,
    });
    print(
      result,
      `Wrote ${result.files.map((f) => shown(io.cwd, join(result.dir, f))).join(', ')}\nRegistered in ${shown(io.cwd, result.registry)}\nTest: ${result.test}\n`,
    );
    return 0;
  },
});
