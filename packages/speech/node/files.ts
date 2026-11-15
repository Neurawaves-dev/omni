/**
 * Narration files: a narration is written as a WAV (16-bit with seeded
 * dither, so the bytes repeat) and a JSON file beside it with the same name,
 * holding the script, words, cues and markers and the WAV's SHA-256. Scenes
 * read the JSON and play the WAV as a voice clip.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeWav } from '@omni/audio';
import { speechError } from '../src/errors.ts';
import { type NarrateOptions, narrate } from '../src/narrate/narrate.ts';
import { type NarrationData, type NarrationResult, narrationData, parseNarrationData } from '../src/narrate/result.ts';
import type { Script } from '../src/script/ast.ts';
import { ffmpegDecoder } from './ffmpeg-decode.ts';

/** The JSON path beside a narration WAV: "voice.wav" gives "voice.json". */
export function narrationJsonPath(wavPath: string): string {
  const ext = extname(wavPath);
  return `${ext === '' ? wavPath : wavPath.slice(0, -ext.length)}.json`;
}

/** The WAV bytes of a narration: 16-bit PCM with seeded dither. */
export function narrationWav(result: NarrationResult): Uint8Array {
  return encodeWav(result.audio, { format: 's16', seed: 7 });
}

export type WrittenNarration = NarrationData & { sha256: string; wav: string; json: string };

/** Write a narration's WAV and its JSON beside it. */
export async function writeNarration(result: NarrationResult, wavPath: string): Promise<WrittenNarration> {
  const wav = resolve(wavPath);
  const json = narrationJsonPath(wav);
  const bytes = narrationWav(result);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const data: NarrationData = { ...narrationData(result), sha256 };
  await mkdir(dirname(wav), { recursive: true });
  await writeFile(wav, bytes);
  await writeFile(json, `${JSON.stringify(data, null, 2)}\n`);
  return { ...data, sha256, wav, json };
}

/** Read narration JSON written by writeNarration (or `omni voice`). */
export async function loadNarration(path: string | URL): Promise<NarrationData> {
  const file = typeof path === 'string' ? path : fileURLToPath(path);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (cause) {
    throw speechError('OMNI_SPEECH_BAD_NARRATION', `Could not read narration data at ${file}.`, { cause });
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw speechError('OMNI_SPEECH_BAD_NARRATION', `Narration data at ${file} is not JSON.`, { cause });
  }
  return parseNarrationData(value);
}

/** Narrate in Node (MP3 and Opus decoded with ffmpeg) and write the WAV and its JSON. */
export async function narrateToFile(
  script: string | Script,
  wavPath: string,
  options: NarrateOptions,
): Promise<WrittenNarration & { result: NarrationResult }> {
  const result = await narrate(script, { decoder: ffmpegDecoder, ...options });
  return { ...(await writeNarration(result, wavPath)), result };
}
