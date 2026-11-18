/**
 * Bring your own model. Omni renders without a model, but everything that
 * writes (live narration and visuals, storyboards, generated themes) needs
 * one: a paid API key or a model running on your machine. A preset names the
 * endpoint and the key's environment variable; `custom` takes any
 * OpenAI-compatible URL. Keys are read from the environment you pass, never
 * from a file, and only sent to the preset's own endpoint.
 */
import { llmError } from './errors.ts';
import { anthropic } from './providers/anthropic.ts';
import { cloudflareRest } from './providers/cloudflare-rest.ts';
import { openaiCompatible } from './providers/openai-compatible.ts';
import { openrouter } from './providers/openrouter.ts';
import type { LlmProvider } from './types.ts';

export type ByokKind = 'local' | 'cloud' | 'agent';

export type ByokPreset = {
  id: string;
  label: string;
  kind: ByokKind;
  /** OpenAI-compatible base URL; absent for providers with their own adapter. */
  baseUrl?: string;
  /** The environment variable that holds the key; absent when none is needed. */
  keyEnv?: string;
  /** A provider with its own adapter in @omni/llm. */
  native?: 'anthropic' | 'openrouter' | 'cloudflare';
  note: string;
};

const p = (preset: ByokPreset): ByokPreset => Object.freeze(preset);

export const BYOK_PRESETS: Readonly<Record<string, ByokPreset>> = Object.freeze({
  ollama: p({
    id: 'ollama',
    label: 'Ollama',
    kind: 'local',
    baseUrl: 'http://127.0.0.1:11434/v1',
    note: 'Local. `ollama serve`, then `ollama pull <model>`.',
  }),
  lmstudio: p({
    id: 'lmstudio',
    label: 'LM Studio',
    kind: 'local',
    baseUrl: 'http://127.0.0.1:1234/v1',
    note: 'Local. Start the server in the Developer tab.',
  }),
  llamacpp: p({
    id: 'llamacpp',
    label: 'llama.cpp server',
    kind: 'local',
    baseUrl: 'http://127.0.0.1:8080/v1',
    note: 'Local. `llama-server -m <model.gguf>`.',
  }),
  vllm: p({
    id: 'vllm',
    label: 'vLLM',
    kind: 'local',
    baseUrl: 'http://127.0.0.1:8000/v1',
    note: 'Local or your own GPU host. `vllm serve <model>`.',
  }),
  acp: p({
    id: 'acp',
    label: 'ACP agent (any harness: Kiro, OpenCode, Claude Code adapter, ...)',
    kind: 'agent',
    baseUrl: 'http://127.0.0.1:8790/v1',
    keyEnv: 'OMNI_ACP_TOKEN',
    note: 'A coding agent as the model, with its own login and billing: `omni-acp serve -- kiro-cli acp` or `omni-acp serve -- opencode acp` (@omni/acp), or any other ACP harness command.',
  }),
  openai: p({
    id: 'openai',
    label: 'OpenAI',
    kind: 'cloud',
    baseUrl: 'https://api.openai.com/v1',
    keyEnv: 'OPENAI_API_KEY',
    note: 'Paid key.',
  }),
  anthropic: p({
    id: 'anthropic',
    label: 'Anthropic',
    kind: 'cloud',
    native: 'anthropic',
    keyEnv: 'ANTHROPIC_API_KEY',
    note: 'Paid key.',
  }),
  openrouter: p({
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'cloud',
    native: 'openrouter',
    keyEnv: 'OPENROUTER_API_KEY',
    note: 'One key for many hosted models.',
  }),
  groq: p({
    id: 'groq',
    label: 'Groq',
    kind: 'cloud',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyEnv: 'GROQ_API_KEY',
    note: 'Paid key; very high tokens per second.',
  }),
  together: p({
    id: 'together',
    label: 'Together AI',
    kind: 'cloud',
    baseUrl: 'https://api.together.xyz/v1',
    keyEnv: 'TOGETHER_API_KEY',
    note: 'Paid key; open-weight models.',
  }),
  mistral: p({
    id: 'mistral',
    label: 'Mistral',
    kind: 'cloud',
    baseUrl: 'https://api.mistral.ai/v1',
    keyEnv: 'MISTRAL_API_KEY',
    note: 'Paid key.',
  }),
  deepseek: p({
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'cloud',
    baseUrl: 'https://api.deepseek.com/v1',
    keyEnv: 'DEEPSEEK_API_KEY',
    note: 'Paid key.',
  }),
  gemini: p({
    id: 'gemini',
    label: 'Google Gemini',
    kind: 'cloud',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyEnv: 'GEMINI_API_KEY',
    note: 'Paid or free-tier key, through the OpenAI-compatible endpoint.',
  }),
  xai: p({
    id: 'xai',
    label: 'xAI',
    kind: 'cloud',
    baseUrl: 'https://api.x.ai/v1',
    keyEnv: 'XAI_API_KEY',
    note: 'Paid key.',
  }),
  cloudflare: p({
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    kind: 'cloud',
    native: 'cloudflare',
    keyEnv: 'CLOUDFLARE_API_TOKEN',
    note: 'Needs CLOUDFLARE_ACCOUNT_ID too.',
  }),
  custom: p({
    id: 'custom',
    label: 'Any OpenAI-compatible endpoint',
    kind: 'cloud',
    keyEnv: 'OMNI_MODEL_API_KEY',
    note: 'Give the base URL; the key is optional.',
  }),
});

export type ByokSpec = {
  /** A key of BYOK_PRESETS. Default "custom" when `baseUrl` is given. */
  preset?: string;
  /** Overrides the preset's URL (a remote Ollama, a gateway in front of a cloud provider...). */
  baseUrl?: string;
  /** The key itself; default: the preset's environment variable. */
  apiKey?: string;
};

export type ByokChoice = { provider: LlmProvider; preset: ByokPreset; baseUrl: string | null };

type Env = Readonly<Record<string, string | undefined>>;

const nonEmpty = (v: string | undefined) => (v === undefined || v.trim() === '' ? undefined : v.trim());

/** The provider for a preset (or a custom URL), with its key from `env` unless given. */
export function byok(spec: ByokSpec, env: Env = {}): ByokChoice {
  const name = spec.preset ?? (spec.baseUrl === undefined ? undefined : 'custom');
  const preset = name === undefined ? undefined : BYOK_PRESETS[name];
  if (preset === undefined) {
    throw llmError(
      'OMNI_LLM_NO_CREDENTIALS',
      `Unknown model preset "${String(name)}". Use one of ${Object.keys(BYOK_PRESETS).join(', ')}, or give a base URL.`,
      { details: { presets: Object.keys(BYOK_PRESETS) } },
    );
  }
  const key = nonEmpty(spec.apiKey) ?? (preset.keyEnv === undefined ? undefined : nonEmpty(env[preset.keyEnv]));
  const needKey = preset.kind === 'cloud' && preset.id !== 'custom';
  if (needKey && key === undefined) {
    throw llmError('OMNI_LLM_NO_CREDENTIALS', `The ${preset.label} preset needs a key in ${preset.keyEnv}.`, {
      details: { missing: [preset.keyEnv ?? 'key'], preset: preset.id },
    });
  }
  if (preset.native === 'anthropic') return { provider: anthropic({ apiKey: key as string }), preset, baseUrl: null };
  if (preset.native === 'openrouter') return { provider: openrouter({ apiKey: key as string }), preset, baseUrl: null };
  if (preset.native === 'cloudflare') {
    const accountId = nonEmpty(env.CLOUDFLARE_ACCOUNT_ID);
    if (accountId === undefined) {
      throw llmError('OMNI_LLM_NO_CREDENTIALS', 'The Cloudflare preset needs CLOUDFLARE_ACCOUNT_ID too.', {
        details: { missing: ['CLOUDFLARE_ACCOUNT_ID'] },
      });
    }
    return { provider: cloudflareRest({ accountId, apiToken: key as string }), preset, baseUrl: null };
  }
  const baseUrl = nonEmpty(spec.baseUrl) ?? preset.baseUrl;
  if (baseUrl === undefined) {
    throw llmError(
      'OMNI_LLM_NO_CREDENTIALS',
      'A custom model endpoint needs a base URL, for example http://127.0.0.1:11434/v1.',
      {
        details: { missing: ['baseUrl'] },
      },
    );
  }
  const local = preset.kind !== 'cloud' || /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(baseUrl);
  return {
    provider: openaiCompatible({
      baseUrl,
      id: preset.id,
      ...(key === undefined ? {} : { apiKey: key }),
      ...(local ? { prices: 'free' as const } : {}),
    }),
    preset,
    baseUrl,
  };
}

/**
 * The model the environment names: OMNI_MODEL_PRESET (or OMNI_MODEL_BASE_URL for a custom endpoint),
 * OMNI_MODEL for the model id, and the preset's key variable. Null when none is set.
 */
export function byokFromEnv(env: Env): (ByokChoice & { model: string }) | null {
  const preset = nonEmpty(env.OMNI_MODEL_PRESET);
  const baseUrl = nonEmpty(env.OMNI_MODEL_BASE_URL);
  if (preset === undefined && baseUrl === undefined) return null;
  const model = nonEmpty(env.OMNI_MODEL);
  if (model === undefined) {
    throw llmError('OMNI_LLM_NO_CREDENTIALS', 'OMNI_MODEL_PRESET is set but OMNI_MODEL (the model id) is not.', {
      details: { missing: ['OMNI_MODEL'] },
    });
  }
  return {
    ...byok({ ...(preset === undefined ? {} : { preset }), ...(baseUrl === undefined ? {} : { baseUrl }) }, env),
    model,
  };
}

/**
 * Whether a model keeps up with live narration. Speech runs at about 15 characters a second, and cue markup adds
 * about as much again, so a model needs about 30 characters (roughly 8 tokens) a second to keep pace; the factor is
 * how many times faster it writes than the voice speaks. The first sentence also waits for the first text.
 */
export function realtimeVerdict(o: { firstTextSeconds: number; charsPerSecond: number; spokenShare?: number }): {
  factor: number;
  keepsUp: boolean;
  firstMotionSeconds: number;
} {
  const spoken = o.spokenShare ?? 0.5;
  const factor = (o.charsPerSecond * spoken) / 15;
  return { factor: Math.round(factor * 10) / 10, keepsUp: factor >= 1, firstMotionSeconds: o.firstTextSeconds };
}
