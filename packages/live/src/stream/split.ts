/**
 * Finds unit boundaries in a cue script as it streams in, without parsing
 * it: after a sentence end (". ! ? … ؟" and closing quotes) followed by
 * whitespace, at a line break, after a `{pause ...}` cue, and at a space or
 * clause end once a unit grows past `maxChars`. Braces, brackets, quotes
 * inside cues and backslash escapes are tracked, so a period inside a cue
 * argument or an escaped brace never splits.
 */

const SENTENCE_END = new Set(['.', '!', '?', '\u2026', '\u061F', '\u06D4', '\u3002', '\uFF01', '\uFF1F']);
const CLOSERS = new Set(['"', "'", '\u2019', '\u201D', '\u00BB', ')', ']']);
const CLAUSE_END = new Set([',', ';', ':', '\u060C', '\u061B']);

type Mode = 'text' | 'cue' | 'quote' | 'direction';

export type SplitterOptions = {
  /** A unit longer than this many UTF-16 units splits at its last clause end or space. Default 280. */
  maxChars?: number;
};

/** An incremental splitter: push text, get back the complete units' sources. */
export class UnitSplitter {
  readonly maxChars: number;
  #buf = '';
  /** Where the current unit starts in #buf. */
  #start = 0;
  /** Next character to scan. */
  #pos = 0;
  #mode: Mode = 'text';
  #escape = false;
  /** A sentence end was seen and only closers followed. */
  #ended = false;
  #cueStart = -1;
  /** Last place a long unit may split: after a clause end or at a space. */
  #soft = -1;

  constructor(options: SplitterOptions = {}) {
    this.maxChars = Math.max(40, options.maxChars ?? 280);
  }

  /** Add streamed text; returns the units it completed, in order. */
  push(text: string): string[] {
    this.#buf += text;
    const out: string[] = [];
    while (this.#pos < this.#buf.length) {
      const i = this.#pos;
      const c = this.#buf[i] as string;
      this.#pos++;
      if (this.#escape) {
        this.#escape = false;
        continue;
      }
      if (c === '\\') {
        this.#escape = true;
        continue;
      }
      if (c === '\n') {
        // A line break ends a unit whatever the mode (cues and directions close on their line).
        this.#mode = 'text';
        this.#cut(i + 1, out);
        continue;
      }
      switch (this.#mode) {
        case 'cue':
          if (c === '"') this.#mode = 'quote';
          else if (c === '}') {
            this.#mode = 'text';
            const body = this.#buf.slice(this.#cueStart + 1, i).trim();
            if (/^pause(\s|$)/.test(body)) this.#cut(i + 1, out);
          }
          break;
        case 'quote':
          if (c === '"') this.#mode = 'cue';
          break;
        case 'direction':
          if (c === ']') this.#mode = 'text';
          break;
        default:
          if (c === '{') {
            this.#mode = 'cue';
            this.#cueStart = i;
            this.#ended = false;
          } else if (c === '[') {
            this.#mode = 'direction';
            this.#ended = false;
          } else if (/\s/u.test(c)) {
            if (this.#ended) this.#cut(i + 1, out);
            else {
              this.#soft = i + 1;
              if (i - this.#start > this.maxChars) this.#cut(this.#soft, out);
            }
          } else if (SENTENCE_END.has(c)) this.#ended = true;
          else if (this.#ended && CLOSERS.has(c)) {
            // "end." and "end.)" both end the sentence.
          } else {
            this.#ended = false;
            if (CLAUSE_END.has(c)) this.#soft = i + 1;
          }
      }
    }
    return out;
  }

  /** The rest of the text, as a last unit (or none when only whitespace is left). */
  flush(): string[] {
    const out: string[] = [];
    this.#cut(this.#buf.length, out);
    this.#mode = 'text';
    this.#escape = false;
    return out;
  }

  #cut(end: number, out: string[]): void {
    const unit = this.#buf.slice(this.#start, end);
    this.#ended = false;
    this.#soft = -1;
    if (unit.trim() === '') {
      this.#start = end;
    } else {
      out.push(unit);
      this.#start = end;
    }
    // Keep the buffer small: drop what has been emitted.
    this.#buf = this.#buf.slice(this.#start);
    this.#pos -= this.#start;
    if (this.#cueStart >= 0) this.#cueStart -= this.#start;
    this.#start = 0;
  }
}
