/**
 * A provider module for the CLI tests: the fake provider under another id,
 * printing one status line per request through the log Omni passes in.
 */
import { fakeProvider, type SpeechProvider, type SpeechRequest } from '@omni/speech';
import type { ProviderModuleOptions } from '@omni/speech/node';

export default function createProvider(options: ProviderModuleOptions): SpeechProvider {
  const fake = fakeProvider();
  let requests = 0;
  return {
    id: 'voice-module',
    capabilities: fake.capabilities,
    stream: (request: SpeechRequest) => fake.stream(request),
    synthesize: async (request: SpeechRequest) => {
      const result = await fake.synthesize(request);
      requests += 1;
      options.log?.(`voice-module: request ${requests}, voice ${request.voice ?? options.voice ?? 'none'}`);
      return result;
    },
  };
}
