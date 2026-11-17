/**
 * `generateStoryboard`: the brief becomes scenes through structured model
 * output. The model fills scenes (intent, duration, anchors, assets); the
 * rest of the file (title, format, theme) is copied from the brief, so a
 * model cannot change what the brief decided. When the brief names no theme
 * the model also proposes three built-in ones, each with a reason.
 */
import type { JsonSchema, LlmProvider } from '@omni/llm';
import { listThemes, themeIds } from '@omni/themes';
import type { Brief } from '../brief/types.ts';
import { type Asked, askJson, type Problem } from './ask.ts';
import type { Storyboard, StoryboardScene, ThemeProposal } from './types.ts';

export const STORYBOARD_SCHEMA_ID = 'https://omni.neurawaves.dev/schema/storyboard.schema.json';

const SLUG = '^[a-z][a-z0-9]*(-[a-z0-9]+)*$';

/** A scene whose durations miss the brief's by more than this fraction is sent back for repair. */
export const DURATION_REPAIR = 0.35;
/** Beyond this fraction the storyboard keeps the scenes and adds a note. */
export const DURATION_NOTE = 0.1;

/** What the model answers with. */
type ModelReply = {
  scenes: {
    id: string;
    intent: string;
    duration: number;
    narration: string;
    anchors: StoryboardScene['anchors'];
    assets: StoryboardScene['assets'];
  }[];
  themeProposals?: ThemeProposal[];
};

/** The brief names a built-in theme. */
export function namedTheme(brief: Brief): string | undefined {
  const theme = brief.artDirection.theme;
  return typeof theme === 'string' && theme !== '' ? theme : undefined;
}

/** The JSON Schema of the model's reply: all properties required, so strict structured-output APIs take it. */
export function replySchema(needProposals: boolean): JsonSchema {
  const anchor = {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'ref', 'effect'],
    properties: {
      kind: { type: 'string', enum: ['word', 'cue', 'beat', 'marker', 'time'] },
      ref: { type: 'string', minLength: 1 },
      effect: { type: 'string', minLength: 3 },
    },
  };
  const asset = {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'name'],
    properties: {
      kind: { type: 'string', enum: ['image', 'video', 'audio', 'font', 'data', 'icon'] },
      name: { type: 'string', minLength: 2 },
    },
  };
  const scene = {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'intent', 'duration', 'narration', 'anchors', 'assets'],
    properties: {
      id: { type: 'string', pattern: SLUG },
      intent: { type: 'string', minLength: 8 },
      duration: { type: 'number', minimum: 0.5, maximum: 120 },
      narration: { type: 'string' },
      anchors: { type: 'array', minItems: 1, items: anchor },
      assets: { type: 'array', items: asset },
    },
  };
  const proposal = {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'reason'],
    properties: {
      id: { type: 'string', enum: themeIds() },
      reason: { type: 'string', minLength: 8 },
    },
  };
  return {
    type: 'object',
    additionalProperties: false,
    required: needProposals ? ['scenes', 'themeProposals'] : ['scenes'],
    properties: {
      scenes: { type: 'array', minItems: 1, maxItems: 40, items: scene },
      ...(needProposals ? { themeProposals: { type: 'array', minItems: 3, maxItems: 3, items: proposal } } : {}),
    },
  };
}

const SYSTEM = `You write storyboards for Omni, a motion and video engine. Reply with only a JSON object for the schema, with no prose.
A storyboard is the story of a brief cut into scenes. Each scene has an id (lower case with hyphens), one sentence of intent (what the viewer understands or feels), a duration in seconds, the narration spoken during it (an empty string when silent), anchors and assets.
- Cover every story beat of the brief, in order, and keep to its structure.
- The scene durations add up to the brief's duration, within 10%.
- Rhythm: something meaningful changes every 1 to 2 seconds, with no dead time longer than half a second. A scene is usually 2 to 8 seconds.
- Anchors pin visuals to spoken words (kind "word"), cue-script cues ("cue"), beats of the music ("beat"), named markers ("marker") or seconds into the scene ("time"). Prefer words and cues to seconds. Each anchor says what lands on it.
- Assets are what a scene needs besides shapes and text: images, video, audio, fonts, data or icons. List none when nothing is needed, and never invent a file path.
- Respect the brief's banned clichés and technical constraints: never plan a scene that needs one.`;

/** The brief as the model reads it: the plain layers, without the editor schema link. */
function briefText(brief: Brief): string {
  const { $schema: _schema, ...rest } = brief;
  return JSON.stringify(rest, null, 2);
}

export type StoryboardPrompt = {
  system: string;
  user: string;
  schema: JsonSchema;
  /** The model must propose three themes. */
  needProposals: boolean;
};

/** The system prompt, user message and reply schema for a brief. Exposed so the cost preview counts the same text it sends. */
export function storyboardPrompt(brief: Brief): StoryboardPrompt {
  const named = namedTheme(brief);
  const lines = [`Brief:\n${briefText(brief)}`];
  if (named === undefined) {
    lines.push(
      'The brief names no theme. Propose exactly three different built-in themes that fit it, each with a one-line reason (themeProposals). Themes:',
      ...listThemes().map((t) => `- ${t.id} (${t.mode}): ${t.description.replace(/\s+/g, ' ').trim()}`),
    );
  } else lines.push(`The theme is fixed: ${named}. Do not propose themes.`);
  return {
    system: SYSTEM,
    user: lines.join('\n'),
    schema: replySchema(named === undefined),
    needProposals: named === undefined,
  };
}

const round = (n: number): number => Math.round(n * 100) / 100;

/** Problems of a schema-valid reply that the schema cannot say. */
export function replyProblems(reply: ModelReply, target: number, needProposals: boolean): Problem[] {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  for (const [i, scene] of reply.scenes.entries()) {
    if (seen.has(scene.id)) {
      problems.push({ path: `$.scenes[${i}].id`, message: `"${scene.id}" is used twice; scene ids must be unique.` });
    }
    seen.add(scene.id);
  }
  if (needProposals) {
    const ids = new Set<string>();
    for (const [i, p] of (reply.themeProposals ?? []).entries()) {
      if (ids.has(p.id)) {
        problems.push({
          path: `$.themeProposals[${i}].id`,
          message: `"${p.id}" is proposed twice; propose three different themes.`,
        });
      }
      ids.add(p.id);
    }
  }
  const total = reply.scenes.reduce((a, s) => a + s.duration, 0);
  if (Math.abs(total - target) > target * DURATION_REPAIR) {
    problems.push({
      path: '$.scenes',
      message: `the durations add up to ${round(total)} s, but the brief asks for ${target} s (within 10%).`,
    });
  }
  return problems;
}

export type GeneratedStoryboard = {
  storyboard: Storyboard;
  asked: Pick<Asked<unknown>, 'attempts' | 'usage' | 'cost' | 'model' | 'provider'>;
};

export type GenerateOptions = {
  provider: LlmProvider;
  model: string;
  effort?: Parameters<typeof askJson>[1]['effort'];
  /** The brief file name, written into the storyboard. */
  briefFile: string;
};

/** Ask the model for scenes and build the storyboard from the brief and the reply. */
export async function generateStoryboard(brief: Brief, options: GenerateOptions): Promise<GeneratedStoryboard> {
  const prompt = storyboardPrompt(brief);
  const target = brief.format.durationSeconds;
  const asked = await askJson<ModelReply>(
    options.provider,
    {
      model: options.model,
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
      schema: prompt.schema,
      schemaName: 'omni_storyboard',
      effort: options.effort,
    },
    (reply) => replyProblems(reply, target, prompt.needProposals),
  );
  const reply = asked.value;
  const total = reply.scenes.reduce((a, s) => a + s.duration, 0);
  const notes: string[] = [];
  if (Math.abs(total - target) > target * DURATION_NOTE) {
    notes.push(`The scene durations add up to ${round(total)} s; the brief asks for ${target} s.`);
  }
  if (asked.attempts === 2) notes.push('The model needed one repair request to match the schema and the checks.');
  const named = namedTheme(brief);
  const { fps } = brief.format;
  const storyboard: Storyboard = {
    $schema: STORYBOARD_SCHEMA_ID,
    version: 1,
    title: brief.title,
    brief: options.briefFile,
    format: { aspect: brief.format.aspect, durationSeconds: target, ...(fps === undefined ? {} : { fps }) },
    ...(named === undefined ? {} : { theme: named }),
    ...(named === undefined && reply.themeProposals !== undefined ? { themeProposals: reply.themeProposals } : {}),
    scenes: reply.scenes.map(({ narration, ...scene }) => ({
      ...scene,
      ...(narration.trim() === '' ? {} : { narration }),
    })),
    ...(notes.length === 0 ? {} : { notes }),
  };
  return { storyboard, asked };
}
