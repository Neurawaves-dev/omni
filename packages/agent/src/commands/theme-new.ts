/** `omni theme new`: a theme from a written brief or a reference image, made by a model and repaired to WCAG AA. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { checkContrast, type Theme } from '@omni/themes';
import { generateTheme, generatorSchema, referenceSchema, themeFromReference } from '@omni/themes/generate';
import { COST_FLAGS, previewCost } from '../cost/gate.ts';
import { estimateThemeNew } from '../cost/steps.ts';
import { agentError } from '../errors.ts';
import { shown } from '../frames.ts';
import { defineCommand, UsageError } from '../framework/types.ts';
import { chooseModel, MODEL_FLAGS } from '../model.ts';
import { generatedThemeFiles } from '../scaffold/generated-theme.ts';
import { REGISTRY_DIRS } from '../scaffold/names.ts';
import { checkName, writeModule } from './new.ts';

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function readImage(file: string, cwd: string): { data: Uint8Array; mime: string; path: string } {
  const path = resolve(cwd, file);
  const mime = MIME[extname(file).toLowerCase()];
  if (mime === undefined) {
    throw new UsageError(`--image must be a ${Object.keys(MIME).join(', ')} file, got ${file}.`, 'theme new');
  }
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw agentError('OMNI_AGENT_BAD_SOURCE', `The reference image ${file} does not exist.`);
  }
  if (statSync(path).size > MAX_IMAGE_BYTES) {
    throw new UsageError(`${file} is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB: scale it down first.`, 'theme new');
  }
  return { data: new Uint8Array(readFileSync(path)), mime, path };
}

export const themeNewCommand = defineCommand({
  name: 'theme new',
  summary: 'Make a theme from a written brief or a reference image with a model, and write it as a theme module.',
  usage: 'omni theme new (--brief "<text>" | --image <file>) [--id my-theme] [--dir themes] --provider <name> [--json]',
  details:
    'A model fills the theme schema (from a brief) or describes the palette, type and motion of an image (from a reference), through @omni/llm structured output with one repair request. Then the contrast of every text pair is repaired to WCAG AA, moving only lightness. The theme is written as <dir>/<id>/index.ts (registers it), theme.json (the tokens), README.md and index.test.ts, and exported from <dir>/index.ts, like `omni new theme`. `omni theme check <dir>/<id>` passes. An image needs a model that reads images. Calls a model, which costs money unless the provider is fake: the estimate is printed first, and above --max-usd (default 0.50) the command stops unless you pass --yes.',
  args: [],
  flags: {
    brief: { type: 'string', value: 'text', description: 'What the theme is for and how it should feel.' },
    image: { type: 'string', value: 'file', description: 'A reference image (png, jpg, webp or gif, at most 8 MB).' },
    note: { type: 'string', value: 'text', description: 'Extra direction for an image reference.' },
    id: { type: 'string', value: 'id', description: "The theme id (lower case with hyphens). Default: the model's." },
    name: { type: 'string', value: 'title', description: "The display name. Default: the model's." },
    dir: {
      type: 'string',
      value: 'folder',
      default: REGISTRY_DIRS.theme,
      description: 'The theme registry folder to write into.',
    },
    force: { type: 'boolean', description: 'Overwrite the module files if they exist.' },
    ...MODEL_FLAGS,
    ...COST_FLAGS,
  },
  examples: [
    'omni theme new --brief "warm, hand-made look for a pottery class" --provider cloudflare',
    'omni theme new --image moodboard.png --id moodboard --provider anthropic',
  ],
  run: async ({ flags, io, json, print }) => {
    if ((flags.brief === undefined) === (flags.image === undefined)) {
      throw new UsageError('Give --brief "<text>" or --image <file>, not both and not neither.', 'theme new');
    }
    if (flags.note !== undefined && flags.image === undefined) {
      throw new UsageError('--note goes with --image.', 'theme new');
    }
    if (flags.brief !== undefined && flags.brief.trim() === '') {
      throw new UsageError('--brief is empty: say what the theme is for and how it should feel.', 'theme new');
    }
    // A forced id is checked first, so a taken name stops the command before a model is paid.
    const dir = flags.dir;
    if (flags.id !== undefined) {
      const names = checkName('theme', flags.id);
      const target = join(resolve(io.cwd, dir), names.name);
      if (existsSync(target) && !flags.force) {
        throw agentError('OMNI_AGENT_EXISTS', `${shown(io.cwd, target)} already exists.`);
      }
    }
    const image = flags.image === undefined ? undefined : readImage(flags.image, io.cwd);
    const chosen = chooseModel(
      {
        provider: flags.provider,
        model: flags.model,
        effort: flags.effort,
        baseUrl: flags['base-url'],
        script: flags.script,
      },
      io.cwd,
    );
    const estimate = previewCost(
      io,
      json,
      estimateThemeNew(chosen, {
        chars: (flags.brief ?? flags.note ?? '').length,
        schemaChars: JSON.stringify(image === undefined ? generatorSchema() : referenceSchema()).length,
        images: image === undefined ? 0 : 1,
      }),
      flags,
    );
    const model = {
      provider: chosen.provider,
      model: chosen.model,
      ...(chosen.effort === undefined ? {} : { effort: chosen.effort }),
    };
    const given = {
      ...(flags.id === undefined ? {} : { id: flags.id }),
      ...(flags.name === undefined ? {} : { name: flags.name }),
    };
    const { theme, report } =
      image === undefined
        ? await generateTheme({ brief: flags.brief as string, ...given }, model)
        : await themeFromReference(
            {
              image: { data: image.data, mime: image.mime },
              ...(flags.note === undefined ? {} : { note: flags.note }),
              ...given,
            },
            model,
          );
    const names = checkName('theme', theme.id);
    const written = await writeModule(
      'theme',
      names,
      generatedThemeFiles(
        names,
        theme,
        image === undefined
          ? { kind: 'brief', text: flags.brief as string }
          : { kind: 'image', file: flags.image as string },
      ),
      { cwd: io.cwd, dir, force: flags.force },
    );
    const contrast = checkContrast(theme);
    print(
      { theme, report, written, estimate, contrast: { pass: contrast.pass, pairs: contrast.results.length } },
      themeNewText(
        theme,
        report,
        written.files.map((f) => shown(io.cwd, join(written.dir, f))),
        shown(io.cwd, written.dir),
        contrast.results.length,
      ),
    );
    return 0;
  },
});

function themeNewText(
  theme: Theme,
  report: Awaited<ReturnType<typeof generateTheme>>['report'],
  files: readonly string[],
  dir: string,
  pairs: number,
): string {
  const cost = report.cost.known ? `USD ${report.cost.usd.toFixed(4)}` : 'cost unknown';
  const lines = [
    `Wrote ${files.join(', ')}`,
    `${theme.id}: ${theme.name} (${theme.mode}), passes WCAG AA on all ${pairs} pairs`,
    ...report.notes.map((n) => `note: ${n}`),
    `usage: ${report.usage.inputTokens} input and ${report.usage.outputTokens} output tokens, ${cost} (${report.provider}, ${report.model}${report.attempts === 2 ? ', one repair request' : ''})`,
    `Check: omni theme check ${dir}`,
  ];
  return `${lines.join('\n')}\n`;
}
