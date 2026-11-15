/**
 * `omni voice` and `omni captions`, kept minimal (T19 polishes them).
 * `omni voice` narrates a cue script to a WAV and writes its timings as JSON
 * beside it; `omni captions` writes SRT, VTT or ASS from that JSON, or from a
 * script it narrates in memory.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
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

export const SPEECH_USAGE = `Speech:
  omni voice <script.txt> -o <file.wav> [voice options]
      Narrates a cue script and writes the WAV and its timings (<file>.json:
      words, cues, markers) for scenes to use.
  omni captions <script.txt|narration.json> -o <file.srt|.vtt|.ass> [--format 16:9|9:16|1:1|4:5] [--karaoke]
      Captions from a narration's JSON, or from a script narrated in memory.

Voice options:
      --provider <spec>  neurawaves (needs NEURAWAVES_API_KEY), fake (offline) or
                         module:<path> (a provider module; a relative path is resolved
                         against the working directory). Default: ${VOICE_PROVIDER_ENV}, else neurawaves
      --voice <id>       voice id (Neurawaves: from GET /api/voices)
      --lang <tag>       BCP-47 language of the script (default en)
      --speed <x>        0.5 to 2 (default 1)
      --model <id>       standard (default) or expressive
      --no-word-timing   ask for audio only and find word times by transcription
      --json             print the result as JSON
`;

export class SpeechUsageError extends Error {}

type SpeechArgs = {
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

const FORMATS: readonly CaptionFormat[] = ['16:9', '9:16', '1:1', '4:5'];

export function parseSpeechArgs(command: 'voice' | 'captions', args: readonly string[]): SpeechArgs {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        output: { type: 'string', short: 'o' },
        provider: { type: 'string' },
        voice: { type: 'string' },
        lang: { type: 'string' },
        speed: { type: 'string' },
        model: { type: 'string' },
        'no-word-timing': { type: 'boolean' },
        format: { type: 'string' },
        karaoke: { type: 'boolean' },
        json: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new SpeechUsageError((error as Error).message);
  }
  const v = parsed.values as Record<string, string | boolean | undefined>;
  if (parsed.positionals.length !== 1)
    throw new SpeechUsageError(`Give exactly one input file: omni ${command} <file> -o <out>.`);
  if (typeof v.output !== 'string') throw new SpeechUsageError('Missing -o <file>.');
  const provider = v.provider as string | undefined;
  if (provider !== undefined) {
    try {
      // A relative module path is fine here; it is resolved against the working directory later.
      parseProviderSpec(absoluteProviderSpec(provider, '/'));
    } catch (error) {
      throw new SpeechUsageError(`--provider: ${(error as Error).message} Use neurawaves, fake or module:<path>.`);
    }
  }
  let speed: number | undefined;
  if (typeof v.speed === 'string') {
    speed = Number(v.speed);
    if (!(speed >= 0.5 && speed <= 2)) throw new SpeechUsageError(`--speed must be from 0.5 to 2, got "${v.speed}".`);
  }
  const format = v.format as CaptionFormat | undefined;
  if (format !== undefined && !FORMATS.includes(format)) {
    throw new SpeechUsageError(`--format must be one of ${FORMATS.join(', ')}, got "${format}".`);
  }
  const ext = extname(v.output).toLowerCase();
  if (command === 'voice' && ext !== '.wav') throw new SpeechUsageError('omni voice writes a .wav file.');
  if (command === 'captions' && !['.srt', '.vtt', '.ass'].includes(ext)) {
    throw new SpeechUsageError('omni captions writes a .srt, .vtt or .ass file.');
  }
  return {
    input: parsed.positionals[0] as string,
    output: v.output,
    ...(provider === undefined ? {} : { provider }),
    ...(typeof v.voice === 'string' ? { voice: v.voice } : {}),
    lang: typeof v.lang === 'string' ? v.lang : 'en',
    ...(speed === undefined ? {} : { speed }),
    ...(typeof v.model === 'string' ? { model: v.model } : {}),
    wordTiming: v['no-word-timing'] !== true,
    ...(format === undefined ? {} : { format }),
    karaoke: v.karaoke === true,
    json: v.json === true,
  };
}

type Io = { stdout(text: string): void; stderr(text: string): void; cwd: string };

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

export async function voiceCommand(args: readonly string[], io: Io): Promise<number> {
  const a = parseSpeechArgs('voice', args);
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

export async function captionsCommand(args: readonly string[], io: Io): Promise<number> {
  const a = parseSpeechArgs('captions', args);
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
