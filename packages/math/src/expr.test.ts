import { describe, expect, it } from 'vitest';
import { compileExpr, evalExpr } from './expr.ts';

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

describe('math expressions', () => {
  it('follows the usual precedence, with a right-associative power above unary minus', () => {
    expect(evalExpr('1 + 2 * 3', {})).toBe(7);
    expect(evalExpr('(1 + 2) * 3', {})).toBe(9);
    expect(evalExpr('2 ^ 3 ^ 2', {})).toBe(512);
    expect(evalExpr('-2 ^ 2', {})).toBe(-4);
    expect(evalExpr('2 ** 3', {})).toBe(8);
    expect(evalExpr('7 % 4 - 10 / 4', {})).toBe(0.5);
    expect(evalExpr('-x^2', { x: 3 })).toBe(-9);
  });

  it('multiplies a number by a following name or parenthesis', () => {
    expect(evalExpr('2x^2', { x: 3 })).toBe(18);
    expect(evalExpr('3(x + 1)', { x: 1 })).toBe(6);
    expect(evalExpr('2pi', {})).toBeCloseTo(2 * Math.PI, 12);
  });

  it('has the constants and functions it lists', () => {
    expect(evalExpr('sin(pi / 2) + cos(0) + tan(0)', {})).toBe(2);
    expect(evalExpr('ln(e) + log10(100) + log2(8) + sqrt(16) + abs(-2)', {})).toBe(1 + 2 + 3 + 4 + 2);
    expect(evalExpr('min(3, 1, 2) + max(1, 5) + clamp(9, 0, 4) + mod(-1, 3)', {})).toBe(1 + 5 + 4 + 2);
    expect(evalExpr('atan2(1, 1)', {})).toBeCloseTo(Math.PI / 4, 12);
    expect(evalExpr('smoothstep(0, 1, 0.5) + step(1, 2) + frac(2.25)', {})).toBe(0.5 + 1 + 0.25);
    expect(evalExpr('lerp(a, b, 0.25)', { a: 4, b: 8 })).toBe(5);
  });

  it('gives poles and undefined values as non-finite numbers, not errors', () => {
    expect(evalExpr('1 / x', { x: 0 })).toBe(Number.POSITIVE_INFINITY);
    expect(Number.isNaN(evalExpr('sqrt(x)', { x: -1 }))).toBe(true);
  });

  it('compiles once per source and names, and reads the scope at call time', () => {
    const f = compileExpr('a * x', ['a', 'x']);
    expect(compileExpr('a * x', ['a', 'x'])).toBe(f);
    expect(f({ a: 2, x: 5 })).toBe(10);
    expect(f({ a: 3, x: 5 })).toBe(15);
  });

  it('reports syntax errors, unknown names and argument counts with a position', () => {
    expect(code(() => compileExpr('', []))).toBe('OMNI_MATH_BAD_EXPR');
    expect(code(() => compileExpr('1 +', []))).toBe('OMNI_MATH_BAD_EXPR');
    expect(code(() => compileExpr('(1', []))).toBe('OMNI_MATH_BAD_EXPR');
    expect(code(() => compileExpr('1 $ 2', []))).toBe('OMNI_MATH_BAD_EXPR');
    expect(code(() => compileExpr('sin', []))).toBe('OMNI_MATH_BAD_EXPR');
    expect(code(() => compileExpr('atan2(1)', []))).toBe('OMNI_MATH_BAD_EXPR');
    expect(code(() => compileExpr('Math.random()', []))).toBe('OMNI_MATH_BAD_EXPR');
    try {
      compileExpr('sinn(x)', ['x']);
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toMatch(/unknown function "sinn".*sin/);
      expect((error as { details: { position: number } }).details.position).toBe(0);
    }
    try {
      compileExpr('x + yy', ['x', 'y']);
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toMatch(/unknown name "yy"/);
      expect((error as { details: { position: number } }).details.position).toBe(4);
    }
  });
});
