/**
 * `omni voice` and `omni captions`. `omni voice` narrates a cue script to a WAV and writes its timings as JSON
 * beside it; `omni captions` writes SRT, VTT or ASS from that JSON, or from a
 * script it narrates in memory.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import {
  buildCaptions,
  type CaptionFormat,
  type NarrationData,
  narrate,
  type SpeechProvider,
  toAss,
  toSrt,
  toVtt,
} from '@omni/speech';
import {
  absoluteProviderSpec,
  ffmpegDecoder,
  loadNarration,
  loadProvider,
  narrateToFile,
  parseProviderSpec,
  VOICE_PROVIDER_ENV,
} from '@omni/speech/node';
import { parseCommand } from './framework/flags.ts';
import { defineCommand, type FlagSpecs, type Io, UsageError } from './framework/types.ts';

const NARRATION_FLAGS = {
  output: { type: 'string', short: 'o', value: 'file', required: true, description: 'The file to write.' },
  provider: {
    type: 'string',
    value: 'spec',
    description: `neurawaves (needs NEURAWAVES_API_KEY), fake (offline) or module:<path> (a provider module; a relative path is resolved against the working directory). Default: ${VOICE_PROVIDER_ENV}, else neurawaves.`,
  },
  voice: { type: 'string', value: 'id', description: 'Voice id (Neurawaves: from GET /api/voices).' },
  lang: { type: 'string', value: 'tag', default: 'en', description: 'BCP-47 language of the script.' },
  speed: { type: 'number', min: 0.5, max: 2, description: 'Speaking speed, 0.5 to 2 (default 1).' },
  model: { type: 'string', value: 'id', description: 'standard (default) or expressive.' },
  'no-word-timing': {
    type: 'boolean',
    description: 'Ask for audio only and find word times by transcription.',
  },
} as const satisfies FlagSpecs;

const CAPTION_FLAGS = {
  ...NARRATION_FLAGS,
  format: {
    type: 'string',
    choices: ['16:9', '9:16', '1:1', '4:5'],
    description: 'The video format the captions are for.',
  },
  karaoke: { type: 'boolean', description: 'Word-by-word timing in VTT and ASS.' },
} as const satisfies FlagSpecs;

export type SpeechArgs = {
  input: string;
  output: string;
  /** The --provider spec as given; undefined means OMNI_VOICE_PROVIDER, else neurawaves. */
  provider?: string;
  voice?: string;
  lang: string;
  speed?: number;
  model?: string;
  wordTiming: boolean;
  format?: CaptionFormat;
  karaoke: boolean;
  json: boolean;
};

function toSpeechArgs(
  command: 'voice' | 'captions',
  v: Record<string, unknown>,
  positionals: readonly string[],
  json: boolean,
): SpeechArgs {
  const output = v.output as string;
  const provider = v.provider as string | undefined;
  if (provider !== undefined) {
    try {
      // A relative module path is fine here; it is resolved against the working directory later.
      parseProviderSpec(absoluteProviderSpec(provider, '/'));
    } catch (error) {
      throw new UsageError(`--provider: ${(error as Error).message} Use neurawaves, fake or module:<path>.`, command);
    }
  }
  const ext = extname(output).toLowerCase();
  if (command === 'voice' && ext !== '.wav') throw new UsageError('omni voice writes a .wav file.', command);
  if (command === 'captions' && !['.srt', '.vtt', '.ass'].includes(ext)) {
    throw new UsageError('omni captions writes a .srt, .vtt or .ass file.', command);
  }
  const speed = v.speed as number | undefined;
  const format = v.format as CaptionFormat | undefined;
  return {
    input: positionals[0] as string,
    output,
    ...(provider === undefined ? {} : { provider }),
    ...(typeof v.voice === 'string' ? { voice: v.voice } : {}),
    lang: v.lang as string,
    ...(speed === undefined ? {} : { speed }),
    ...(typeof v.model === 'string' ? { model: v.model } : {}),
    wordTiming: v['no-word-timing'] !== true,
    ...(format === undefined ? {} : { format }),
    karaoke: v.karaoke === true,
    json,
  };
}

export function parseSpeechArgs(command: 'voice' | 'captions', args: readonly string[]): SpeechArgs {
  const parsed = parseCommand(command === 'voice' ? voiceCommand : captionsCommand, args);
  return toSpeechArgs(command, parsed.flags, parsed.args, parsed.json);
}

/** The provider of --provider, else OMNI_VOICE_PROVIDER, else Neurawaves; a module's status lines go to stderr. */
async function providerFor(a: SpeechArgs, io: Io): Promise<SpeechProvider> {
  const fromEnv = process.env[VOICE_PROVIDER_ENV];
  return loadProvider(a.provider === undefined ? undefined : absoluteProviderSpec(a.provider, io.cwd), {
    env: { [VOICE_PROVIDER_ENV]: fromEnv === undefined ? undefined : absoluteProviderSpec(fromEnv, io.cwd) },
    ...(a.voice === undefined ? {} : { voice: a.voice }),
    log: (line) => io.stderr(`${line}\n`),
  });
}

const narrateOptions = async (a: SpeechArgs, io: Io) => ({
  provider: await providerFor(a, io),
  lang: a.lang,
  ...(a.voice === undefined ? {} : { voice: a.voice }),
  ...(a.speed === undefined ? {} : { speed: a.speed }),
  ...(a.model === undefined ? {} : { model: a.model }),
  wordTiming: a.wordTiming,
});

async function voiceRun(a: SpeechArgs, io: Io): Promise<number> {
  const script = await readFile(resolve(io.cwd, a.input), 'utf8');
  const written = await narrateToFile(script, resolve(io.cwd, a.output), await narrateOptions(a, io));
  const summary = {
    wav: written.wav,
    json: written.json,
    sha256: written.sha256,
    provider: written.provider,
    duration: written.duration,
    words: written.words.length,
    cues: written.cues.length,
    marks: written.marks.length,
    requests: written.requests.length,
    timing: written.timing,
  };
  if (a.json) io.stdout(`${JSON.stringify(summary, null, 2)}\n`);
  else {
    io.stdout(
      `Narrated ${a.output} (${written.duration.toFixed(2)} s, ${summary.words} words, ${summary.cues} cues, ${summary.marks} markers, ${written.timing} timings, ${written.provider})\n  timings: ${written.json}\n`,
    );
  }
  return 0;
}

export const voiceCommand = defineCommand({
  name: 'voice',
  summary: 'Narrate a cue script to a WAV, with its word timings as JSON beside it.',
  usage: 'omni voice <script.txt> -o <file.wav> [options]',
  details:
    'Writes the WAV and its timings (<file>.json: words, cues, markers) for scenes to use. The Neurawaves provider calls the Neurawaves API (NEURAWAVES_API_KEY); --provider fake is offline.',
  args: [{ name: 'script.txt', description: 'A cue script (see `omni docs speech`).' }],
  arityMessage: 'Give exactly one input file: omni voice <file> -o <out>.',
  flags: NARRATION_FLAGS,
  examples: ['omni voice script.txt -o assets/voice.wav --provider fake'],
  run: (call) => voiceRun(toSpeechArgs('voice', call.flags, call.args, call.json), call.io),
});

async function captionsRun(a: SpeechArgs, io: Io): Promise<number> {
  const input = resolve(io.cwd, a.input);
  let n: NarrationData;
  if (extname(input).toLowerCase() === '.json') n = await loadNarration(input);
  else n = await narrate(await readFile(input, 'utf8'), { ...(await narrateOptions(a, io)), decoder: ffmpegDecoder });
  const captions = buildCaptions(n.words, { lang: n.lang, ...(a.format === undefined ? {} : { format: a.format }) });
  const ext = extname(a.output).toLowerCase();
  const words = a.karaoke ? { words: n.words } : {};
  const text = ext === '.srt' ? toSrt(captions) : ext === '.vtt' ? toVtt(captions, words) : toAss(captions, words);
  const output = resolve(io.cwd, a.output);
  await writeFile(output, text);
  if (a.json) io.stdout(`${JSON.stringify({ output, captions: captions.length, words: n.words.length }, null, 2)}\n`);
  else io.stdout(`Wrote ${a.output} (${captions.length} captions, ${n.words.length} words)\n`);
  return 0;
}

export const captionsCommand = defineCommand({
  name: 'captions',
  summary: 'Write SRT, VTT or ASS captions from a narration JSON, or from a script narrated in memory.',
  usage: 'omni captions <script.txt|narration.json> -o <file.srt|.vtt|.ass> [options]',
  args: [{ name: 'script.txt|narration.json', description: 'A narration JSON from `omni voice`, or a cue script.' }],
  arityMessage: 'Give exactly one input file: omni captions <file> -o <out>.',
  flags: CAPTION_FLAGS,
  examples: ['omni captions assets/voice.json -o out/voice.srt', 'omni captions voice.json -o out/voice.vtt --karaoke'],
  run: (call) => captionsRun(toSpeechArgs('captions', call.flags, call.args, call.json), call.io),
});
