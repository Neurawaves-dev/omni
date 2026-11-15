/**
 * Capability flags per provider and model, and the check that turns an
 * unsupported request into OMNI_LLM_UNSUPPORTED before anything is sent.
 * Flags come from each vendor's model pages (cited in docs/agents/llm.md).
 * A model the table does not know gets the provider's conservative default;
 * a caller who knows better overrides it with the provider's `capabilities`
 * option, so a part is never dropped silently.
 */
import { llmError } from './errors.ts';
import { type Capabilities, EFFORTS, type Effort, type LlmRequest, type MediaKind } from './types.ts';

export type CapabilityOverride =
  | Partial<Capabilities>
  | ((model: string) => Partial<Capabilities> | undefined)
  | undefined;

const ALL: readonly Effort[] = EFFORTS;
const NO_MAX: readonly Effort[] = ['minimal', 'low', 'medium', 'high', 'xhigh'];
const ANTHROPIC_EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Text in, tools and JSON schema, nothing else: the default for a model we know nothing about. */
export const TEXT_ONLY: Capabilities = Object.freeze({
  vision: false,
  audio: false,
  video: false,
  tools: true,
  jsonSchema: true,
  efforts: Object.freeze([] as Effort[]),
});

type Rule = { match: RegExp; caps: Capabilities };

/** Known models. Sources: dev.meta.ai/docs/muse-ember, /docs/reasoning, /docs/media-understanding; platform.claude.com effort and models pages. */
const RULES: readonly Rule[] = [
  {
    // Muse Ember: text, image, video, audio and PDF in; effort "minimal" to "max".
    match: /(^|\/)muse-ember(-|$)/,
    caps: { vision: true, audio: true, video: true, tools: true, jsonSchema: true, efforts: ALL },
  },
  {
    // Muse Wonder: effort up to "max".
    match: /(^|\/)muse-wonder(-|$)/,
    caps: { vision: true, audio: true, video: true, tools: true, jsonSchema: true, efforts: ALL },
  },
  {
    // Muse Spark 1.3 (standard): "max" is available; the contributor variant stops at "xhigh".
    match: /(^|\/)muse-spark-1\.3$/,
    caps: { vision: true, audio: true, video: true, tools: true, jsonSchema: true, efforts: ALL },
  },
  {
    match: /(^|\/)muse-spark-1\.[0-9](-contributor)?$/,
    caps: { vision: true, audio: true, video: true, tools: true, jsonSchema: true, efforts: NO_MAX },
  },
  {
    // Claude 5.5 family: images in, no audio or video; effort low to max, no "minimal".
    match: /(^|\/)claude-(opus|sonnet|haiku)-5[-.]5/,
    caps: { vision: true, audio: false, video: false, tools: true, jsonSchema: true, efforts: ANTHROPIC_EFFORTS },
  },
];

/** The flags for a model: the known rule if any, else `defaults`, then the caller's overrides on top. */
export function resolveCapabilities(
  model: string,
  defaults: Capabilities,
  override?: CapabilityOverride,
): Capabilities {
  const id = model.toLowerCase();
  const rule = RULES.find((r) => r.match.test(id));
  const base = rule?.caps ?? defaults;
  const extra = typeof override === 'function' ? override(model) : override;
  return extra === undefined ? base : { ...base, ...extra };
}

/** Which kinds of media a request carries. */
export function mediaKindsOf(request: { messages: readonly { role: string; content?: unknown }[] }): Set<MediaKind> {
  const kinds = new Set<MediaKind>();
  for (const m of request.messages) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const part of m.content as { type: string }[]) {
      if (part.type === 'image' || part.type === 'audio' || part.type === 'video') kinds.add(part.type);
    }
  }
  return kinds;
}

const FLAG: Record<MediaKind, keyof Pick<Capabilities, 'vision' | 'audio' | 'video'>> = {
  image: 'vision',
  audio: 'audio',
  video: 'video',
};

/**
 * Throw OMNI_LLM_UNSUPPORTED when the request needs something the model lacks:
 * image, audio or video parts, tools, a JSON schema or an effort value.
 */
export function assertSupported(
  provider: string,
  caps: Capabilities,
  request: Pick<LlmRequest, 'model' | 'tools' | 'schema' | 'effort'>,
  media: ReadonlySet<MediaKind>,
  usesTools: boolean,
): void {
  const fail = (capability: string, what: string): never => {
    throw llmError(
      'OMNI_LLM_UNSUPPORTED',
      `${provider} model "${request.model}" does not support ${what}. Nothing was sent.`,
      { details: { provider, model: request.model, capability, supported: caps } },
    );
  };
  for (const kind of media) {
    if (!caps[FLAG[kind]]) fail(kind, `${kind} input`);
  }
  if (usesTools && !caps.tools) fail('tools', 'tool calls');
  if (request.schema !== undefined && !caps.jsonSchema) fail('jsonSchema', 'a JSON schema for the output');
  if (request.effort !== undefined && !caps.efforts.includes(request.effort)) {
    fail(
      'effort',
      caps.efforts.length === 0
        ? `a reasoning effort (got "${request.effort}"; this model has no effort control)`
        : `the effort "${request.effort}" (it accepts ${caps.efforts.join(', ')})`,
    );
  }
}
