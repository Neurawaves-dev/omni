/**
 * A hand-written Pratt parser for the expression language (design section
 * 13). It returns an AST with source offsets, or throws one
 * OMNI_SCENE_EXPR_SYNTAX error with the line, column and an excerpt.
 */
import { BINARY_POWER, type BinaryOp, type Expr, isNonAssoc, isRightAssoc, UNARY_POWER } from './ast.ts';
import { syntaxError, type Token, tokenize } from './lexer.ts';

/** Longest source the parser accepts, in characters. */
export const MAX_SOURCE = 10_000;
/** Deepest nesting the parser accepts, so evaluation can never overflow the stack. */
export const MAX_DEPTH = 100;

const KEYWORDS: Record<string, Expr> = {
  true: { k: 'bool', v: true },
  false: { k: 'bool', v: false },
  null: { k: 'null' },
};

const describe = (token: Token): string => {
  switch (token.t) {
    case 'eof':
      return 'the end';
    case 'num':
      return `the number ${token.v}`;
    case 'str':
      return 'a text literal';
    case 'color':
      return `the color ${token.v}`;
    case 'name':
      return `"${token.v}"`;
    case 'op':
      return `"${token.v}"`;
  }
};

class Parser {
  readonly #src: string;
  readonly #tokens: Token[];
  #i = 0;
  #depth = 0;

  constructor(src: string) {
    this.#src = src;
    this.#tokens = tokenize(src);
  }

  #peek(): Token {
    return this.#tokens[this.#i] as Token;
  }

  #next(): Token {
    const token = this.#tokens[this.#i] as Token;
    if (token.t !== 'eof') this.#i++;
    return token;
  }

  #isOp(token: Token, op: string): boolean {
    return token.t === 'op' && token.v === op;
  }

  #expect(op: string, context: string): void {
    const token = this.#peek();
    if (!this.#isOp(token, op))
      throw syntaxError(this.#src, token.at, `Expected "${op}" ${context}, found ${describe(token)}`);
    this.#next();
  }

  parseAll(): Expr {
    if (this.#peek().t === 'eof') throw syntaxError(this.#src, 0, 'The expression is empty');
    const e = this.#expr(0);
    const rest = this.#peek();
    if (rest.t !== 'eof') {
      const hint = rest.t === 'op' && rest.v === ')' ? 'This ")" has no matching "("' : `Unexpected ${describe(rest)}`;
      throw syntaxError(this.#src, rest.at, hint);
    }
    return e;
  }

  #expr(minPower: number): Expr {
    if (++this.#depth > MAX_DEPTH) {
      throw syntaxError(this.#src, this.#peek().at, `The expression nests deeper than ${MAX_DEPTH} levels`);
    }
    const entered = this.#depth;
    let left = this.#prefix();
    for (;;) {
      const token = this.#peek();
      if (token.t !== 'op' || !(token.v in BINARY_POWER)) break;
      const op = token.v as BinaryOp;
      const power = BINARY_POWER[op];
      if (power <= minPower) break;
      this.#next();
      // A chain like a + b + c nests to the left, so each link counts as a level too.
      if (++this.#depth > MAX_DEPTH) {
        throw syntaxError(this.#src, token.at, `The expression nests deeper than ${MAX_DEPTH} levels`);
      }
      const right = this.#expr(isRightAssoc(op) ? power - 1 : power);
      left = { k: 'bin', op, l: left, r: right, at: left.at ?? token.at };
      const after = this.#peek();
      if (isNonAssoc(op) && after.t === 'op' && BINARY_POWER[after.v as BinaryOp] === power) {
        throw syntaxError(
          this.#src,
          after.at,
          `Comparisons do not chain; write (a ${op} b) && (b ${after.v} c) instead`,
        );
      }
    }
    this.#depth = entered - 1;
    return left;
  }

  #prefix(): Expr {
    const token = this.#next();
    switch (token.t) {
      case 'num':
        return { k: 'num', v: token.v, at: token.at };
      case 'str':
        return { k: 'str', v: token.v, at: token.at };
      case 'color':
        return { k: 'color', v: token.v, at: token.at };
      case 'name': {
        const keyword = KEYWORDS[token.v];
        if (Object.hasOwn(KEYWORDS, token.v) && keyword !== undefined) return { ...keyword, at: token.at };
        if (this.#isOp(this.#peek(), '(')) {
          this.#next();
          const args = this.#items(')', 'to close the call');
          return { k: 'call', name: token.v, args, at: token.at };
        }
        return { k: 'id', name: token.v, at: token.at };
      }
      case 'op':
        if (token.v === '-' || token.v === '!') {
          return { k: 'un', op: token.v, arg: this.#expr(UNARY_POWER), at: token.at };
        }
        if (token.v === '(') {
          if (this.#isOp(this.#peek(), ')')) throw syntaxError(this.#src, token.at, 'Empty parentheses');
          const inner = this.#expr(0);
          this.#expect(')', 'to close the parenthesis');
          return inner;
        }
        if (token.v === '[') return { k: 'list', items: this.#items(']', 'to close the list'), at: token.at };
        throw syntaxError(this.#src, token.at, `Expected a value, found ${describe(token)}`);
      case 'eof':
        throw syntaxError(this.#src, token.at, 'The expression ends too early; a value is missing');
    }
  }

  /** Comma-separated expressions up to the closing token, which is consumed. */
  #items(close: string, context: string): Expr[] {
    const items: Expr[] = [];
    if (this.#isOp(this.#peek(), close)) {
      this.#next();
      return items;
    }
    for (;;) {
      items.push(this.#expr(0));
      const token = this.#peek();
      if (this.#isOp(token, ',')) {
        this.#next();
        if (this.#isOp(this.#peek(), close)) {
          throw syntaxError(this.#src, this.#peek().at, 'A value is missing after the last ","');
        }
        continue;
      }
      this.#expect(close, context);
      return items;
    }
  }
}

/** Parse an expression. Throws OMNI_SCENE_EXPR_SYNTAX with line, column and an excerpt. */
export function parseExpr(src: string): Expr {
  if (typeof src !== 'string') throw syntaxError('', 0, 'An expression must be text');
  if (src.length > MAX_SOURCE)
    throw syntaxError(src, MAX_SOURCE, `The expression is longer than ${MAX_SOURCE} characters`);
  return new Parser(src).parseAll();
}
