/**
 * Re-voicing (R14.4, P5): translate or rewrite a narration with an
 * injectable translator, check that every cue token survived in order, then
 * synthesize again and resolve the cues on the new words. The model-backed
 * translator arrives with the model adapters (T20); `fakeTranslator` maps
 * words through a dictionary and keeps cue tokens in place, for tests and
 * reference scenes. Browser-safe.
 */
import type { OmniError } from '@omni/core';
import { speechError } from '../errors.ts';
import type { NarrateOptions } from '../narrate/narrate.ts';
import { narrate } from '../narrate/narrate.ts';
import type { NarrationResult } from '../narrate/result.ts';
import { type Script, type ScriptNode, stripLocs, type TextNode } from '../script/ast.ts';
import { parseScript } from '../script/parse.ts';
import { printScript } from '../script/print.ts';

export type TranslateRequest = {
  /** The script as canonical cue-script text. */
  script: string;
  /** The same script as an AST (without source locations). */
  ast: Script;
  /** BCP-47 tags. */
  from: string;
  to: string;
};

/** Returns the translated cue script, with every `{...}` token and `@speaker:` turn kept in place. */
export type Translator = (request: TranslateRequest) => string | Promise<string>;

/** The tokens re-voicing must keep, in order: cues, markers, pauses and turns, printed canonically. */
export function cueTokens(script: Script): string[] {
  return script.body
    .filter((n) => n.type === 'cue' || n.type === 'mark' || n.type === 'pause' || n.type === 'turn')
    .map((n) => printScript({ type: 'script', body: [n] }));
}

function multisetDiff(a: readonly string[], b: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const x of b) counts.set(x, (counts.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of a) {
    const c = counts.get(x) ?? 0;
    if (c > 0) counts.set(x, c - 1);
    else out.push(x);
  }
  return out;
}

/** The OMNI_SPEECH_REVOICE_CUES error when the re-voiced script changed its cue tokens, else null. */
export function revoiceProblem(original: Script, revoiced: Script): OmniError | null {
  const expected = cueTokens(original);
  const got = cueTokens(revoiced);
  if (expected.length === got.length && expected.every((t, i) => t === got[i])) return null;
  const missing = multisetDiff(expected, got);
  const added = multisetDiff(got, expected);
  const at = expected.findIndex((t, i) => t !== got[i]);
  const first = at < 0 ? expected.length : at;
  const what =
    missing.length > 0 || added.length > 0
      ? `${missing.length > 0 ? `dropped or changed ${missing.slice(0, 3).join(' ')}` : ''}${missing.length > 0 && added.length > 0 ? ' and ' : ''}${added.length > 0 ? `added ${added.slice(0, 3).join(' ')}` : ''}`
      : `reordered them, starting at token ${first + 1} (${expected[first]} became ${got[first]})`;
  return speechError('OMNI_SPEECH_REVOICE_CUES', `The re-voiced script ${what}.`, {
    details: { expected, got, missing, added, firstDifference: first },
  });
}

/** Throw OMNI_SPEECH_REVOICE_CUES unless the re-voiced script keeps every cue token in order. */
export function checkRevoice(original: Script, revoiced: Script): void {
  const problem = revoiceProblem(original, revoiced);
  if (problem !== null) throw problem;
}

export type RevoiceOptions = NarrateOptions & {
  /** Default: no translation, so only the voice, speed or provider change. */
  translator?: Translator;
  /** Language of the original. Default "en". */
  from?: string;
  /** Language to re-voice in. Default `from`. */
  to?: string;
};

export type RevoiceResult = { script: string; ast: Script; narration: NarrationResult };

/** Translate (optionally), check the cue tokens, synthesize and resolve again. */
export async function revoice(script: string | Script, options: RevoiceOptions): Promise<RevoiceResult> {
  const original = stripLocs(typeof script === 'string' ? parseScript(script) : script);
  const from = options.from ?? 'en';
  const to = options.to ?? from;
  const text = printScript(original);
  let translated = text;
  if (options.translator !== undefined) {
    translated = await options.translator({ script: text, ast: original, from, to });
    if (typeof translated !== 'string') {
      throw speechError('OMNI_SPEECH_BAD_OPTIONS', 'The translator must return the translated cue script as a string.');
    }
  }
  const ast = stripLocs(parseScript(translated));
  checkRevoice(original, ast);
  const { translator: _t, from: _f, to: _to, ...narrateOptions } = options;
  const narration = await narrate(ast, { ...narrateOptions, lang: to });
  return { script: printScript(ast), ast, narration };
}

const ARABIC_PUNCTUATION: Record<string, string> = { ',': '\u060C', ';': '\u061B', '?': '\u061F' };

/**
 * A translator for tests: each word maps through a dictionary (the exact
 * token first, then its lower-case letters) or a function, cue tokens and
 * turns stay where they are, and words that map to "" are dropped. Words the
 * dictionary lacks stay as they are. For Arabic targets, commas, semicolons
 * and question marks become their Arabic forms.
 */
export function fakeTranslator(
  map: Readonly<Record<string, string>> | ((word: string, to: string) => string),
): Translator {
  const lookup = (token: string, to: string): string => {
    if (typeof map === 'function') return map(token, to);
    if (Object.hasOwn(map, token)) return map[token] as string;
    const m = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(token);
    const lead = m?.[1] ?? '';
    const core = m?.[2] ?? token;
    let tail = m?.[3] ?? '';
    const key = core.toLowerCase();
    if (!Object.hasOwn(map, key)) return token;
    if (to.split('-')[0] === 'ar') tail = Array.from(tail, (c) => ARABIC_PUNCTUATION[c] ?? c).join('');
    const word = map[key] as string;
    return word === '' ? '' : `${lead}${word}${tail}`;
  };
  return ({ ast, to }) => {
    const body: ScriptNode[] = [];
    for (const node of ast.body) {
      if (node.type !== 'text') {
        body.push(node);
        continue;
      }
      const value = translateText(node, (token) => lookup(token, to));
      if (value !== '') body.push({ type: 'text', value });
    }
    return printScript({ type: 'script', body });
  };
}

/** Map the words of a text node, keeping its whitespace; a dropped word takes one neighbouring space with it. */
function translateText(node: TextNode, map: (token: string) => string): string {
  const runs = node.value.split(/(\s+)/u);
  const out: string[] = [];
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i] as string;
    if (i % 2 === 1 || run === '') {
      out.push(run);
      continue;
    }
    const word = map(run);
    if (word !== '') {
      out.push(word);
      continue;
    }
    // Dropped: remove the space after it, or the one before when it was last.
    if (i + 1 < runs.length && /^\s+$/u.test(runs[i + 1] as string) && (out.length > 0 || i + 2 < runs.length)) i++;
    else if (out.length > 0 && /^[ \t]+$/.test(out[out.length - 1] as string)) out.pop();
  }
  return out.join('');
}
