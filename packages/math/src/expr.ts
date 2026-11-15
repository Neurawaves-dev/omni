/**
 * Math expressions for plots and constructions: `sin(x) / x`, `x^2 + y^2 - 4`,
 * `a*cos(t)`. Numbers, + - * / % ^ (power, right associative, so -2^2 is
 * -4), implicit products after a number (`2x`, `3(x+1)`, `2pi`), parentheses,
 * variables the caller names, the constants pi, e and tau, and a fixed list
 * of functions. Expressions compile once to closures (cached by source); there
 * is no eval, no assignment and no access to anything else, and evaluation is
 * plain arithmetic, so it is pure and deterministic.
 */
import { didYouMean } from '@omni/core';
import { mathError } from './errors.ts';

export type Scope = Readonly<Record<string, number>>;
type Fn = (scope: Scope) => number;

const FUNCTIONS: Record<string, { arity: number | [number, number]; fn: (...a: number[]) => number }> = {
  sin: { arity: 1, fn: Math.sin },
  cos: { arity: 1, fn: Math.cos },
  tan: { arity: 1, fn: Math.tan },
  asin: { arity: 1, fn: Math.asin },
  acos: { arity: 1, fn: Math.acos },
  atan: { arity: 1, fn: Math.atan },
  atan2: { arity: 2, fn: Math.atan2 },
  sinh: { arity: 1, fn: Math.sinh },
  cosh: { arity: 1, fn: Math.cosh },
  tanh: { arity: 1, fn: Math.tanh },
  sec: { arity: 1, fn: (x) => 1 / Math.cos(x) },
  csc: { arity: 1, fn: (x) => 1 / Math.sin(x) },
  cot: { arity: 1, fn: (x) => Math.cos(x) / Math.sin(x) },
  exp: { arity: 1, fn: Math.exp },
  ln: { arity: 1, fn: Math.log },
  log: { arity: 1, fn: Math.log },
  log10: { arity: 1, fn: Math.log10 },
  log2: { arity: 1, fn: Math.log2 },
  sqrt: { arity: 1, fn: Math.sqrt },
  cbrt: { arity: 1, fn: Math.cbrt },
  abs: { arity: 1, fn: Math.abs },
  sign: { arity: 1, fn: Math.sign },
  floor: { arity: 1, fn: Math.floor },
  ceil: { arity: 1, fn: Math.ceil },
  round: { arity: 1, fn: Math.round },
  frac: { arity: 1, fn: (x) => x - Math.floor(x) },
  min: { arity: [2, 8], fn: Math.min },
  max: { arity: [2, 8], fn: Math.max },
  pow: { arity: 2, fn: Math.pow },
  hypot: { arity: [2, 8], fn: Math.hypot },
  mod: { arity: 2, fn: (a, b) => a - b * Math.floor(a / b) },
  clamp: { arity: 3, fn: (x, lo, hi) => Math.min(Math.max(x, lo), hi) },
  lerp: { arity: 3, fn: (a, b, u) => a + (b - a) * u },
  step: { arity: 2, fn: (edge, x) => (x < edge ? 0 : 1) },
  smoothstep: {
    arity: 3,
    fn: (e0, e1, x) => {
      const u = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
      return u * u * (3 - 2 * u);
    },
  },
};

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

type Token = { kind: 'num' | 'name' | 'op' | 'end'; text: string; at: number };

const TOKEN = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|[-+*/%^(),]))/y;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(src);
    if (m === null) {
      if (src.slice(i).trim() === '') break;
      const at = i + (src.slice(i).length - src.slice(i).trimStart().length);
      fail(src, at, `unexpected "${src[at]}"`);
    }
    const at = TOKEN.lastIndex - m[0].trimStart().length;
    if (m[1] !== undefined) out.push({ kind: 'num', text: m[1], at });
    else if (m[2] !== undefined) out.push({ kind: 'name', text: m[2], at });
    else out.push({ kind: 'op', text: m[3] === '**' ? '^' : (m[3] as string), at });
    i = TOKEN.lastIndex;
  }
  out.push({ kind: 'end', text: '', at: src.length });
  return out;
}

function fail(src: string, at: number, what: string): never {
  const caret = `${src}\n${' '.repeat(at)}^`;
  throw mathError('OMNI_MATH_BAD_EXPR', `Expression "${src}": ${what} at position ${at}.\n${caret}`, {
    details: { src, position: at },
  });
}

class Parser {
  readonly #src: string;
  readonly #tokens: Token[];
  readonly #names: ReadonlySet<string>;
  #i = 0;

  constructor(src: string, names: ReadonlySet<string>) {
    this.#src = src;
    this.#tokens = tokenize(src);
    this.#names = names;
  }

  get #peek(): Token {
    return this.#tokens[this.#i] as Token;
  }

  #take(): Token {
    return this.#tokens[this.#i++] as Token;
  }

  #isOp(text: string): boolean {
    const t = this.#peek;
    return t.kind === 'op' && t.text === text;
  }

  parse(): Fn {
    if (this.#peek.kind === 'end') fail(this.#src, 0, 'empty expression');
    const fn = this.#sum();
    const rest = this.#tokens[this.#i] as Token;
    if (rest.kind !== 'end') fail(this.#src, rest.at, `unexpected "${rest.text}"`);
    return fn;
  }

  #sum(): Fn {
    let left = this.#product();
    while (this.#isOp('+') || this.#isOp('-')) {
      const op = this.#take().text;
      const right = this.#product();
      const l = left;
      left = op === '+' ? (s) => l(s) + right(s) : (s) => l(s) - right(s);
    }
    return left;
  }

  #product(): Fn {
    let left = this.#unary();
    while (true) {
      if (this.#isOp('*') || this.#isOp('/') || this.#isOp('%')) {
        const op = this.#take().text;
        const right = this.#unary();
        const l = left;
        left = op === '*' ? (s) => l(s) * right(s) : op === '/' ? (s) => l(s) / right(s) : (s) => l(s) % right(s);
        continue;
      }
      return left;
    }
  }

  #unary(): Fn {
    if (this.#isOp('-')) {
      this.#take();
      const inner = this.#unary();
      return (s) => -inner(s);
    }
    if (this.#isOp('+')) {
      this.#take();
      return this.#unary();
    }
    return this.#implicit();
  }

  /** A number directly followed by a name or a parenthesis multiplies it: 2x, 3(x + 1), 2x^2. */
  #implicit(): Fn {
    const start = this.#peek;
    let left = this.#power();
    if (start.kind !== 'num') return left;
    while (this.#peek.kind === 'name' || this.#isOp('(')) {
      const right = this.#power();
      const l = left;
      left = (s) => l(s) * right(s);
    }
    return left;
  }

  #power(): Fn {
    const base = this.#atom();
    if (!this.#isOp('^')) return base;
    this.#take();
    const exponent = this.#unary();
    return (s) => base(s) ** exponent(s);
  }

  #atom(): Fn {
    const t = this.#take();
    if (t.kind === 'num') {
      const v = Number(t.text);
      return () => v;
    }
    if (t.kind === 'op' && t.text === '(') {
      const inner = this.#sum();
      if (!this.#isOp(')')) fail(this.#src, this.#peek.at, 'expected ")"');
      this.#take();
      return inner;
    }
    if (t.kind === 'name') {
      if (this.#isOp('(')) return this.#call(t);
      const name = t.text;
      if (this.#names.has(name)) return (s) => s[name] as number;
      const constant = CONSTANTS[name];
      if (constant !== undefined) return () => constant;
      if (FUNCTIONS[name] !== undefined) fail(this.#src, t.at, `function "${name}" needs parentheses`);
      fail(
        this.#src,
        t.at,
        `unknown name "${name}"${didYouMean(name, [...this.#names, ...Object.keys(CONSTANTS), ...Object.keys(FUNCTIONS)])}`,
      );
    }
    return fail(this.#src, t.at, t.kind === 'end' ? 'unexpected end' : `unexpected "${t.text}"`);
  }

  #call(name: Token): Fn {
    const def = FUNCTIONS[name.text];
    if (def === undefined) {
      fail(this.#src, name.at, `unknown function "${name.text}"${didYouMean(name.text, Object.keys(FUNCTIONS))}`);
    }
    this.#take();
    const args: Fn[] = [];
    if (!this.#isOp(')')) {
      args.push(this.#sum());
      while (this.#isOp(',')) {
        this.#take();
        args.push(this.#sum());
      }
    }
    if (!this.#isOp(')')) fail(this.#src, this.#peek.at, 'expected ")" or ","');
    this.#take();
    const [lo, hi] = typeof def.arity === 'number' ? [def.arity, def.arity] : def.arity;
    if (args.length < lo || args.length > hi) {
      fail(this.#src, name.at, `${name.text} takes ${lo === hi ? lo : `${lo} to ${hi}`} arguments, got ${args.length}`);
    }
    const fn = def.fn;
    if (args.length === 1) {
      const [a] = args as [Fn];
      return (s) => fn(a(s));
    }
    if (args.length === 2) {
      const [a, b] = args as [Fn, Fn];
      return (s) => fn(a(s), b(s));
    }
    return (s) => fn(...args.map((a) => a(s)));
  }
}

const CACHE_LIMIT = 512;
const cache = new Map<string, Fn>();

/**
 * Compile an expression over the given variable names. Throws OMNI_MATH_BAD_EXPR for syntax errors, unknown
 * names and wrong argument counts. Compiled functions are cached by source and names.
 */
export function compileExpr(src: string, names: readonly string[]): Fn {
  const key = `${names.join(',')}|${src}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const fn = new Parser(src, new Set(names)).parse();
  cache.set(key, fn);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  return fn;
}

/** Evaluate an expression once. */
export function evalExpr(src: string, scope: Scope): number {
  return compileExpr(src, Object.keys(scope).sort())(scope);
}

/** The function names expressions may call. */
export const EXPR_FUNCTIONS: readonly string[] = Object.keys(FUNCTIONS).sort();
