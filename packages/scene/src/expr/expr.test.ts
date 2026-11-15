import { describe, expect, it } from 'vitest';
import { fakeContext } from '../../test/context.ts';
import { stripPositions } from './ast.ts';
import { compileExpr } from './language.ts';
import { parseExpr } from './parser.ts';
import { printExpr } from './printer.ts';

const run = (src: string, options: Parameters<typeof fakeContext>[0] = {}): unknown =>
  compileExpr(src)(fakeContext(options));
const canon = (src: string): string => printExpr(parseExpr(src));
const failure = (fn: () => unknown): { code: string; message: string; details?: Record<string, unknown> } => {
  try {
    fn();
  } catch (error) {
    return error as never;
  }
  throw new Error('expected an error');
};

describe('parser and printer', () => {
  it('follows precedence: ^ over unary minus over * over + over comparisons over && over ||', () => {
    expect(run('-2 ^ 2')).toBe(-4);
    expect(run('2 ^ 3 ^ 2')).toBe(512);
    expect(run('1 + 2 * 3 - 4 / 2')).toBe(5);
    expect(run('1 < 2 && 3 >= 3 || false')).toBe(true);
    expect(run('(1 + 2) * 3')).toBe(9);
    expect(run('10 - 4 - 3')).toBe(3);
  });

  it('prints canonically with only the parentheses precedence needs', () => {
    expect(canon('(1+2)*3')).toBe('(1 + 2) * 3');
    expect(canon('1+(2*3)')).toBe('1 + 2 * 3');
    expect(canon('a-(b-c)'.replace(/[abc]/g, 't'))).toBe('t - (t - t)');
    expect(canon('(2^3)^2')).toBe('(2 ^ 3) ^ 2');
    expect(canon('2^(-1)')).toBe('2 ^ (-1)');
    expect(canon('if( t>1 ,"a", \'b\' )')).toBe("if(t > 1, 'a', 'b')");
    expect(canon('[1,2 , 3]')).toBe('[1, 2, 3]');
    expect(canon('#FFAA00')).toBe('#ffaa00');
    expect(canon('.5 + 1e3')).toBe('0.5 + 1000');
  });

  it('round-trips the AST through the printer', () => {
    for (const src of [
      '-(-t)',
      '!(t > 1)',
      'lerp(0, [1, 2], 0.5)',
      "'it\\'s' + 'x'",
      '(1 < 2) == true',
      'sin(t) ^ 2',
    ]) {
      const ast = stripPositions(parseExpr(src));
      expect(stripPositions(parseExpr(printExpr(ast)))).toEqual(ast);
    }
  });

  it('reports syntax errors with line, column and an excerpt', () => {
    const e = failure(() => parseExpr('1 + * 2'));
    expect(e.code).toBe('OMNI_SCENE_EXPR_SYNTAX');
    expect(e.message).toContain('column 5');
    expect(e.message).toContain('1 + * 2\n    ^');
    expect(e.details).toMatchObject({ offset: 4, line: 1, column: 5 });
    expect(failure(() => parseExpr('sin(t')).message).toContain('Expected ")"');
    expect(failure(() => parseExpr('1 < 2 < 3')).message).toContain('Comparisons do not chain');
    expect(failure(() => parseExpr("'open")).message).toContain('no closing quote');
    expect(failure(() => parseExpr('0.5s')).message).toContain('units are not part');
    expect(failure(() => parseExpr('t ? 1 : 2')).message).toContain('if(condition, then, else)');
    expect(failure(() => parseExpr('x = 1')).message).toContain('Use == to compare');
    expect(failure(() => parseExpr('')).message).toContain('empty');
    expect(failure(() => parseExpr('1 +\n  * 2')).message).toContain('line 2, column 3');
  });

  it('refuses member access, indexing and deep nesting', () => {
    expect(failure(() => parseExpr('Math.sin(t)')).message).toContain('no member access');
    expect(failure(() => parseExpr('t["constructor"]')).code).toBe('OMNI_SCENE_EXPR_SYNTAX');
    expect(failure(() => parseExpr(`${'('.repeat(150)}1${')'.repeat(150)}`)).message).toContain('nests deeper');
    expect(failure(() => parseExpr(Array(200).fill('1').join(' + '))).message).toContain('nests deeper');
  });
});

describe('interpreter', () => {
  it('reads the context variables', () => {
    expect(run('t * 2 + frame', { t: 2, frame: 60 })).toBe(64);
    expect(run('[width, height, fps, duration]')).toEqual([1920, 1080, 30, 4]);
    expect(run('TAU / PI')).toBe(2);
  });

  it('has vectors, colors and text', () => {
    expect(run('[1, 2] * 2 + [0.5, 0.5]')).toEqual([2.5, 4.5]);
    expect(run('#ff0000')).toEqual([1, 0, 0, 1]);
    expect(run('lerp(#000000, #ffffff, 0.5)')).toEqual([0.5, 0.5, 0.5, 1]);
    expect(run('alpha(#ffffff, 0.25)')).toEqual([1, 1, 1, 0.25]);
    expect(run("fixed(t * 100, 1) + '%'", { t: 0.4567 })).toBe('45.7%');
    expect(run('fixed(-0.001, 1)')).toBe('0.0');
    expect((run('mix(#ff0000, #0000ff, 0.5)') as number[]).length).toBe(4);
  });

  it('evaluates if() lazily and needs booleans', () => {
    expect(run('if(t > 1, 10, 1 / 0)', { t: 2 })).toBe(10);
    expect(run("if(t > 1, 'late', 'early')", { t: 0.5 })).toBe('early');
    const e = failure(() => run('if(1, 2, 3)'));
    expect(e.code).toBe('OMNI_SCENE_EXPR_TYPE');
    expect(e.message).toContain('needs true or false');
  });

  it('has the whitelisted helpers', () => {
    expect(run('clamp(5, 0, 1)')).toBe(1);
    expect(run('lerp(10, 20, 0.25)')).toBe(12.5);
    expect(run('invlerp(10, 20, 15)')).toBe(0.5);
    expect(run('remap(5, 0, 10, 100, 200)')).toBe(150);
    expect(run("ease('linear', 0.3)")).toBeCloseTo(0.3);
    expect(run("ease('cubic-in', 0.5)")).toBeCloseTo(0.125);
    expect(run('smoothstep(0, 1, 0.5)')).toBe(0.5);
    expect(run('min(3, 1, 2) + max([4, 9, 2])')).toBe(10);
    expect(run('mod(-1, 3)')).toBe(2);
    expect(run('round(1.26, 0.1)')).toBeCloseTo(1.3);
    expect(run('get([4, 5, 6], 2)')).toBe(6);
    expect(run('len([3, 4])')).toBe(5);
    expect(run('anchor("a0") + anchor("a0", "end")')).toBe(2.5);
    expect(run("prop('width') / 2")).toBe(100);
    expect(run("prop('other', 'x')", { others: { other: { x: 7 } } })).toBe(7);
    expect(run("theme('spacing') * 2")).toBe(16);
    expect(run("theme('missing', 3)")).toBe(3);
  });

  it('draws randomness and noise from core rng, the same on every evaluation', () => {
    const a = run('[rng(), rng(), rng(frame), noise(t), noise(t, 2), wiggle(2, 10, 3)]');
    const b = run('[rng(), rng(), rng(frame), noise(t), noise(t, 2), wiggle(2, 10, 3)]');
    expect(a).toEqual(b);
    const [r1, r2] = a as number[];
    expect(r1).not.toBe(r2);
    expect(run('rng()', { node: 'other' })).not.toBe(r1);
    expect(run('noise(3)')).toBe(0);
    for (let x = -3; x < 3; x += 0.37) {
      const v = run(`noise(${x.toFixed(2)})`) as number;
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      expect(Math.abs(run(`wiggle(1.5, 4, 2)`, { t: x }) as number)).toBeLessThanOrEqual(4);
    }
  });

  it('reports unknown names and wrong argument counts at compile time, with a suggestion', () => {
    const e = failure(() => compileExpr('lerp(0, 1) + sni(t) + tme', 'children[0].x'));
    expect(e.code).toBe('OMNI_SCENE_EXPR_ARITY');
    expect((e as { path?: string }).path).toBe('children[0].x');
    const all = ((e.details?.issues ?? []) as { code: string; message: string }[]).map((i) => i.message);
    expect(all).toHaveLength(3);
    expect(all[1]).toContain('Did you mean "sin"?');
    expect(all[2]).toContain('Did you mean "time"?');
    expect(failure(() => compileExpr('sin + 1')).message).toContain('is a function; call it as sin(x)');
  });

  it('reports type errors while evaluating, with the column', () => {
    const e = failure(() => run("1 + 'a'"));
    expect(e.code).toBe('OMNI_SCENE_EXPR_TYPE');
    expect(e.message).toContain('fixed(x, digits)');
    expect(failure(() => run('[1, 2] + [1, 2, 3]')).message).toContain('lists of 2 and 3');
    expect(failure(() => run("ease('wobble', 0.5)")).message).toContain('no easing "wobble"');
    expect(failure(() => run('anchor("zz")')).code).toBe('OMNI_CORE_UNKNOWN_ANCHOR');
    expect(failure(() => run("theme('missing')")).message).toContain('give a fallback');
    expect(failure(() => run('sin(t) + !t')).message).toMatch(/column 10/);
  });
});

describe('sandbox', () => {
  const HOSTILE = [
    'constructor',
    '__proto__',
    'prototype',
    'globalThis',
    'eval',
    'Function',
    'process',
    'this',
    'require',
    'toString',
  ];

  it('knows no host names, as variables or functions', () => {
    for (const name of HOSTILE) {
      expect(failure(() => compileExpr(name)).code).toBe('OMNI_SCENE_EXPR_UNKNOWN');
      expect(failure(() => compileExpr(`${name}()`)).code).toBe('OMNI_SCENE_EXPR_UNKNOWN');
      expect(failure(() => compileExpr(`${name}('1 + 1')`)).code).toBe('OMNI_SCENE_EXPR_UNKNOWN');
    }
  });

  it('never hands back a host object through prop, theme or anchor lookups', () => {
    for (const name of HOSTILE) {
      expect(failure(() => run(`prop('${name}')`)).code).toBe('OMNI_SCENE_EXPR_TYPE');
      expect(failure(() => run(`theme('${name}')`)).code).toBe('OMNI_SCENE_EXPR_TYPE');
      expect(run(`theme('${name}', 1)`)).toBe(1);
      expect(failure(() => run(`anchor('${name}')`)).code).toBe('OMNI_CORE_UNKNOWN_ANCHOR');
      expect(failure(() => run(`prop('${name}', 'x')`)).code).toBe('OMNI_CORE_UNKNOWN_NODE');
      expect(failure(() => run(`prop('other', '${name}')`, { others: { other: { x: 1 } } })).code).toBe(
        'OMNI_CORE_UNKNOWN_PROP',
      );
      expect(failure(() => run(`rng('${name}') + ease('${name}', 0.5)`)).code).toBe('OMNI_SCENE_EXPR_TYPE');
    }
  });

  it('copies values in, so a theme object cannot be reached or changed', () => {
    const theme = { box: { nested: [1, 2] } };
    const out = run("if(true, theme('box'), 0)", { theme }) as { nested: number[] };
    expect(out).toEqual(theme.box);
    expect(out).not.toBe(theme.box);
  });
});
