/**
 * @omni/speech/node: the Node side of speech. The Neurawaves adapter (server
 * and CLI only), choosing a provider by name (`loadProvider`, including
 * provider modules), the provider contract suite, ffmpeg decoding for MP3 and
 * Opus, and narration files (a WAV and its JSON). The pure parts stay in
 * @omni/speech.
 */
export {
  type ContractCheck,
  type ContractOptions,
  type ContractReport,
  runProviderContract,
} from './contract.ts';
export { ffmpegDecoder } from './ffmpeg-decode.ts';
export {
  loadNarration,
  narrateToFile,
  narrationJsonPath,
  narrationWav,
  type WrittenNarration,
  writeNarration,
} from './files.ts';
export {
  multipartBody,
  NEURAWAVES_BASE_URL,
  type NeurawavesOptions,
  type NeurawavesSpeechOptions,
  neurawaves,
} from './neurawaves.ts';
export {
  absoluteProviderSpec,
  type CreateProvider,
  DEFAULT_PROVIDER,
  type LoadProviderOptions,
  loadProvider,
  moduleError,
  type ProviderModuleOptions,
  type ProviderSpec,
  parseProviderSpec,
  providerProblems,
  VOICE_PROVIDER_ENV,
} from './provider-module.ts';
