/**
 * Choosing the model for the commands that call one (`omni storyboard`):
 * `--provider` names a provider, its credentials come from the environment
 * (never from a file the CLI opens), and `fake` replays a scripted JSON file
 * so tests and offline runs make no call.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  anthropic,
  BYOK_PRESETS,
  byok,
  cloudflareRest,
  EFFORTS,
  type Effort,
  type FakeScript,
  fakeLlm,
  type LlmProvider,
  meta,
  openaiCompatible,
  openrouter,
} from '@omni/llm';
import { agentError } from './errors.ts';

/** Presets from @omni/llm's BYOK table that are not one of the adapters above. */
export const MODEL_PRESETS = [
  'ollama',
  'lmstudio',
  'llamacpp',
  'vllm',
  'acp',
  'openai',
  'groq',
  'together',
  'mistral',
  'deepseek',
  'gemini',
  'xai',
] as const;
export const MODEL_PROVIDERS = [
  'cloudflare',
  'openrouter',
  'meta',
  'anthropic',
  'openai-compatible',
  'fake',
  ...MODEL_PRESETS,
] as const;
export type ModelProviderName = (typeof MODEL_PROVIDERS)[number];

export const MODEL_FLAGS = {
  provider: {
    type: 'string',
    value: 'name',
    choices: MODEL_PROVIDERS,
    description:
      'The model provider: a cloud key or a model on your machine. Keys come from the environment: cloudflare (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN), openrouter (OPENROUTER_API_KEY), meta (MODEL_API_KEY), anthropic (ANTHROPIC_API_KEY), openai (OPENAI_API_KEY), groq, together, mistral, deepseek, gemini, xai (<NAME>_API_KEY); local servers need none: ollama, lmstudio, llamacpp, vllm (--base-url to move them); acp is a coding agent served by omni-acp; openai-compatible takes --base-url and OMNI_MODEL_API_KEY; fake replays --script. Default: OMNI_MODEL_PROVIDER.',
  },
  model: {
    type: 'string',
    value: 'id',
    description:
      'The model id. Default: OMNI_MODEL, else the provider default (Muse Ember on cloudflare, openrouter and meta).',
  },
  effort: {
    type: 'string',
    value: 'level',
    choices: EFFORTS,
    description: 'Reasoning effort, for models that have the control (default: the model default).',
  },
  'base-url': { type: 'string', value: 'url', description: 'The endpoint of an openai-compatible server.' },
  script: {
    type: 'string',
    value: 'file.json',
    description: 'For --provider fake: a JSON array of scripted replies (strings, or { text } objects).',
  },
} as const;

/** What a provider flag set asks for. */
export type ModelRequest = {
  provider?: string | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  baseUrl?: string | undefined;
  script?: string | undefined;
};

export type ChosenModel = {
  provider: LlmProvider;
  /** The provider name as given to `--provider`. */
  name: ModelProviderName;
  model: string;
  /** The price-table family; the fake and local servers have none. */
  family: string;
  /** Every call costs nothing (the fake). */
  free: boolean;
  effort?: Effort;
};

const DEFAULT_MODEL: Record<ModelProviderName, string | undefined> = {
  cloudflare: 'meta/muse-ember-1.0',
  openrouter: 'meta/muse-ember',
  meta: 'muse-ember-1.0',
  anthropic: 'claude-sonnet-5-5',
  'openai-compatible': undefined,
  fake: 'fake-1',
  ...(Object.fromEntries(MODEL_PRESETS.map((p) => [p, undefined])) as Record<
    (typeof MODEL_PRESETS)[number],
    undefined
  >),
};

type Env = Readonly<Record<string, string | undefined>>;

function need(env: Env, name: string, provider: string): string {
  const value = env[name];
  if (value === undefined || value === '') {
    throw agentError('OMNI_AGENT_NO_MODEL', `--provider ${provider} needs ${name} in the environment.`);
  }
  return value;
}

/** The provider, model and price family for a request. Throws OMNI_AGENT_NO_MODEL when it cannot be built. */
export function chooseModel(request: ModelRequest, cwd: string, env: Env = process.env): ChosenModel {
  const named = request.provider ?? env.OMNI_MODEL_PROVIDER;
  if (named === undefined || named === '') {
    throw agentError(
      'OMNI_AGENT_NO_MODEL',
      `No model provider is chosen. Use --provider ${MODEL_PROVIDERS.join(', ')}.`,
    );
  }
  if (!(MODEL_PROVIDERS as readonly string[]).includes(named)) {
    throw agentError('OMNI_AGENT_NO_MODEL', `Unknown model provider "${named}". Use ${MODEL_PROVIDERS.join(', ')}.`);
  }
  const name = named as ModelProviderName;
  const model = request.model ?? env.OMNI_MODEL ?? DEFAULT_MODEL[name];
  if (model === undefined || model === '') {
    throw agentError('OMNI_AGENT_NO_MODEL', `--provider ${name} needs --model <id> (or OMNI_MODEL).`);
  }
  const effort = request.effort as Effort | undefined;
  const common = { name, model, ...(effort === undefined ? {} : { effort }) };
  switch (name) {
    case 'cloudflare': {
      const gatewayId = env.CLOUDFLARE_AI_GATEWAY;
      return {
        ...common,
        provider: cloudflareRest({
          accountId: need(env, 'CLOUDFLARE_ACCOUNT_ID', name),
          apiToken: need(env, 'CLOUDFLARE_API_TOKEN', name),
          ...(gatewayId === undefined || gatewayId === '' ? {} : { gatewayId }),
        }),
        family: 'cloudflare',
        free: false,
      };
    }
    case 'openrouter':
      return {
        ...common,
        provider: openrouter({ apiKey: need(env, 'OPENROUTER_API_KEY', name) }),
        family: 'openrouter',
        free: false,
      };
    case 'meta':
      return { ...common, provider: meta({ apiKey: need(env, 'MODEL_API_KEY', name) }), family: 'meta', free: false };
    case 'anthropic':
      return {
        ...common,
        provider: anthropic({ apiKey: need(env, 'ANTHROPIC_API_KEY', name) }),
        family: 'anthropic',
        free: false,
      };
    case 'openai-compatible': {
      const baseUrl = request.baseUrl ?? env.OMNI_MODEL_BASE_URL;
      if (baseUrl === undefined || baseUrl === '') {
        throw agentError(
          'OMNI_AGENT_NO_MODEL',
          '--provider openai-compatible needs --base-url (or OMNI_MODEL_BASE_URL).',
        );
      }
      const apiKey = env.OMNI_MODEL_API_KEY;
      return {
        ...common,
        provider: openaiCompatible({ baseUrl, ...(apiKey === undefined || apiKey === '' ? {} : { apiKey }) }),
        family: 'openai-compatible',
        free: false,
      };
    }
    case 'fake': {
      if (request.script === undefined) {
        throw agentError('OMNI_AGENT_NO_MODEL', '--provider fake needs --script <replies.json>.');
      }
      let script: FakeScript;
      try {
        const parsed: unknown = JSON.parse(readFileSync(resolve(cwd, request.script), 'utf8'));
        if (!Array.isArray(parsed)) throw new Error('the file must hold a JSON array of replies');
        script = parsed as FakeScript;
      } catch (error) {
        throw agentError(
          'OMNI_AGENT_NO_MODEL',
          `Could not read the fake script ${request.script}: ${(error as Error).message}`,
        );
      }
      return { ...common, provider: fakeLlm({ script }), family: 'fake', free: true };
    }
    default: {
      let chosen: ReturnType<typeof byok>;
      try {
        chosen = byok({ preset: name, ...(request.baseUrl === undefined ? {} : { baseUrl: request.baseUrl }) }, env);
      } catch (error) {
        throw agentError('OMNI_AGENT_NO_MODEL', (error as Error).message);
      }
      return {
        ...common,
        provider: chosen.provider,
        family: chosen.preset.id,
        free: BYOK_PRESETS[name]?.kind === 'local',
      };
    }
  }
}
