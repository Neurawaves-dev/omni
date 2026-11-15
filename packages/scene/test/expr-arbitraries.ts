/** fast-check generators for expression trees and sources. */
import fc from 'fast-check';
import type { BinaryOp, Expr } from '../src/expr/ast.ts';

const KEYWORDS = new Set(['true', 'false', 'null']);
const BINARY: BinaryOp[] = ['||', '&&', '==', '!=', '<', '<=', '>', '>=', '+', '-', '*', '/', '%', '^'];

const name = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,6}$/).filter((n) => !KEYWORDS.has(n));
const hexColor = fc
  .constantFrom(3, 4, 6, 8)
  .chain((n) => fc.array(fc.constantFrom(...'0123456789abcdef'), { minLength: n, maxLength: n }))
  .map((digits) => `#${digits.join('')}`);
const number = fc
  .oneof(
    fc.double({ min: 0, max: 1e6, noNaN: true }),
    fc.integer({ min: 0, max: 1000 }),
    fc.double({ min: 0, noNaN: true, noDefaultInfinity: true }),
  )
  .map((v) => (Object.is(v, -0) ? 0 : v));

/** Any syntactically valid tree, positions left out. Names and arity are not checked. */
export const anyExpr: fc.Arbitrary<Expr> = fc.letrec<{ e: Expr }>((tie) => ({
  e: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    number.map((v): Expr => ({ k: 'num', v })),
    fc.string({ unit: 'binary', maxLength: 8 }).map((v): Expr => ({ k: 'str', v })),
    fc.boolean().map((v): Expr => ({ k: 'bool', v })),
    fc.constant<Expr>({ k: 'null' }),
    hexColor.map((v): Expr => ({ k: 'color', v })),
    name.map((n): Expr => ({ k: 'id', name: n })),
    fc.array(tie('e'), { maxLength: 3 }).map((items): Expr => ({ k: 'list', items })),
    fc.tuple(fc.constantFrom<'-' | '!'>('-', '!'), tie('e')).map(([op, arg]): Expr => ({ k: 'un', op, arg })),
    fc.tuple(fc.constantFrom(...BINARY), tie('e'), tie('e')).map(([op, l, r]): Expr => ({ k: 'bin', op, l, r })),
    fc.tuple(name, fc.array(tie('e'), { maxLength: 3 })).map(([n, args]): Expr => ({ k: 'call', name: n, args })),
  ),
})).e;

/** Well-typed numeric expressions over the whitelisted functions, as source text. */
export const numericSource: fc.Arbitrary<string> = fc.letrec<{ n: string; b: string }>((tie) => ({
  n: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.double({ min: -100, max: 100, noNaN: true }).map((v) => `(${v})`),
    fc.constantFrom('t', 'time', 'frame', 'fps', 'width', 'PI', 'rng()', 'rng(frame)', "rng('k')", 'noise(t)'),
    fc
      .tuple(fc.constantFrom('+', '-', '*', '/', '%', '^'), tie('n'), tie('n'))
      .map(([op, a, b]) => `(${a} ${op} ${b})`),
    fc
      .tuple(fc.constantFrom('sin', 'cos', 'abs', 'floor', 'sqrt', 'exp', 'fract', 'sign'), tie('n'))
      .map(([f, a]) => `${f}(${a})`),
    fc.tuple(tie('n'), tie('n'), tie('n')).map(([a, b, c]) => `lerp(${a}, ${b}, ${c})`),
    fc.tuple(tie('n'), tie('n'), tie('n')).map(([a, b, c]) => `clamp(${a}, ${b}, ${c})`),
    fc.tuple(tie('n'), tie('n')).map(([a, b]) => `noise(${a}, ${b})`),
    fc.tuple(tie('n'), tie('n')).map(([a, b]) => `wiggle(${a}, ${b}, 2)`),
    fc.tuple(tie('n'), tie('n')).map(([a, b]) => `min(${a}, ${b}) + max(${a}, ${b})`),
    tie('n').map((a) => `ease('cubic-in-out', ${a})`),
    fc.tuple(tie('b'), tie('n'), tie('n')).map(([c, a, b]) => `if(${c}, ${a}, ${b})`),
    tie('n').map((a) => `-${a}`),
  ),
  b: fc.oneof(
    { depthSize: 'small' },
    fc.boolean().map(String),
    fc
      .tuple(fc.constantFrom('<', '<=', '>', '>=', '==', '!='), tie('n'), tie('n'))
      .map(([op, a, b]) => `(${a} ${op} ${b})`),
    fc.tuple(fc.constantFrom('&&', '||'), tie('b'), tie('b')).map(([op, a, b]) => `(${a} ${op} ${b})`),
    tie('b').map((a) => `!${a}`),
  ),
})).n;

/** Hostile tokens: host names, member access, indexing, quotes and stray characters. */
const HOSTILE = [
  'constructor',
  '__proto__',
  'prototype',
  'globalThis',
  'eval',
  'Function',
  'process',
  'this',
  'window',
  'require',
  'import',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'setTimeout',
  'Date',
  'Math',
  'Object',
];
const TOKENS = [
  ...HOSTILE,
  ...HOSTILE.map((h) => `'${h}'`),
  '.',
  '[',
  ']',
  '(',
  ')',
  ',',
  '+',
  '=',
  '=>',
  '`',
  '${',
  '}',
  ';',
  'new',
  'prop',
  'theme',
  'anchor',
  'rng',
  'if',
  't',
  '1',
  "'a'",
  '"b"',
  '\\',
  '#',
];

export const hostileSource: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...TOKENS), { minLength: 1, maxLength: 12 })
  .chain((tokens) => fc.constantFrom(tokens.join(''), tokens.join(' ')));

/** Small valid calls that reach for host names through the lookup functions. */
export const lookupSource: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(
      "prop('%')",
      "prop('%', 'x')",
      "prop('other', '%')",
      "theme('%')",
      "theme('%', 0)",
      "anchor('%')",
      "rng('%')",
    ),
    fc.constantFrom(...HOSTILE),
  )
  .map(([template, host]) => template.replace('%', host));
