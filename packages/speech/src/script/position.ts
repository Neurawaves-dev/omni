/**
 * Source positions for cue-script errors: line and column (both from 1;
 * columns count code points, so an Arabic letter or an emoji is one column)
 * and a one-line excerpt with a caret under the problem.
 */
import type { OmniError } from '@omni/core';
import { type SpeechErrorCode, speechError } from '../errors.ts';

export type Position = { offset: number; line: number; column: number };

/** Line breaks in cue scripts: LF, CR, and the Unicode line and paragraph separators. */
export const isBreak = (c: string | undefined): boolean => c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029';

/** Line and column of a UTF-16 offset. "\r\n" counts as one line break. */
export function positionOf(source: string, offset: number): Position {
  const at = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < at; i++) {
    const c = source[i];
    if (isBreak(c) && !(c === '\r' && source[i + 1] === '\n')) {
      line++;
      lineStart = i + 1;
    }
  }
  return { offset: at, line, column: Array.from(source.slice(lineStart, at)).length + 1 };
}

/** The source line holding `offset`, and a caret line under the column (at most 120 columns of context). */
export function excerptAt(source: string, offset: number): string {
  const at = Math.max(0, Math.min(offset, source.length));
  let start = at;
  while (start > 0 && !isBreak(source[start - 1])) start--;
  let end = at;
  while (end < source.length && !isBreak(source[end])) end++;
  let line = Array.from(source.slice(start, end));
  let column = Array.from(source.slice(start, at)).length;
  if (line.length > 120) {
    const from = Math.max(0, Math.min(column - 60, line.length - 120));
    line = line.slice(from, from + 120);
    column -= from;
  }
  return `${line.join('')}\n${' '.repeat(column)}^`;
}

/** A positioned cue-script error: path `script:<line>:<column>`, with the offset, range and excerpt in details. */
export function scriptError(
  code: SpeechErrorCode,
  message: string,
  source: string,
  start: number,
  end = start + 1,
): OmniError {
  const pos = positionOf(source, start);
  return speechError(code, `Line ${pos.line}, column ${pos.column}: ${message}`, {
    path: `script:${pos.line}:${pos.column}`,
    details: {
      offset: pos.offset,
      end: Math.max(pos.offset, Math.min(end, source.length)),
      line: pos.line,
      column: pos.column,
      excerpt: excerptAt(source, start),
    },
  });
}
