/**
 * `themeFromReference`: from a reference image to a valid, AA-contrast theme.
 * A vision model describes the palette, the type mood and the motion feel in
 * a small schema; `mapLook` turns that into tokens (fonts only from the
 * bundled families); the same checks, one repair request and contrast repair
 * as the brief path then apply.
 */
import type { JsonSchema, LlmProvider, MediaPart } from '@omni/llm';
import { themeError } from '../errors.ts';
import type { ThemeInput } from '../types.ts';
import { themeFontFamilies, validateTheme } from '../validate.ts';
import { askJson, type ModelOptions, type Problem, problemsFromErrors } from './ask.ts';
import { finishTheme, type GeneratedTheme } from './brief.ts';
import {
  FEELS,
  FONT_CATEGORIES,
  mapLook,
  nearestFont,
  type ReferenceLook,
  slugify,
  TRACKINGS,
  WEIGHTS,
} from './map.ts';

/** An image by `url` (http, https or a data URL) or inline `data` (bytes or base64) with its `mime`. */
export type ReferenceImage = { url: string } | { data: Uint8Array | string; mime: string };

export type ReferenceInput = {
  image: ReferenceImage;
  /** Extra direction for the model, for example "use this for a chemistry channel". */
  note?: string;
  /** Force the theme id (lower case with hyphens). Default: made from the name the model gives the look. */
  id?: string;
  /** Force the display name. */
  name?: string;
};

const HEX = '^#[0-9a-fA-F]{6}$';
const hex = (description: string): JsonSchema => ({ type: 'string', pattern: HEX, description });
const fontLook = (description: string): JsonSchema => ({
  type: 'object',
  description,
  properties: {
    category: { type: 'string', enum: [...FONT_CATEGORIES] },
    name: { type: 'string', description: 'The typeface you recognise, if any (for example "Playfair Display").' },
    weight: { type: 'string', enum: [...WEIGHTS] },
    tracking: { type: 'string', enum: [...TRACKINGS], description: 'Letter spacing of this text.' },
  },
  required: ['category', 'weight', 'tracking'],
  additionalProperties: false,
});

/** What the vision model fills in. */
export function referenceSchema(): JsonSchema {
  return {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1, description: 'A short name for the look, two or three words.' },
      summary: { type: 'string', description: 'One sentence on the look and what it suits.' },
      palette: {
        type: 'object',
        description:
          'Colors seen in the image as #rrggbb. Give bg, ink and accent; add the others when the image shows them.',
        properties: {
          bg: hex('The main background.'),
          ink: hex('The main text or line color.'),
          accent: hex('The most prominent accent.'),
          surface: hex('A panel or card color.'),
          muted: hex('Secondary text.'),
          accent2: hex('A second accent.'),
          positive: hex('A success or positive color.'),
          caution: hex('A warning color.'),
          negative: hex('An error or negative color.'),
          grid: hex('A faint line or grid color.'),
        },
        required: ['bg', 'ink', 'accent'],
        additionalProperties: false,
      },
      type: {
        type: 'object',
        properties: {
          display: fontLook('Headlines.'),
          body: fontLook('Body text.'),
          size: { type: 'string', enum: ['compact', 'balanced', 'large'], description: 'How big the type is overall.' },
        },
        required: ['display', 'body', 'size'],
        additionalProperties: false,
      },
      shape: {
        type: 'object',
        properties: {
          corner: { type: 'string', enum: ['sharp', 'round', 'pill'] },
          stroke: { type: 'string', enum: ['thin', 'regular', 'bold'] },
          dashed: { type: 'boolean', description: 'Whether lines are dashed.' },
        },
        required: ['corner', 'stroke', 'dashed'],
        additionalProperties: false,
      },
      texture: {
        type: 'object',
        description: 'Each amount from 0 (none) to 1 (heavy).',
        properties: {
          grain: { type: 'number', minimum: 0, maximum: 1 },
          paper: { type: 'number', minimum: 0, maximum: 1 },
          scanlines: { type: 'number', minimum: 0, maximum: 1 },
        },
        required: ['grain', 'paper', 'scanlines'],
        additionalProperties: false,
      },
      motion: {
        type: 'object',
        description: 'How things would move in this look.',
        properties: {
          feel: { type: 'string', enum: [...FEELS] },
          camera: { type: 'string', enum: ['locked', 'drift', 'push'] },
        },
        required: ['feel', 'camera'],
        additionalProperties: false,
      },
    },
    required: ['name', 'summary', 'palette', 'type', 'shape', 'texture', 'motion'],
    additionalProperties: false,
  };
}

const SYSTEM = `You are a design analyst for Omni, a motion and video engine. You look at a reference image (a still, a poster, a screenshot, a video frame) and describe its visual language so it can be turned into a theme.
Reply with only the JSON object for the schema, with no prose.
- Palette: read real colors from the image as #rrggbb. bg is the dominant background, ink the main text or line color, accent the most prominent color. Give the optional roles only when the image shows them.
- Type: say what the headlines and the body text look like (serif, sans, mono or handwriting; weight; letter spacing) and name the typeface only if you recognise it.
- Shape and texture: corners, line weight, dashes, and any grain, paper or scanline texture you can see (0 for none).
- Motion: choose the feel that the look suggests (calm, brisk, bouncy, stepped, cinematic or precise) and a camera behavior.`;

function imagePart(image: ReferenceImage): MediaPart {
  return 'url' in image ? { type: 'image', url: image.url } : { type: 'image', data: image.data, mime: image.mime };
}

function checkImage(image: unknown): void {
  const problem = imageProblem(image);
  if (problem !== undefined) throw themeError('OMNI_THEME_BAD_INPUT', problem, { path: 'image' });
}

function imageProblem(image: unknown): string | undefined {
  if (typeof image !== 'object' || image === null) return 'The image must be { url } or { data, mime }.';
  const value = image as { url?: unknown; data?: unknown; mime?: unknown };
  if ('url' in value) {
    return typeof value.url === 'string' && value.url.trim() !== ''
      ? undefined
      : 'image.url must be a non-empty string.';
  }
  const hasData =
    typeof value.data === 'string' ? value.data !== '' : value.data instanceof Uint8Array && value.data.length > 0;
  if (!hasData) return 'The image has no `url` and no `data`.';
  if (typeof value.mime !== 'string' || !value.mime.startsWith('image/')) {
    return 'image.mime must be an image type such as "image/png".';
  }
  return undefined;
}

/** Throw OMNI_THEME_NO_VISION unless the model reads images. */
function requireVision(provider: LlmProvider, model: string): void {
  if (!provider.capabilities(model).vision) {
    throw themeError('OMNI_THEME_NO_VISION', `The model "${model}" on provider "${provider.id}" cannot read images.`, {
      details: { model, provider: provider.id },
    });
  }
}

/**
 * Ask a vision model to describe a reference image and map the description to
 * a theme that passes WCAG AA. Throws OMNI_THEME_NO_VISION (no call is made)
 * when the model cannot read images, OMNI_THEME_BAD_INPUT for an unreadable
 * image value, and OMNI_THEME_GENERATE_FAILED when the description is still
 * unusable after one repair request.
 */
export async function themeFromReference(input: ReferenceInput, options: ModelOptions): Promise<GeneratedTheme> {
  checkImage(input.image);
  requireVision(options.provider, options.model);
  const text = [
    'Describe the visual language of this reference image for a theme.',
    ...(input.note === undefined || input.note.trim() === '' ? [] : [`Direction: ${input.note.trim()}`]),
  ].join('\n');
  const resolve = (look: ReferenceLook): ThemeInput => {
    const name = input.name ?? look.name.trim();
    return mapLook(look, input.id ?? slugify(look.name), name === '' ? 'Reference' : name);
  };
  const check = (look: ReferenceLook): Problem[] => {
    const result = validateTheme(resolve(look));
    return result.ok ? [] : problemsFromErrors(result.issues);
  };
  const asked = await askJson<ReferenceLook>(
    options,
    {
      system: `${SYSTEM}\nBundled type families the theme can use: ${themeFontFamilies().join(', ')}; your category choice is matched to the nearest of them.`,
      messages: [{ role: 'user', content: [{ type: 'text', text }, imagePart(input.image)] }],
      schema: referenceSchema(),
      schemaName: 'omni_reference_look',
    },
    check,
  );
  const notes: string[] = [];
  for (const role of ['display', 'body'] as const) {
    const font = asked.value.type[role];
    const named = font.name?.trim();
    const used = nearestFont(font);
    if (named !== undefined && named !== '' && named.toLowerCase() !== used.toLowerCase()) {
      notes.push(`The ${role} font "${named}" is not bundled; used ${used}, the nearest ${font.category} family.`);
    }
  }
  return finishTheme(resolve(asked.value), asked, notes);
}
