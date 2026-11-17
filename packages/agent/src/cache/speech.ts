/**
 * The speech cache: a wrapper around a speech provider that stores each
 * `synthesize` result on disk and returns it again for the same request.
 * The key holds the provider, the voice, the model, the text and every other
 * option of the request, and the fingerprint of `@omni/speech` (its fake
 * provider and text handling), so a changed request or changed code is a
 * miss. A hit returns exactly the bytes and timings the provider returned.
 * Not for `module:` providers: their code cannot be fingerprinted.
 */
import { hashJson } from '@omni/core';
import type { MetaEvent, SpeechProvider, SpeechRequest, SpokenWord, Synthesis } from '@omni/speech';
import { packageFingerprint } from './fingerprint.ts';
import type { CacheStore } from './store.ts';

export type SpeechCacheStats = {
  hits: number;
  misses: number;
  /** Characters of text served from the cache instead of the provider. */
  savedCharacters: number;
};

export type CachedProvider = SpeechProvider & { readonly stats: SpeechCacheStats };

type Stored = { meta: MetaEvent; words: SpokenWord[]; durationMs?: number; charged?: number };

/** Everything in a request that changes what the provider returns (not the abort signal). */
export function speechKey(provider: SpeechProvider, request: SpeechRequest): string {
  return hashJson({
    kind: 'omni.speech.v1',
    provider: provider.id,
    speech: packageFingerprint('@omni/speech').hash,
    request: {
      text: request.text,
      voice: request.voice ?? null,
      model: request.model ?? null,
      speed: request.speed ?? null,
      lang: request.lang ?? null,
      wordTiming: request.wordTiming ?? true,
      format: request.format ?? null,
      sampleRate: request.sampleRate ?? null,
    },
  });
}

/** Wrap a provider so `synthesize` reads and writes the cache. The rest of the provider is passed through. */
export function cachedProvider(provider: SpeechProvider, store: CacheStore): CachedProvider {
  const stats: SpeechCacheStats = { hits: 0, misses: 0, savedCharacters: 0 };
  return {
    id: provider.id,
    capabilities: provider.capabilities,
    stats,
    stream: (request) => provider.stream(request),
    ...(provider.transcribe === undefined ? {} : { transcribe: provider.transcribe.bind(provider) }),
    ...(provider.voices === undefined ? {} : { voices: provider.voices.bind(provider) }),
    async synthesize(request: SpeechRequest): Promise<Synthesis> {
      const key = speechKey(provider, request);
      const index = await store.read('speech', key, 'synthesis.json');
      const audio = await store.read('speech', key, 'audio.bin');
      if (index !== undefined && audio !== undefined) {
        try {
          const stored = JSON.parse(index.toString('utf8')) as Stored;
          stats.hits++;
          stats.savedCharacters += [...request.text].length;
          return {
            meta: stored.meta,
            bytes: new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength),
            words: stored.words,
            ...(stored.durationMs === undefined ? {} : { durationMs: stored.durationMs }),
            ...(stored.charged === undefined ? {} : { charged: stored.charged }),
          };
        } catch {
          // A damaged entry is a miss: the provider is asked again and the entry is replaced below.
          await store.remove('speech', key);
        }
      }
      stats.misses++;
      const result = await provider.synthesize(request);
      const stored: Stored = {
        meta: result.meta,
        words: result.words,
        ...(result.durationMs === undefined ? {} : { durationMs: result.durationMs }),
        ...(result.charged === undefined ? {} : { charged: result.charged }),
      };
      try {
        await store.write('speech', key, { 'audio.bin': result.bytes, 'synthesis.json': JSON.stringify(stored) });
      } catch {
        // A cache that cannot be written (a full disk) never fails a narration that already succeeded.
      }
      return result;
    },
  };
}
