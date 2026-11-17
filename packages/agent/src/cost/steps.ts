/** The estimate of each costly step, from what the step will send or render. */
import { parseScript, planChunks, planScript, type SpeechProvider, spokenText } from '@omni/speech';
import type { Brief } from '../brief/types.ts';
import type { ChosenModel } from '../model.ts';
import { storyboardPrompt } from '../storyboard/generate.ts';
import { combine, type Estimate, estimateModel, estimateRender, estimateSpeech } from './estimate.ts';
import { readSpeeds } from './speed.ts';

/** About how long a scene runs, for guessing how many a storyboard has. */
const SECONDS_PER_SCENE = 4;
const TOKENS_PER_SCENE = 160;
const STORYBOARD_BASE_TOKENS = 300;
/** A generated theme is a JSON object of about 1,500 characters. */
export const THEME_OUTPUT_TOKENS = 1200;
/** The theme generator's system prompt, in characters (it lives in @omni/themes). */
export const THEME_PROMPT_CHARS = 2000;

/** `omni storyboard`: the prompt, schema and brief the model will read, and a scene count guessed from the duration. */
export function estimateStoryboard(brief: Brief, chosen: ChosenModel): Estimate {
  const prompt = storyboardPrompt(brief);
  const scenes = Math.ceil(brief.format.durationSeconds / SECONDS_PER_SCENE);
  const chars = prompt.system.length + prompt.user.length + JSON.stringify(prompt.schema).length;
  return combine('storyboard', {
    model: estimateModel(chosen, { chars }, STORYBOARD_BASE_TOKENS + TOKENS_PER_SCENE * scenes),
  });
}

/** `omni theme new`: the generator's prompt and schema plus the brief, or an image. */
export function estimateThemeNew(
  chosen: ChosenModel,
  input: { chars: number; schemaChars: number; images: number },
): Estimate {
  return combine('theme new', {
    model: estimateModel(
      chosen,
      { chars: THEME_PROMPT_CHARS + input.schemaChars + input.chars, images: input.images },
      THEME_OUTPUT_TOKENS,
    ),
  });
}

/** `omni voice` and `omni captions` from a script: the text pieces the provider will be sent. */
export function estimateVoice(
  script: string,
  provider: SpeechProvider,
  options: {
    kind: 'fake' | 'neurawaves' | 'module';
    lang: string;
    model: string | undefined;
    /** True for a piece of text the speech cache already holds: it is not billed. */
    isCached?: (piece: string) => boolean;
  },
): Estimate {
  const plan = planScript(parseScript(script));
  const pieces = planChunks(plan, {
    maxBytes: provider.capabilities.maxTextBytes,
    directions: provider.capabilities.directions,
    speak: (text) => spokenText(text, options.lang),
  }).map((chunk) => chunk.text);
  const cached = options.isCached === undefined ? [] : pieces.filter(options.isCached);
  const billed = options.isCached === undefined ? pieces : pieces.filter((p) => !options.isCached?.(p));
  return combine('voice', {
    speech: estimateSpeech(
      billed,
      { id: provider.id, kind: options.kind, model: options.model },
      process.env,
      cached.length,
    ),
  });
}

/** `omni render`: frames still to draw, at the speed measured in this folder. */
export function estimateRenderRange(
  cwd: string,
  frames: number,
  size: { width: number; height: number },
  workers: number,
): Estimate {
  return combine('render', { render: estimateRender(frames, size, workers, readSpeeds(cwd)) });
}
