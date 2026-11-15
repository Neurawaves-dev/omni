/**
 * The cue-script parser: hand-written, one pass, no backtracking. It never
 * throws anything but OmniErrors, and every error is positioned. After an
 * error it recovers (a broken cue ends where it broke, a stray character is
 * skipped) so one run reports every problem.
 *
 * Grammar (PEG, design section 14):
 *   Script    <- (Turn / Escape / Cue / Direction / Text)*
 *   Turn      <- LineStart [ \t]* '@' Speaker ':'
 *   Escape    <- '\' [{}[\]@\\]
 *   Cue       <- '{' Ws* Verb (Ws+ Item)* Ws* '}'           (on one line)
 *   Item      <- '@end' / Offset / '~' / Quoted / Bare
 *   Offset    <- [+-] Number ('s' / 'ms')
 *   Quoted    <- '"' ([^"\\\n] / '\' ["\\])* '"'
 *   Bare      <- [^\s{}[\]"\\]+
 *   Direction <- '[' [^[\]{}\\\n]+ ']'
 *   Text      <- any other character
 * `{pause <seconds>}` and `{mark <name>}` have their own node types.
 */
import { didYouMean, OmniError } from '@omni/core';
import type { SpeechErrorCode } from '../errors.ts';
import {
  type CueEdge,
  type Loc,
  NAME_RE,
  type Script,
  type ScriptNode,
  TEXT_ESCAPES,
  TURN_AT,
  VERB_RE,
} from './ast.ts';
import { isBreak, scriptError } from './position.ts';

export type ParseResult = { ok: true; script: Script; errors: [] } | { ok: false; script: Script; errors: OmniError[] };

/** At most this many errors are collected; the rest are counted in `details.more`. */
const MAX_ERRORS = 50;

const OFFSET_RE = /^([+-])(\d+(?:\.\d*)?|\.\d+)(ms|s)$/;
const UNITLESS_OFFSET_RE = /^[+-](?:\d+(?:\.\d*)?|\.\d+)$/;
const PAUSE_RE = /^(\d+(?:\.\d*)?|\.\d+)(ms|s)?$/;

/** Smallest non-zero offset or pause; smaller values would print in exponent form. */
export const MIN_SECONDS = 0.001;
export const MAX_OFFSET = 3600;
export const MAX_PAUSE = 60;

const isHorizontal = (c: string | undefined): boolean => c === ' ' || c === '\t';
const isWhite = (c: string): boolean => /\s/u.test(c) && !isBreak(c);

type Item = { value: string; quoted: boolean; start: number; end: number };

class Parser {
  readonly src: string;
  i = 0;
  readonly body: ScriptNode[] = [];
  readonly errors: OmniError[] = [];
  text = '';
  textStart = -1;
  /** Only spaces or tabs since the last line break (or the start). */
  lineStart = true;
  readonly marks = new Set<string>();

  constructor(src: string) {
    this.src = src;
  }

  error(code: SpeechErrorCode, message: string, start: number, end = start + 1): void {
    if (this.errors.length >= MAX_ERRORS) return;
    this.errors.push(scriptError(code, message, this.src, start, end));
  }

  flush(): void {
    if (this.text !== '') {
      this.body.push({ type: 'text', value: this.text, loc: { start: this.textStart, end: this.i } });
    }
    this.text = '';
    this.textStart = -1;
  }

  addText(value: string, from: number): void {
    if (this.textStart < 0) this.textStart = from;
    this.text += value;
  }

  run(): void {
    const src = this.src;
    while (this.i < src.length) {
      const c = src[this.i] as string;
      if (c === '\\') this.escape();
      else if (c === '{') {
        this.flush();
        this.brace();
        this.lineStart = false;
      } else if (c === '[') {
        this.flush();
        this.direction();
        this.lineStart = false;
      } else if (c === '}' || c === ']') {
        this.error('OMNI_SPEECH_UNEXPECTED', `"${c}" closes nothing.`, this.i);
        this.i++;
        this.lineStart = false;
      } else if (c === '@' && this.lineStart && this.turn()) {
        // A turn was read.
      } else {
        this.addText(c, this.i);
        this.i++;
        if (isBreak(c)) this.lineStart = true;
        else if (!isHorizontal(c)) this.lineStart = false;
      }
    }
    this.flush();
  }

  escape(): void {
    const at = this.i;
    const next = this.src[at + 1];
    if (next !== undefined && TEXT_ESCAPES.has(next)) {
      this.addText(next, at);
      this.i += 2;
    } else {
      this.error(
        'OMNI_SPEECH_BAD_ESCAPE',
        next === undefined ? 'The script ends with a backslash.' : `"\\${next}" is not an escape.`,
        at,
        at + 2,
      );
      this.addText('\\', at);
      this.i += 1;
    }
    this.lineStart = false;
  }

  turn(): boolean {
    TURN_AT.lastIndex = this.i;
    const match = TURN_AT.exec(this.src);
    if (match === null) return false;
    this.flush();
    const start = this.i;
    this.i += match[0].length;
    this.body.push({ type: 'turn', speaker: match[1] as string, loc: { start, end: this.i } });
    this.lineStart = false;
    return true;
  }

  /** Read a `{...}` cue from this.i. */
  brace(): void {
    const src = this.src;
    const open = this.i;
    let j = open + 1;
    const items: Item[] = [];
    let closed = false;
    // stopped: the cue broke off at a character it cannot hold; bad: an item had an error.
    let stopped = false;
    let bad = false;
    while (j < src.length) {
      const c = src[j] as string;
      if (c === '}') {
        closed = true;
        j++;
        break;
      }
      if (isBreak(c)) break;
      if (isWhite(c)) {
        j++;
        continue;
      }
      if (c === '{' || c === '[' || c === ']') {
        this.error(
          'OMNI_SPEECH_UNEXPECTED',
          `A cue cannot contain "${c}"; close the cue that opens before it first.`,
          j,
        );
        stopped = true;
        // A "]" would be reported again as a stray character, so it is consumed here.
        if (c === ']') j++;
        break;
      }
      if (c === '\\') {
        this.error('OMNI_SPEECH_BAD_ESCAPE', 'Inside a cue, quote an argument that contains a backslash.', j);
        bad = true;
        j++;
        continue;
      }
      if (c === '"') {
        const quoted = this.quoted(j);
        if (quoted === null) {
          stopped = true;
          j = this.i;
          break;
        }
        items.push(quoted);
        j = quoted.end;
        const after = src[j];
        if (after !== undefined && after !== '}' && !isWhite(after) && !isBreak(after)) {
          this.error('OMNI_SPEECH_BAD_CUE', 'Put a space after a quoted argument.', j);
          bad = true;
        }
        continue;
      }
      let k = j;
      while (k < src.length) {
        const d = src[k] as string;
        if (isWhite(d) || isBreak(d) || d === '}' || d === '{' || d === '[' || d === ']' || d === '"' || d === '\\')
          break;
        k++;
      }
      items.push({ value: src.slice(j, k), quoted: false, start: j, end: k });
      if (src[k] === '"') {
        this.error('OMNI_SPEECH_BAD_CUE', 'Put a space before a quoted argument.', k);
        bad = true;
      }
      j = k;
    }
    if (!closed && !stopped) {
      this.error(
        'OMNI_SPEECH_UNCLOSED',
        j >= src.length
          ? 'This cue is not closed before the end of the script.'
          : 'This cue is not closed on its line.',
        open,
      );
    }
    this.i = j;
    if (closed && !stopped && !bad) this.cue(items, { start: open, end: j });
  }

  /** Read a quoted argument starting at `start` (a `"`). On failure sets this.i where scanning stopped. */
  quoted(start: number): Item | null {
    const src = this.src;
    let k = start + 1;
    let value = '';
    while (k < src.length) {
      const d = src[k] as string;
      if (d === '"') return { value, quoted: true, start, end: k + 1 };
      if (isBreak(d)) break;
      if (d === '\\') {
        const e = src[k + 1];
        if (e === '"' || e === '\\') {
          value += e;
          k += 2;
          continue;
        }
        this.error('OMNI_SPEECH_BAD_ESCAPE', 'Inside quotes, only \\" and \\\\ are escapes.', k, k + 2);
        value += '\\';
        k++;
        continue;
      }
      value += d;
      k++;
    }
    this.error('OMNI_SPEECH_UNCLOSED', 'This quoted argument is not closed on its line.', start);
    this.i = k;
    return null;
  }

  cue(items: Item[], loc: Loc): void {
    const head = items[0];
    if (head === undefined) {
      this.error('OMNI_SPEECH_BAD_CUE', 'This cue is empty; write {verb target ...}.', loc.start, loc.end);
      return;
    }
    if (head.quoted || !VERB_RE.test(head.value)) {
      this.error(
        'OMNI_SPEECH_BAD_CUE',
        `${JSON.stringify(head.value)} is not a cue verb; a verb is a bare name such as show or write.`,
        head.start,
        head.end,
      );
      return;
    }
    const rest = items.slice(1);
    if (head.value === 'pause') {
      this.pause(rest, loc);
      return;
    }
    let edge: CueEdge = 'start';
    let offset = 0;
    let span = false;
    const seen = new Set<string>();
    const args: string[] = [];
    const once = (name: string, item: Item): boolean => {
      if (seen.has(name)) {
        this.error('OMNI_SPEECH_BAD_MODIFIER', `The ${name} modifier appears twice.`, item.start, item.end);
        return false;
      }
      seen.add(name);
      return true;
    };
    for (const item of rest) {
      const v = item.value;
      if (!item.quoted) {
        if (v === '@end') {
          if (once('@end', item)) edge = 'end';
          continue;
        }
        if (v.startsWith('@')) {
          this.error(
            'OMNI_SPEECH_BAD_MODIFIER',
            `Unknown modifier ${JSON.stringify(v)}.${didYouMean(v, ['@end'])}`,
            item.start,
            item.end,
          );
          continue;
        }
        if (v === '~') {
          if (once('~', item)) span = true;
          continue;
        }
        const m = OFFSET_RE.exec(v);
        if (m !== null) {
          const magnitude = Number(m[2]) / (m[3] === 'ms' ? 1000 : 1);
          if (magnitude !== 0 && (magnitude < MIN_SECONDS || magnitude > MAX_OFFSET)) {
            this.error(
              'OMNI_SPEECH_BAD_MODIFIER',
              `An offset must be 0 or between ${MIN_SECONDS} s and ${MAX_OFFSET} s, got ${v}.`,
              item.start,
              item.end,
            );
          } else if (once('offset', item)) {
            offset = magnitude === 0 ? 0 : m[1] === '-' ? -magnitude : magnitude;
          }
          continue;
        }
        if (UNITLESS_OFFSET_RE.test(v)) {
          this.error(
            'OMNI_SPEECH_BAD_MODIFIER',
            `${JSON.stringify(v)} looks like an offset without a unit; write ${v}s, or quote it for an argument.`,
            item.start,
            item.end,
          );
          continue;
        }
      }
      args.push(v);
    }
    if (head.value === 'mark') {
      const name = args[0];
      if (args.length !== 1 || name === undefined || !NAME_RE.test(name)) {
        this.error(
          'OMNI_SPEECH_BAD_MARK',
          'A marker takes exactly one name of letters, digits, "_", ".", ":" or "-": {mark name}.',
          loc.start,
          loc.end,
        );
        return;
      }
      if (this.marks.has(name)) {
        this.error('OMNI_SPEECH_BAD_MARK', `Marker "${name}" is already defined.`, loc.start, loc.end);
        return;
      }
      this.marks.add(name);
      this.body.push({ type: 'mark', name, edge, offset, span, loc });
      return;
    }
    this.body.push({ type: 'cue', verb: head.value, args, edge, offset, span, loc });
  }

  pause(rest: Item[], loc: Loc): void {
    const item = rest[0];
    const m = item === undefined || item.quoted || rest.length !== 1 ? null : PAUSE_RE.exec(item.value);
    if (m === null) {
      this.error(
        'OMNI_SPEECH_BAD_PAUSE',
        'A pause takes exactly one duration and no modifiers, for example {pause 0.4}.',
        loc.start,
        loc.end,
      );
      return;
    }
    const seconds = Number(m[1]) / (m[2] === 'ms' ? 1000 : 1);
    if (!(seconds >= MIN_SECONDS && seconds <= MAX_PAUSE)) {
      this.error(
        'OMNI_SPEECH_BAD_PAUSE',
        `A pause lasts from ${MIN_SECONDS} s to ${MAX_PAUSE} s, got ${item?.value}.`,
        loc.start,
        loc.end,
      );
      return;
    }
    this.body.push({ type: 'pause', seconds, loc });
  }

  /** Read a `[...]` direction from this.i. */
  direction(): void {
    const src = this.src;
    const open = this.i;
    let j = open + 1;
    let value = '';
    let failed = false;
    while (j < src.length) {
      const c = src[j] as string;
      if (c === ']') break;
      if (isBreak(c)) {
        this.error('OMNI_SPEECH_UNCLOSED', 'This direction is not closed on its line.', open);
        this.i = j;
        return;
      }
      if (c === '[' || c === '{' || c === '}') {
        this.error('OMNI_SPEECH_UNEXPECTED', `A direction cannot contain "${c}".`, j);
        this.i = c === '}' ? j + 1 : j;
        return;
      }
      if (c === '\\') {
        this.error('OMNI_SPEECH_BAD_DIRECTION', 'A direction cannot contain a backslash.', j);
        failed = true;
      }
      value += c;
      j++;
    }
    if (j >= src.length) {
      this.error('OMNI_SPEECH_UNCLOSED', 'This direction is not closed before the end of the script.', open);
      this.i = j;
      return;
    }
    this.i = j + 1;
    const trimmed = value.trim();
    if (trimmed === '') {
      this.error('OMNI_SPEECH_BAD_DIRECTION', 'This direction is empty.', open, j + 1);
      return;
    }
    if (!failed) this.body.push({ type: 'direction', value: trimmed, loc: { start: open, end: j + 1 } });
  }
}

/** Parse a cue script, collecting every error instead of throwing. */
export function tryParseScript(source: string): ParseResult {
  if (typeof source !== 'string') {
    return {
      ok: false,
      script: { type: 'script', body: [] },
      errors: [scriptError('OMNI_SPEECH_BAD_CUE', `A cue script must be a string, got ${typeof source}.`, '', 0)],
    };
  }
  const parser = new Parser(source);
  parser.run();
  const script: Script = { type: 'script', body: parser.body };
  if (parser.errors.length === 0) return { ok: true, script, errors: [] };
  return { ok: false, script, errors: parser.errors };
}

/**
 * Parse a cue script. Throws the first error, with every error in
 * `details.issues` (and how many more were not listed in `details.more`).
 */
export function parseScript(source: string): Script {
  const result = tryParseScript(source);
  if (result.ok) return result.script;
  const first = result.errors[0] as OmniError;
  throw new OmniError(first.code, first.message, {
    hint: first.hint,
    ...(first.path === undefined ? {} : { path: first.path }),
    details: {
      ...(first.details ?? {}),
      issues: result.errors.map((e) => e.toJSON()),
      ...(result.errors.length >= MAX_ERRORS ? { more: true } : {}),
    },
  });
}
