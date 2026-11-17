/**
 * `generateTheme`: from a written brief to a valid, AA-contrast theme. The
 * model fills the theme schema through structured output; the theme checks
 * (fonts, easings, colors) run on its answer; one repair request is allowed
 * for either kind of problem; then `repairContrast` moves lightness until
 * every text pair passes. Nothing is registered and nothing is cached.
 */
import type { Cost, JsonSchema, Usage } from '@omni/llm';
import themeSchema from '../../schema/theme.schema.json' with { type: 'json' };
import { checkContrast, type LightnessChange, repairContrast } from '../contrast.ts';
import { themeError } from '../errors.ts';
import type { Theme, ThemeInput } from '../types.ts';
import { themeFontFamilies, validateTheme } from '../validate.ts';
import { type Asked, askJson, type ModelOptions, type Problem, problemsFromErrors } from './ask.ts';

export type GenerateInput = {
  /** What the theme is for and how it should feel: the audience, the topic, the mood. */
  brief: string;
  /** Force the theme id (lower case with hyphens). Default: the id the model chose. */
  id?: string;
  /** Force the display name. */
  name?: string;
};

/** What the generator changed or noticed, for the person reading the result. */
export type GenerationReport = {
  /** 1, or 2 when the model needed the repair request. */
  attempts: 1 | 2;
  /** Text pairs below AA before repair (0 when the model's palette already passed). */
  contrastFailures: number;
  /** Lightness moves `repairContrast` made. */
  contrastChanges: LightnessChange[];
  /** One plain sentence per thing that was repaired or filled in, empty when nothing was. */
  notes: string[];
  usage: Usage;
  cost: Cost;
  model: string;
  provider: string;
};

export type GeneratedTheme = { theme: Theme; report: GenerationReport };

/** The theme schema as a structured-output schema: no root `$ref`, fonts limited to the bundled families, ids in the right form. */
export function generatorSchema(): JsonSchema {
  const defs = (themeSchema as unknown as { definitions: Record<string, Record<string, unknown>> }).definitions;
  const copy = JSON.parse(JSON.stringify(defs)) as Record<string, Record<string, unknown>>;
  const fonts = themeFontFamilies();
  const families = (copy.ThemeType?.properties as Record<string, Record<string, unknown>> | undefined)?.families;
  const props = families?.properties as Record<string, Record<string, unknown>> | undefined;
  if (props !== undefined) {
    for (const role of Object.keys(props)) props[role] = { type: 'string', enum: fonts };
  }
  const root = copy.ThemeInput as Record<string, unknown>;
  const rootProps = root.properties as Record<string, Record<string, unknown>>;
  rootProps.id = { type: 'string', pattern: '^[a-z][a-z0-9]*(-[a-z0-9]+)*$', description: 'Lower case with hyphens.' };
  return { ...root, definitions: copy };
}

const SYSTEM = `You design themes for Omni, a motion and video engine. A theme is one JSON object that gives every scene its look: ten color roles, type, shape, texture, motion, and optionally a caption style and a sound palette.
Reply with only the JSON object for the schema, with no prose.
- Make the look fit the brief and be specific: do not return a neutral default. Pick a coherent personality (palette, fonts, corner style, motion feel) and keep every part consistent with it.
- Colors: bg and surface are the two grounds (surface sits slightly apart from bg). ink and muted are body text, accent, accent2, positive, caution and negative are marks and large text, grid is a faint line color. Give every role. Prefer { "oklch": [lightness 0 to 1, chroma 0 to 0.2, hue 0 to 360] }.
- Dark mode needs light text on dark grounds, and light mode the reverse. Aim for ink at least 7:1 on bg; contrast is checked and repaired afterwards, but a good start keeps your palette intact.
- Fonts come only from the allowed list in the schema. Sizes are pixels at 1080p. Easings are names from the schema, springs need positive stiffness and mass.
- The id is lower case with hyphens, and the name is a short title.`;

function briefMessage(input: GenerateInput): string {
  const lines = [`Brief: ${input.brief.trim()}`];
  if (input.id !== undefined) lines.push(`Use the id "${input.id}".`);
  if (input.name !== undefined) lines.push(`Use the name "${input.name}".`);
  return lines.join('\n');
}

/** Turn a schema-valid model answer into a theme, repair contrast, and write the report. Shared with the reference path. */
export function finishTheme(
  draft: ThemeInput,
  asked: Pick<Asked<unknown>, 'attempts' | 'usage' | 'cost' | 'model' | 'provider'>,
  notes: string[] = [],
): GeneratedTheme {
  const checked = validateTheme(draft);
  if (!checked.ok) {
    const head = checked.issues[0];
    throw themeError(
      'OMNI_THEME_GENERATE_FAILED',
      `The generated theme is invalid: ${head?.message ?? 'unknown problem'}`,
      {
        ...(head?.path === undefined ? {} : { path: head.path }),
        details: { issues: problemsFromErrors(checked.issues), attempts: asked.attempts },
      },
    );
  }
  const before = checkContrast(checked.theme);
  const repaired = repairContrast(checked.theme);
  const all = [...notes];
  if (repaired.changes.length > 0) {
    const roles = [...new Set(repaired.changes.map((c) => c.role))];
    all.push(
      `Contrast: ${before.failures.length} text pair${before.failures.length === 1 ? '' : 's'} were under WCAG AA; moved the lightness of ${roles.join(', ')} until every pair passed.`,
    );
  }
  if (asked.attempts === 2) all.push('The model needed one repair request to match the schema and the theme checks.');
  return {
    theme: repaired.theme,
    report: {
      attempts: asked.attempts,
      contrastFailures: before.failures.length,
      contrastChanges: repaired.changes,
      notes: all,
      usage: asked.usage,
      cost: asked.cost,
      model: asked.model,
      provider: asked.provider,
    },
  };
}

/**
 * Ask a model for a theme that fits a brief. Returns a theme that passes WCAG
 * AA and a short report of what was repaired. Throws OMNI_THEME_BAD_INPUT for
 * an empty brief, OMNI_THEME_GENERATE_FAILED when the answer is still invalid
 * after one repair request, and the provider's OMNI_LLM_* errors as they are.
 */
export async function generateTheme(input: GenerateInput, options: ModelOptions): Promise<GeneratedTheme> {
  if (typeof input.brief !== 'string' || input.brief.trim() === '') {
    throw themeError('OMNI_THEME_BAD_INPUT', 'The brief is empty: say what the theme is for and how it should feel.', {
      path: 'brief',
    });
  }
  const check = (value: ThemeInput): Problem[] => {
    const result = validateTheme(applyOverrides(value, input));
    return result.ok ? [] : problemsFromErrors(result.issues);
  };
  const asked = await askJson<ThemeInput>(
    options,
    {
      system: SYSTEM,
      messages: [{ role: 'user', content: briefMessage(input) }],
      schema: generatorSchema(),
      schemaName: 'omni_theme',
    },
    check,
  );
  return finishTheme(applyOverrides(asked.value, input), asked);
}

function applyOverrides(value: ThemeInput, input: GenerateInput): ThemeInput {
  return {
    ...value,
    ...(input.id === undefined ? {} : { id: input.id }),
    ...(input.name === undefined ? {} : { name: input.name }),
  };
}
