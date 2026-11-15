/**
 * The cue stripper for the hosted agent engine (R15.8, design 15b): model
 * text in the cue language goes in as it streams, and out comes only what a
 * voice may speak, plus each cue with its character offset in that spoken
 * text. The chat-completions route sends the text to the platform and
 * publishes the cues to the session, and the browser fires each cue when the
 * platform's paced transcript reaches its offset.
 *
 * Cues are parsed with @omni/speech's parser, one token at a time, so the cue
 * language is T7's. Directions (`[whispers]`), speaker turns (`@host:`),
 * pauses and markers are removed; escapes become their character; whitespace
 * runs left by a removed token collapse to one space. A token split across
 * chunks is held until it closes, so any chunking gives the same text and the
 * same cues (a property test checks this).
 *
 * Spoken text passes the content guard word by word: once a word makes the
 * sentence so far fail the guard, the rest of that sentence and its cues are
 * dropped and the issue is reported. A word is held until it ends, so the
 * guard sees it before anything of it is sent. Browser-safe.
 */
import { type GuardIssue, type GuardOptions, guardText, tryParseScript } from '@omni/speech/core';

/** A cue cut out of the stream. */
export type StrippedCue = {
  /** Position among the reply's cues, in order. */
  index: number;
  /** UTF-16 offset in the spoken text where the cue stood. */
  offset: number;
  verb: string;
  args: string[];
  /** `end` for `{... @end}`: fire at the end of the word before the offset. */
  edge: 'start' | 'end';
  /** The cue's `+0.2s` style offset, in seconds. */
  delay: number;
  /** `~`: the cue lasts until the next cue. */
  span: boolean;
};

export type StripOutput = {
  /** Spoken text to send now. */
  text: string;
  /** Cues whose place in the sent text is now final. */
  cues: StrippedCue[];
  /** Guard issues of a sentence that was cut. */
  blocked: GuardIssue[];
};

export type CueStripperOptions = { guard?: GuardOptions };

type Mode = 'text' | 'cue' | 'quote' | 'direction' | 'speaker';

const SENTENCE_END = /[.!?\u2026\u061F\u06D4\u3002\uFF01\uFF1F]["'\u2019\u201D\u00BB)\]]*$/u;
const ESCAPABLE = new Set(['{', '}', '[', ']', '@', '\\']);

/** A streaming filter from cue-script text to speakable text and offset cues. */
export class CueStripper {
  readonly #guard: GuardOptions | undefined;
  #mode: Mode = 'text';
  /** Inside a cue or quote: the previous character was a backslash. */
  #escape = false;
  /** The cue token or speaker tag being read. */
  #token = '';
  /** Only whitespace since the start of the line. */
  #lineStart = true;
  /** Text accepted but not yet released (the current word), and its cues. */
  #held = '';
  #heldCues: StrippedCue[] = [];
  /** Characters released so far. */
  #released = 0;
  /** The sentence so far, for the guard. */
  #sentence = '';
  /** Dropping until the end of the sentence (the guard refused it). */
  #blocking = false;
  /** The last few characters accepted. */
  #tail = '';
  #cues = 0;

  constructor(options: CueStripperOptions = {}) {
    this.#guard = options.guard;
  }

  /** Spoken characters released so far. */
  get offset(): number {
    return this.#released;
  }

  push(delta: string): StripOutput {
    const out: StripOutput = { text: '', cues: [], blocked: [] };
    for (const c of delta) this.#char(c, out);
    return out;
  }

  /** End of the stream: an unclosed cue or direction is dropped, the last word is checked and released. */
  flush(): StripOutput {
    const out: StripOutput = { text: '', cues: [], blocked: [] };
    if (this.#mode === 'speaker') this.#acceptText(this.#token, out);
    this.#mode = 'text';
    this.#token = '';
    this.#escape = false;
    this.#release(out, true);
    return out;
  }

  #char(c: string, out: StripOutput): void {
    if (c === '\r') return;
    if (c === '\n') {
      // Cues, quotes and directions close on their line: an unclosed one is dropped.
      if (this.#mode === 'speaker') this.#acceptText(this.#token, out);
      this.#mode = 'text';
      this.#token = '';
      this.#escape = false;
      this.#accept(' ', out);
      this.#endSentence(out);
      this.#lineStart = true;
      return;
    }
    switch (this.#mode) {
      case 'cue':
        this.#token += c;
        if (this.#escape) this.#escape = false;
        else if (c === '\\') this.#escape = true;
        else if (c === '"') this.#mode = 'quote';
        else if (c === '}') {
          this.#mode = 'text';
          this.#cue(this.#token);
          this.#token = '';
        }
        return;
      case 'quote':
        this.#token += c;
        if (this.#escape) this.#escape = false;
        else if (c === '\\') this.#escape = true;
        else if (c === '"') this.#mode = 'cue';
        return;
      case 'direction':
        if (c === ']') this.#mode = 'text';
        return;
      case 'speaker':
        if (c === ':' && this.#token.length > 1) {
          this.#mode = 'text';
          this.#token = '';
          this.#lineStart = false;
        } else if (/[\p{L}\p{N}_-]/u.test(c)) this.#token += c;
        else {
          this.#mode = 'text';
          this.#acceptText(this.#token, out);
          this.#token = '';
          this.#char(c, out);
        }
        return;
      default:
        if (this.#escape) {
          this.#escape = false;
          this.#accept(ESCAPABLE.has(c) ? c : `\\${c}`, out);
          return;
        }
        if (c === '\\') {
          this.#escape = true;
          this.#lineStart = false;
          return;
        }
        if (c === '{') {
          this.#mode = 'cue';
          this.#token = '{';
          this.#lineStart = false;
          return;
        }
        if (c === '[') {
          this.#mode = 'direction';
          this.#lineStart = false;
          return;
        }
        if (c === '@' && this.#lineStart) {
          this.#mode = 'speaker';
          this.#token = '@';
          return;
        }
        this.#accept(c, out);
    }
  }

  #acceptText(text: string, out: StripOutput): void {
    for (const c of text) this.#accept(c, out);
  }

  /** Take one spoken character: collapse whitespace, hold the word, release it when it ends. */
  #accept(c: string, out: StripOutput): void {
    const space = /\s/u.test(c);
    if (!space) this.#lineStart = false;
    if (this.#blocking) {
      // Drop the refused sentence up to its end.
      if (space && SENTENCE_END.test(this.#tail)) this.#unblock();
      else if (!space) this.#tail = (this.#tail + c).slice(-4);
      return;
    }
    if (space) {
      if (this.#released + this.#held.length === 0 || /\s$/u.test(this.#tail)) return;
      // A word ended: check it, release it with its cues, then keep the space.
      this.#release(out, false);
      if (this.#blocking) return;
      this.#held += ' ';
      this.#sentence += ' ';
      this.#tail = ' ';
      if (SENTENCE_END.test(this.#sentence.trimEnd())) this.#sentence = '';
      return;
    }
    this.#held += c;
    this.#sentence += c;
    this.#tail = (this.#tail + c).slice(-4);
  }

  /** The refused sentence ended: what follows is a new sentence, after a space. */
  #unblock(): void {
    this.#blocking = false;
    this.#sentence = '';
    this.#held = this.#released > 0 ? ' ' : '';
    this.#tail = ' ';
  }

  #endSentence(out: StripOutput): void {
    if (this.#blocking) this.#unblock();
    else this.#release(out, false);
    this.#sentence = '';
  }

  /** Release the held word if the sentence so far passes the guard; else drop it and the rest of the sentence. */
  #release(out: StripOutput, final: boolean): void {
    if (this.#held === '' && this.#heldCues.length === 0) return;
    const issues = this.#held.trim() === '' ? [] : guardText(this.#sentence, this.#guard);
    if (issues.length > 0) {
      out.blocked.push(...issues);
      this.#held = '';
      this.#heldCues = [];
      this.#sentence = '';
      this.#blocking = !final;
      return;
    }
    // Trailing whitespace is never sent at the very end.
    let text = this.#held;
    if (final) text = text.replace(/\s+$/u, '');
    out.text += text;
    this.#released += text.length;
    for (const cue of this.#heldCues) out.cues.push({ ...cue, offset: Math.min(cue.offset, this.#released) });
    this.#held = final ? '' : this.#held.slice(text.length);
    this.#heldCues = [];
  }

  /** A closed `{...}` token: a cue gets its offset; pauses, markers and malformed tokens are dropped. */
  #cue(token: string): void {
    if (this.#blocking) return;
    const parsed = tryParseScript(token);
    if (!parsed.ok) return;
    const node = parsed.script.body.find((n) => n.type === 'cue');
    if (node === undefined || node.type !== 'cue') return;
    this.#heldCues.push({
      index: this.#cues++,
      offset: this.#released + this.#held.length,
      verb: node.verb,
      args: [...node.args],
      edge: node.edge,
      delay: node.offset,
      span: node.span,
    });
  }
}

/** Strip a whole reply at once: the same text and cues as streaming it in any chunks. */
export function stripCueScript(text: string, options: CueStripperOptions = {}): StripOutput {
  const stripper = new CueStripper(options);
  const a = stripper.push(text);
  const b = stripper.flush();
  return { text: a.text + b.text, cues: [...a.cues, ...b.cues], blocked: [...a.blocked, ...b.blocked] };
}
