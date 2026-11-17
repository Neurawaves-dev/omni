/** The MCP tools that read: omni_docs, omni_exec, omni_check, omni_inspect, omni_assets and omni_project. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { PRESET_NAMES } from '@omni/audio';
import { listPresets } from '@omni/render';
import { FONT_MANIFEST } from '@omni/text';
import { listThemes } from '@omni/themes';
import { checkScene, checkText } from '../commands/check.ts';
import { requireNode, stateAt } from '../commands/inspect.ts';
import { docsIndex, docsPage, docsTopics } from '../docs.ts';
import { inspectJson, inspectText, whyReport, whyText } from '../inspect/format.ts';
import { EXEC_LIMITS, execScene } from './exec.ts';
import { inProject } from './project.ts';
import type { Tool } from './types.ts';

const sceneProperty = {
  type: 'string',
  minLength: 1,
  description: 'A scene file inside the project: a .ts module that default-exports a composition, or a .json scene.',
} as const;

const exportProperty = {
  type: 'string',
  description: 'The named export of a TS scene to use instead of the default.',
} as const;

export const omniDocs: Tool = {
  name: 'omni_docs',
  description:
    'Read the Omni docs. No topic: the one-page index. A topic (core, render, text, speech, themes, ...): that page. An error code such as OMNI_CORE_BAD_ID: its entry and fix. api: the packages with an API reference; api/core: its signatures (long, only when needed).',
  inputSchema: {
    type: 'object',
    properties: {
      topic: {
        type: 'string',
        description:
          'A topic page name from the index, an OMNI_* error code, or api, or api/<package> such as api/core.',
      },
    },
    additionalProperties: false,
  },
  run: async (args) => {
    if (args.topic === undefined) {
      return { text: docsIndex(), data: { topic: 'index', topics: docsTopics() } };
    }
    const page = docsPage(args.topic as string);
    return { text: page.text, data: { topic: page.topic, file: page.file } };
  },
};

export const omniExec: Tool = {
  name: 'omni_exec',
  description:
    'Try a scene without saving it: run TS or JSON scene text (or a scene file) in a sandbox worker with a time and memory limit. Returns the compile errors and the check summary.',
  inputSchema: {
    type: 'object',
    properties: {
      code: { type: 'string', minLength: 1, maxLength: 200_000, description: 'The scene text. Use this or `path`.' },
      language: { type: 'string', enum: ['ts', 'json'], description: 'The language of `code`. Default ts.' },
      path: { type: 'string', minLength: 1, description: 'A scene file inside the project, instead of `code`.' },
      exportName: exportProperty,
      timeoutMs: {
        type: 'integer',
        minimum: 500,
        maximum: EXEC_LIMITS.maxTimeoutMs,
        description: `Time limit in ms (default ${EXEC_LIMITS.timeoutMs}).`,
      },
      memoryMb: {
        type: 'integer',
        minimum: EXEC_LIMITS.minMemoryMb,
        maximum: EXEC_LIMITS.maxMemoryMb,
        description: `Memory limit in MB (default ${EXEC_LIMITS.memoryMb}).`,
      },
      frames: {
        type: 'integer',
        minimum: 0,
        maximum: 60,
        description: 'Frames to run the layout check on (default 9, 0 skips it).',
      },
    },
    additionalProperties: false,
  },
  run: async (args, ctx) => {
    const result = await execScene(ctx.project, args);
    const logs = result.logs === '' ? '' : `console output:\n${result.logs}\n`;
    return { text: `${checkText(result)}${logs}`, data: { ...result } };
  },
};

export const omniCheck: Tool = {
  name: 'omni_check',
  description:
    'Check a scene file without drawing it: compile errors, IR validation, theme contrast, missing glyphs and layout problems, all collected.',
  inputSchema: {
    type: 'object',
    properties: {
      scene: sceneProperty,
      exportName: exportProperty,
      frames: {
        type: 'integer',
        minimum: 0,
        maximum: 60,
        description: 'Frames to run the layout check on (default 9, 0 skips it).',
      },
    },
    required: ['scene'],
    additionalProperties: false,
  },
  run: async (args, ctx) => {
    const result = await checkScene(inProject(ctx.project, args.scene as string), ctx.project, {
      layoutFrames: (args.frames as number | undefined) ?? 9,
      ...(args.exportName === undefined ? {} : { exportName: args.exportName as string }),
    });
    return { text: checkText(result), data: { ...result } };
  },
};

export const omniInspect: Tool = {
  name: 'omni_inspect',
  description:
    'See a scene as text at one time: the node tree with every value resolved (positions, props, layout, hidden nodes and why). With `id`, explain that node: position, layout relations, visibility and opacity chain.',
  inputSchema: {
    type: 'object',
    properties: {
      scene: sceneProperty,
      at: { type: 'number', minimum: 0, description: 'Time in seconds (default 0).' },
      id: { type: 'string', minLength: 1, description: 'A node id: explain this node instead of printing the tree.' },
      under: { type: 'string', minLength: 1, description: 'Show only this node and what is under it.' },
      depth: { type: 'integer', minimum: 0, description: 'Levels to show below the first node.' },
      children: {
        type: 'integer',
        minimum: 0,
        description: 'Children shown per node before the rest are summarized (default 8, 0 shows all).',
      },
      exportName: exportProperty,
    },
    required: ['scene'],
    additionalProperties: false,
  },
  run: async (args, ctx) => {
    const { scene, state } = await stateAt(
      inProject(ctx.project, args.scene as string),
      ctx.project,
      (args.at as number | undefined) ?? 0,
      args.exportName as string | undefined,
    );
    if (args.id !== undefined) {
      requireNode(state, args.id as string);
      const report = whyReport(state, args.id as string, scene.ir);
      return { text: whyText(report), data: { ...report } };
    }
    if (args.under !== undefined) requireNode(state, args.under as string);
    const text = inspectText(state, {
      ...(args.under === undefined ? {} : { under: args.under as string }),
      ...(args.depth === undefined ? {} : { depth: args.depth as number }),
      children: (args.children as number | undefined) ?? 8,
    });
    return { text, data: inspectJson(state) as Record<string, unknown> };
  },
};

const MEDIA = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.wav',
  '.mp3',
  '.ogg',
  '.opus',
  '.m4a',
  '.mp4',
  '.mov',
  '.webm',
  '.cube',
  '.ttf',
  '.otf',
  '.lottie',
]);
const SKIP = new Set(['node_modules', '.git', 'out', '.omni', 'dist', 'coverage']);

function walk(root: string, dir: string, depth: number, keep: (file: string) => boolean, out: string[]): void {
  if (out.length >= 200 || !existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) walk(root, path, depth - 1, keep, out);
    } else if (keep(path)) out.push(relative(root, path));
  }
}

export const omniAssets: Tool = {
  name: 'omni_assets',
  description:
    'List what you can use: themes, bundled fonts, sound presets, output formats, and the media files in the project (assets/ and its subfolders).',
  inputSchema: {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: ['all', 'themes', 'fonts', 'sounds', 'formats', 'files'],
        description: 'What to list (default all).',
      },
    },
    additionalProperties: false,
  },
  run: async (args, ctx) => {
    const kind = (args.kind as string | undefined) ?? 'all';
    const want = (name: string): boolean => kind === 'all' || kind === name;
    const data: Record<string, unknown> = {};
    const lines: string[] = [];
    if (want('themes')) {
      const themes = listThemes().map((t) => ({ id: t.id, name: t.name, mode: t.mode, description: t.description }));
      data.themes = themes;
      lines.push(`themes (${themes.length}): ${themes.map((t) => `${t.id} (${t.mode})`).join(', ')}`);
    }
    if (want('fonts')) {
      const fonts = FONT_MANIFEST.families.map((f) => ({ family: f.family, role: f.role, scripts: f.scripts }));
      data.fonts = fonts;
      lines.push(`fonts (${fonts.length}, OFL): ${fonts.map((f) => f.family).join(', ')}`);
    }
    if (want('sounds')) {
      data.sounds = [...PRESET_NAMES];
      lines.push(`sound presets: ${PRESET_NAMES.join(', ')}`);
    }
    if (want('formats')) {
      const formats = listPresets().map((p) => ({
        id: p.id,
        width: p.width,
        height: p.height,
        fps: p.fps,
        label: p.label,
      }));
      data.formats = formats;
      lines.push(`formats: ${formats.map((p) => `${p.id} (${p.width}x${p.height})`).join(', ')}`);
    }
    if (want('files')) {
      const files: string[] = [];
      walk(ctx.project, join(ctx.project, 'assets'), 3, (f) => MEDIA.has(extname(f).toLowerCase()), files);
      data.files = files;
      lines.push(files.length === 0 ? 'files: none in assets/' : `files (${files.length}): ${files.join(', ')}`);
    }
    return { text: `${lines.join('\n')}\n`, data };
  },
};

function sniff(file: string): 'ts' | 'json' | null {
  const ext = extname(file).toLowerCase();
  if (ext !== '.ts' && ext !== '.mts' && ext !== '.json') return null;
  if (statSync(file).size > 512 * 1024) return null;
  const text = readFileSync(file, 'utf8');
  if (ext === '.json')
    return text.includes('"children"') && text.includes('"fps"') && text.includes('"width"') ? 'json' : null;
  return text.includes('composition(') && text.includes('export default') ? 'ts' : null;
}

export const omniProject: Tool = {
  name: 'omni_project',
  description:
    'Describe the project: its folder and name, the scene files it has, what is in out/, and which Omni packages it links.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  run: async (_args, ctx) => {
    const root = ctx.project;
    const manifest = existsSync(join(root, 'package.json'))
      ? (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: string })
      : undefined;
    const scenes: { path: string; kind: 'ts' | 'json' }[] = [];
    const found: string[] = [];
    walk(root, root, 3, (f) => sniff(f) !== null, found);
    for (const path of found) scenes.push({ path, kind: sniff(join(root, path)) as 'ts' | 'json' });
    const out: string[] = [];
    walk(root, join(root, 'out'), 2, () => true, out);
    const omniDir = join(root, 'node_modules', '@omni');
    const packages = existsSync(omniDir) ? readdirSync(omniDir).map((name) => `@omni/${name}`) : [];
    const data = {
      root,
      name: manifest?.name ?? null,
      hasPackageJson: manifest !== undefined,
      scenes,
      outputs: out.slice(0, 50),
      packages,
    };
    const text = [
      `project ${manifest?.name ?? '(no package.json)'} at ${root}`,
      scenes.length === 0
        ? 'scenes: none found (run `omni init`, or write a .ts scene that default-exports composition(...))'
        : `scenes: ${scenes.map((s) => s.path).join(', ')}`,
      `outputs in out/: ${out.length === 0 ? 'none' : out.slice(0, 20).join(', ')}`,
      `omni packages: ${packages.length === 0 ? 'none linked (scenes cannot import @omni/* until you run `omni init` or install them)' : packages.join(', ')}`,
    ].join('\n');
    return { text: `${text}\n`, data };
  },
};
