/**
 * Choosing a voice provider by name: `fake`, `neurawaves` or
 * `module:<absolute path>`. A provider module is any ES module (TypeScript
 * runs through Node's type stripping) whose default export is
 * `createProvider(options)`, returning the provider interface or a promise of
 * it. Omni checks the shape it returns and turns the module's errors into
 * OMNI_SPEECH_* errors: an error carrying a known `code` keeps it, with the
 * module's hint and details; anything else becomes OMNI_SPEECH_STREAM_FAILED.
 * A module runs with the full rights of the Node process, so load only code
 * you trust.
 */
import { existsSync, statSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isOmniError, type OmniError, type OmniErrorOptions } from '@omni/core';
import { SPEECH_ERRORS, type SpeechErrorCode, speechError } from '../src/errors.ts';
import { type FakeProviderOptions, fakeProvider } from '../src/fake/fake-provider.ts';
import type {
  ListenOptions,
  LiveTranscription,
  SpeechEvent,
  SpeechProvider,
  SpeechRequest,
  Synthesis,
  TranscribeRequest,
  Transcript,
  VoiceInfo,
  VoiceQuery,
} from '../src/provider/types.ts';
import { type NeurawavesOptions, neurawaves } from './neurawaves.ts';

/** The environment variable that names the default provider. */
export const VOICE_PROVIDER_ENV = 'OMNI_VOICE_PROVIDER';
/** The provider used when neither a spec nor OMNI_VOICE_PROVIDER is given. */
export const DEFAULT_PROVIDER = 'neurawaves';

export type ProviderSpec = { kind: 'fake' } | { kind: 'neurawaves' } | { kind: 'module'; path: string };

/** What a provider module's createProvider receives. */
export type ProviderModuleOptions = {
  /** The default voice id, when the caller chose one (`--voice`). */
  voice?: string;
  /** Prints one status line for the person running the command (for example a cost). */
  log?: (line: string) => void;
  [key: string]: unknown;
};

/** The default export of a provider module. */
export type CreateProvider = (options: ProviderModuleOptions) => SpeechProvider | Promise<SpeechProvider>;

export type LoadProviderOptions = {
  /** Default voice id, for Neurawaves and module providers. */
  voice?: string;
  /** Status lines from a module provider. Default: dropped. */
  log?: (line: string) => void;
  /** More options for the chosen provider: FakeProviderOptions, NeurawavesOptions or the module's own. */
  options?: Record<string, unknown>;
  /** Where OMNI_VOICE_PROVIDER is read when no spec is given. Default: process.env. */
  env?: Record<string, string | undefined>;
};

const SPEC_HINT = SPEECH_ERRORS.OMNI_SPEECH_BAD_PROVIDER.hint;

const badProvider = (message: string, options: OmniErrorOptions = {}): OmniError =>
  speechError('OMNI_SPEECH_BAD_PROVIDER', message, options);

/** Parse `fake`, `neurawaves` or `module:<absolute path>`. Throws OMNI_SPEECH_BAD_PROVIDER. */
export function parseProviderSpec(spec: string): ProviderSpec {
  const text = spec.trim();
  if (text === 'fake' || text === 'neurawaves') return { kind: text };
  if (text.startsWith('module:')) {
    const path = text.slice('module:'.length).trim();
    if (path === '') throw badProvider('A module provider needs a path: module:<absolute path>.');
    if (!isAbsolute(path)) {
      throw badProvider(`A module provider path must be absolute, got "${path}".`, {
        hint: `Give the full path, for example module:${resolve(path)}. The CLI resolves a relative path against the working directory.`,
      });
    }
    return { kind: 'module', path };
  }
  throw badProvider(`Unknown voice provider "${text}".`, { hint: SPEC_HINT });
}

/** The spec with a relative module path made absolute against `cwd`; other specs unchanged. */
export function absoluteProviderSpec(spec: string, cwd: string): string {
  const text = spec.trim();
  if (!text.startsWith('module:')) return text;
  const path = text.slice('module:'.length).trim();
  return path === '' || isAbsolute(path) ? text : `module:${resolve(cwd, path)}`;
}

const isFunction = (v: unknown): v is (...args: never[]) => unknown => typeof v === 'function';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** What is wrong with a value that should be a provider; empty when nothing is. */
export function providerProblems(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return ['it is not an object'];
  const p = value as Record<string, unknown>;
  const problems: string[] = [];
  if (typeof p.id !== 'string' || p.id.trim() === '') problems.push('id is not a non-empty string');
  const caps = p.capabilities as Record<string, unknown> | undefined;
  if (caps === null || typeof caps !== 'object') problems.push('capabilities is not an object');
  else {
    if (typeof caps.directions !== 'boolean') problems.push('capabilities.directions is not a boolean');
    if (!Number.isInteger(caps.maxTextBytes) || (caps.maxTextBytes as number) < 1) {
      problems.push('capabilities.maxTextBytes is not a positive integer');
    }
    const speed = caps.speed as Record<string, unknown> | undefined;
    if (
      speed === null ||
      typeof speed !== 'object' ||
      !finite(speed.min) ||
      !finite(speed.max) ||
      !(speed.min > 0 && speed.min <= 1 && speed.max >= 1)
    ) {
      problems.push('capabilities.speed is not { min, max } with 0 < min <= 1 <= max');
    }
  }
  if (!isFunction(p.stream)) problems.push('stream is not a function');
  if (!isFunction(p.synthesize)) problems.push('synthesize is not a function');
  if (p.transcribe !== undefined && !isFunction(p.transcribe)) problems.push('transcribe is not a function');
  if (p.voices !== undefined && !isFunction(p.voices)) problems.push('voices is not a function');
  if (p.listen !== undefined && !isFunction(p.listen)) problems.push('listen is not a function');
  return problems;
}

const isCode = (code: unknown): code is SpeechErrorCode =>
  typeof code === 'string' && Object.hasOwn(SPEECH_ERRORS, code);

/** A module's error as an OmniError: known codes kept, anything else OMNI_SPEECH_STREAM_FAILED. */
export function moduleError(error: unknown, provider: string, signal?: AbortSignal): unknown {
  if (isOmniError(error)) return error;
  if (signal?.aborted === true) return error;
  const e = (error ?? {}) as { code?: unknown; message?: unknown; hint?: unknown; details?: unknown };
  const message = typeof e.message === 'string' && e.message !== '' ? e.message : String(error);
  const details =
    e.details !== null && typeof e.details === 'object' && !Array.isArray(e.details)
      ? (e.details as Record<string, unknown>)
      : undefined;
  if (isCode(e.code)) {
    return speechError(e.code, message, {
      cause: error,
      ...(typeof e.hint === 'string' && e.hint !== '' ? { hint: e.hint } : {}),
      ...(details === undefined ? {} : { details }),
    });
  }
  return speechError('OMNI_SPEECH_STREAM_FAILED', `The ${provider} provider failed: ${message}`, {
    cause: error,
    hint: 'The provider module threw an error without an OMNI_SPEECH_* code. Read the cause; a module should throw errors with `code` set to one of the codes in docs/agents/errors.md.',
    details: { kind: 'module', provider, ...(typeof e.code === 'string' ? { code: e.code } : {}), ...details },
  });
}

/** The module's provider behind a checked shape, with its errors turned into OmniErrors. */
function wrapModuleProvider(raw: SpeechProvider): SpeechProvider {
  const id = raw.id;
  const capabilities = Object.freeze({
    directions: raw.capabilities.directions,
    maxTextBytes: raw.capabilities.maxTextBytes,
    speed: Object.freeze({ min: raw.capabilities.speed.min, max: raw.capabilities.speed.max }),
  });
  async function* stream(request: SpeechRequest): AsyncGenerator<SpeechEvent> {
    try {
      yield* raw.stream(request);
    } catch (error) {
      throw moduleError(error, id, request.signal);
    }
  }
  const provider: SpeechProvider = {
    id,
    capabilities,
    stream,
    synthesize: async (request: SpeechRequest): Promise<Synthesis> => {
      try {
        return await raw.synthesize(request);
      } catch (error) {
        throw moduleError(error, id, request.signal);
      }
    },
  };
  const transcribe = raw.transcribe;
  if (transcribe !== undefined) {
    provider.transcribe = async (request: TranscribeRequest): Promise<Transcript> => {
      try {
        return await transcribe.call(raw, request);
      } catch (error) {
        throw moduleError(error, id, request.signal);
      }
    };
  }
  const voices = raw.voices;
  if (voices !== undefined) {
    provider.voices = async (query?: VoiceQuery): Promise<VoiceInfo[]> => {
      try {
        return await voices.call(raw, query);
      } catch (error) {
        throw moduleError(error, id);
      }
    };
  }
  const listen = raw.listen;
  if (listen !== undefined) {
    provider.listen = (options?: ListenOptions): LiveTranscription => {
      let live: LiveTranscription;
      try {
        live = listen.call(raw, options);
      } catch (error) {
        throw moduleError(error, id, options?.signal);
      }
      const wrap = <T>(p: Promise<T>): Promise<T> =>
        p.catch((error: unknown) => {
          throw moduleError(error, id, options?.signal);
        });
      const started = wrap(live.started);
      started.catch(() => undefined);
      return {
        started,
        send: (pcm) => live.send(pcm),
        finalize: () => live.finalize(),
        ...(live.agentSpeaking === undefined
          ? {}
          : { agentSpeaking: (speaking: boolean) => live.agentSpeaking?.(speaking) }),
        on: (listener) => live.on(listener),
        nextTurn: () => wrap(live.nextTurn()),
        close: () => wrap(live.close()),
      };
    };
  }
  return provider;
}

/** Import a provider module and create its provider. */
async function loadModule(path: string, options: ProviderModuleOptions): Promise<SpeechProvider> {
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw badProvider(`There is no provider module at ${path}.`, {
      hint: 'Check the path after module:. It must name a file, for example module:/home/me/voice/src/index.ts.',
    });
  }
  let mod: Record<string, unknown>;
  try {
    mod = (await import(pathToFileURL(path).href)) as Record<string, unknown>;
  } catch (cause) {
    throw badProvider(`The provider module ${path} could not be imported: ${(cause as Error)?.message ?? cause}`, {
      cause,
    });
  }
  const create = mod.default;
  if (typeof create !== 'function') {
    throw badProvider(`The provider module ${path} has no default-exported createProvider function.`);
  }
  const name = basename(path);
  let raw: unknown;
  try {
    raw = await (create as CreateProvider)(options);
  } catch (error) {
    throw moduleError(error, name);
  }
  const problems = providerProblems(raw);
  if (problems.length > 0) {
    throw badProvider(
      `The provider module ${path} returned something that is not a provider: ${problems.join('; ')}.`,
      {
        details: { module: path, problems },
      },
    );
  }
  return wrapModuleProvider(raw as SpeechProvider);
}

/**
 * The provider a spec names: `fake`, `neurawaves` or `module:<absolute path>`.
 * Without a spec, OMNI_VOICE_PROVIDER names it, else Neurawaves.
 */
export async function loadProvider(spec?: string, options: LoadProviderOptions = {}): Promise<SpeechProvider> {
  const env = options.env ?? process.env;
  const fromEnv = env[VOICE_PROVIDER_ENV];
  const text = spec ?? (fromEnv === undefined || fromEnv.trim() === '' ? DEFAULT_PROVIDER : fromEnv);
  let parsed: ProviderSpec;
  try {
    parsed = parseProviderSpec(text);
  } catch (error) {
    if (spec === undefined && isOmniError(error)) {
      throw badProvider(`${VOICE_PROVIDER_ENV}: ${error.message}`, { hint: error.hint });
    }
    throw error;
  }
  const extra = options.options ?? {};
  if (parsed.kind === 'fake') return fakeProvider(extra as FakeProviderOptions);
  if (parsed.kind === 'neurawaves') {
    return neurawaves({
      ...(extra as NeurawavesOptions),
      ...(options.voice === undefined ? {} : { voice: options.voice }),
    });
  }
  return loadModule(parsed.path, {
    ...extra,
    ...(options.voice === undefined ? {} : { voice: options.voice }),
    ...(options.log === undefined ? {} : { log: options.log }),
  });
}
