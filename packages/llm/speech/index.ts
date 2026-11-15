/**
 * @omni/llm/speech: the model-backed translator for @omni/speech's re-voicing
 * (R14.4). `modelTranslator` asks a model to translate the narration of a cue
 * script while keeping every `{...}` token and `@speaker:` turn in place, then
 * checks the answer with the same validator `revoice` uses (T7's
 * `revoiceProblem`). A wrong answer gets one repair request that names what
 * changed; a second wrong answer throws the validator's error. Importing it
 * loads @omni/speech, which is Node-only until a browser entry lands, so it is
 * a separate entry from `@omni/llm`.
 */
import { isOmniError, type OmniError } from '@omni/core';
import {
  cueTokens,
  parseScript,
  revoiceProblem,
  type Script,
  stripLocs,
  type TranslateRequest,
  type Translator,
} from '@omni/speech';
import type { Effort, LlmProvider, LlmResult, Message } from '../src/index.ts';

export type ModelTranslatorOptions = {
  provider: LlmProvider;
  model: string;
  /** Reasoning effort for the translation. Default: the model's own. */
  effort?: Effort | undefined;
  /** Extra guidance for the model: tone, dialect, a glossary. Added to the system prompt. */
  instructions?: string | undefined;
  maxOutputTokens?: number | undefined;
  signal?: AbortSignal | undefined;
  /** Called with the result of each model call (two at most per translation), for cost accounting. */
  onResult?: ((result: LlmResult) => void) | undefined;
};

/** The language name in English for a BCP-47 tag, falling back to the tag. */
function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

function systemPrompt(from: string, to: string, extra: string | undefined): string {
  const lines = [
    `You translate narration scripts for a motion-graphics engine from ${languageName(from)} (${from}) to ${languageName(to)} (${to}).`,
    'The script mixes narration with tokens: cues and markers in braces such as {show tri} or {glow tri @end +0.2s}, pauses such as {pause 0.4}, speaker turns such as "@host:" at the start of a line, and voice directions in brackets such as [warmly].',
    'Translate only the spoken narration.',
    'Keep every brace token and every speaker turn exactly as written: the same characters, the same count, the same order. Do not translate, add, remove, merge, reorder or reword them, and do not translate speaker names or the text inside [brackets].',
    'A cue fires on the word that follows it, so put each token directly before the translation of the word it was before.',
    'Write natural punctuation for the target language. Reply with the translated script only: no explanation, no quotes, no code fence.',
  ];
  if (extra !== undefined && extra.trim() !== '') lines.push(extra.trim());
  return lines.join('\n');
}

/** The answer without a surrounding code fence or blank lines at the ends. */
function clean(text: string): string {
  const fenced = /^\s*```[A-Za-z0-9_-]*\s*\n([\s\S]*?)\n?```\s*$/.exec(text);
  return (fenced?.[1] ?? text).replace(/^\s*\n/, '').replace(/\s+$/, '');
}

/** What is wrong with an answer, as an error (a parse error or OMNI_SPEECH_REVOICE_CUES), or null when it keeps every token. */
function problemWith(original: Script, text: string): OmniError | null {
  try {
    return revoiceProblem(original, stripLocs(parseScript(text)));
  } catch (error) {
    if (isOmniError(error)) return error;
    throw error;
  }
}

function repairPrompt(problem: OmniError, original: Script): string {
  const expected = cueTokens(original);
  const lines =
    problem.code === 'OMNI_SPEECH_REVOICE_CUES'
      ? [
          `Your translation changed the tokens: ${problem.message}`,
          `The tokens must be exactly these, in this order: ${expected.join(' ')}`,
        ]
      : [
          `Your translation is not a valid cue script: ${problem.message}`,
          'Every "{" needs its "}" on the same line, and every "[" its "]".',
        ];
  lines.push('Translate the original script again and reply with the full corrected translation only.');
  return lines.join('\n');
}

/** A translator for `revoice` that asks a model. Calls the model at most twice per script. */
export function modelTranslator(options: ModelTranslatorOptions): Translator {
  return async (request: TranslateRequest): Promise<string> => {
    const hasNarration = request.ast.body.some((n) => n.type === 'text' && n.value.trim() !== '');
    if (!hasNarration || request.from === request.to) return request.script;
    const ask = async (messages: Message[]): Promise<string> => {
      const result = await options.provider.complete({
        model: options.model,
        system: systemPrompt(request.from, request.to, options.instructions),
        messages,
        effort: options.effort,
        maxOutputTokens: options.maxOutputTokens,
        signal: options.signal,
      });
      options.onResult?.(result);
      return clean(result.text);
    };
    const first = await ask([{ role: 'user', content: request.script }]);
    const problem = problemWith(request.ast, first);
    if (problem === null) return first;
    const second = await ask([
      { role: 'user', content: request.script },
      { role: 'assistant', content: first === '' ? '(empty)' : first },
      { role: 'user', content: repairPrompt(problem, request.ast) },
    ]);
    const again = problemWith(request.ast, second);
    if (again === null) return second;
    throw Object.assign(again, { details: { ...again.details, attempts: 2, reply: second.slice(0, 2000) } });
  };
}
