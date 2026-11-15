import { describe, expect, it } from 'vitest';
import { composition, createRegistry, evaluate, OmniError, rect, validateComposition } from './index.ts';

describe('expression languages', () => {
  const registry = createRegistry();
  registry.registerExprLanguage({
    lang: 'test',
    compile: (src, path) => {
      if (src === 'bad') throw new OmniError('OMNI_CORE_BAD_VALUE', 'bad source', { path });
      const k = Number(src);
      return (ctx) => ctx.t * k;
    },
  });
  const scene = (src: string) =>
    composition({
      id: 'x',
      width: 100,
      height: 100,
      fps: 10,
      duration: 1,
      registry,
      check: false,
      children: [rect({ id: 'r', fill: '#fff', x: { kind: 'expr', lang: 'test', src } })],
    });

  it('compile expressions through the registry and evaluate them', () => {
    const op = evaluate(scene('10'), 0.5, { registry }).ops[0] as { matrix: number[] };
    expect(op.matrix[4]).toBe(5);
  });

  it('report compile errors at the prop path, and unknown languages', () => {
    expect(validateComposition(scene('bad'), { registry })[0]).toMatchObject({ path: 'nodes.r.props.x' });
    expect(validateComposition(scene('1'))[0]?.code).toBe('OMNI_CORE_EXPR_LANG');
  });

  it('refuse "ts" and a second definition of a name', () => {
    expect(() => registry.registerExprLanguage({ lang: 'ts', compile: () => () => 0 })).toThrow();
    expect(() => registry.registerExprLanguage({ lang: 'test', compile: () => () => 0 })).toThrow();
    expect(registry.exprLanguages()).toEqual(['test']);
  });
});
