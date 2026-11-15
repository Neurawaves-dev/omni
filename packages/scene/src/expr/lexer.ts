/** Tokens of the expression language, each with its source offset. */
import type { OmniError } from '@omni/core';
import { sceneError } from '../errors.ts';

export type Token =
  | { t: 'num'; v: number; at: number; end: number }
  | { t: 'str'; v: string; at: number; end: number }
  | { t: 'color'; v: string; at: number; end: number }
  | { t: 'name'; v: string; at: number; end: number }
  | { t: 'op'; v: string; at: number; end: number }
  | { t: 'eof'; at: number; end: number };

/** Where an offset is: 1-based line and column, and the line with a caret under the offset. */
export function position(src: string, offset: number): { line: number; column: number; excerpt: string } {
  let line = 1;
  let start = 0;
  for (let i = 0; i < offset && i < src.length; i++) {
    if (src[i] === '\n') {
      line++;
      start = i + 1;
    }
  }
  const stop = src.indexOf('\n', start);
  const text = src.slice(start, stop < 0 ? src.length : stop);
  const column = offset - start + 1;
  return { line, column, excerpt: `${text}\n${' '.repeat(Math.max(0, column - 1))}^` };
}

/** A syntax error at an offset, with line, column and an excerpt in details. */
export function syntaxError(src: string, offset: number, message: string): OmniError {
  const where = position(src, offset);
  const at = where.line === 1 ? `column ${where.column}` : `line ${where.line}, column ${where.column}`;
  return sceneError('OMNI_SCENE_EXPR_SYNTAX', `${message} at ${at}.\n${where.excerpt}`, {
    details: { offset, line: where.line, column: where.column },
  });
}

const OPERATORS = [
  '&&',
  '||',
  '==',
  '!=',
  '<=',
  '>=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '^',
  '<',
  '>',
  '!',
  '(',
  ')',
  '[',
  ']',
  ',',
];
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
const isNameStart = (c: string | undefined): boolean =>
  c !== undefined && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_');
const isNamePart = (c: string | undefined): boolean => isNameStart(c) || isDigit(c);
const isHex = (c: string | undefined): boolean => c !== undefined && /^[0-9a-fA-F]$/.test(c);
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '0': '\0' };

function readString(src: string, start: number): { value: string; end: number } {
  const quote = src[start] as string;
  let value = '';
  let i = start + 1;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === quote) return { value, end: i + 1 };
    if (c === '\n') break;
    if (c !== '\\') {
      value += c;
      i++;
      continue;
    }
    const e = src[i + 1];
    if (e === 'u') {
      const hex = src.slice(i + 2, i + 6);
      if (hex.length !== 4 || ![...hex].every(isHex)) throw syntaxError(src, i, 'A \\u escape needs 4 hex digits');
      value += String.fromCharCode(Number.parseInt(hex, 16));
      i += 6;
      continue;
    }
    const mapped = e === undefined ? undefined : ESCAPES[e];
    if (mapped === undefined) {
      throw syntaxError(src, i, `Unknown escape "\\${e ?? ''}"; use \\n, \\t, \\\\, \\' or \\" (or \\uXXXX)`);
    }
    value += mapped;
    i += 2;
  }
  throw syntaxError(src, start, 'This text has no closing quote');
}

/** Split source into tokens. Throws OMNI_SCENE_EXPR_SYNTAX with the offset of the first bad character. */
export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    const start = i;
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
      while (isDigit(src[i])) i++;
      if (src[i] === '.') {
        i++;
        while (isDigit(src[i])) i++;
      }
      if (src[i] === 'e' || src[i] === 'E') {
        let j = i + 1;
        if (src[j] === '+' || src[j] === '-') j++;
        if (!isDigit(src[j])) throw syntaxError(src, i, 'An exponent needs digits, as in 1e3 or 2.5e-4');
        while (isDigit(src[j])) j++;
        i = j;
      }
      if (isNameStart(src[i])) {
        throw syntaxError(
          src,
          i,
          'A number cannot run into a name; units are not part of the language (write 0.5, not 0.5s)',
        );
      }
      const v = Number(src.slice(start, i));
      if (!Number.isFinite(v)) throw syntaxError(src, start, 'This number is too large');
      tokens.push({ t: 'num', v, at: start, end: i });
      continue;
    }
    if (c === "'" || c === '"') {
      const { value, end } = readString(src, i);
      tokens.push({ t: 'str', v: value, at: start, end });
      i = end;
      continue;
    }
    if (c === '#') {
      let j = i + 1;
      while (isHex(src[j])) j++;
      const digits = j - i - 1;
      if (![3, 4, 6, 8].includes(digits) || isNamePart(src[j])) {
        throw syntaxError(src, i, 'A color is #rgb, #rgba, #rrggbb or #rrggbbaa in hex digits');
      }
      tokens.push({ t: 'color', v: src.slice(i, j).toLowerCase(), at: start, end: j });
      i = j;
      continue;
    }
    if (isNameStart(c)) {
      while (isNamePart(src[i])) i++;
      tokens.push({ t: 'name', v: src.slice(start, i), at: start, end: i });
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (op === undefined) {
      const hint =
        c === '.'
          ? 'There is no member access (a.b); use the functions in docs/agents/scene.md, such as prop("x")'
          : c === '?'
            ? 'There is no ? : operator; write if(condition, then, else)'
            : c === '='
              ? 'Use == to compare; there is no assignment'
              : c === '&' || c === '|'
                ? 'Use && and || for and and or'
                : `Unexpected character "${c}"`;
      throw syntaxError(src, i, hint);
    }
    tokens.push({ t: 'op', v: op, at: start, end: i + op.length });
    i += op.length;
  }
  tokens.push({ t: 'eof', at: src.length, end: src.length });
  return tokens;
}
