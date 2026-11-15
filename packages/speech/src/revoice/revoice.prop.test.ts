/**
 * P5: re-voicing keeps the cue set, order and targets; only the times
 * change. The fake translator maps every word and keeps cue tokens in place;
 * the validator rejects any change to the cue multiset or order.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../../core/test/property.ts';
import { cueNode as cueArb, narrationScript } from '../../test/arbitraries.ts';
import { checkAsyncProperty } from '../../test/property.ts';
import { fakeProvider } from '../fake/fake-provider.ts';
import { narrate } from '../narrate/narrate.ts';
import type { NarrationTimed } from '../narrate/result.ts';
import type { Script, ScriptNode } from '../script/ast.ts';
import { printScript } from '../script/print.ts';
import { checkRevoice, cueTokens, fakeTranslator, revoice, revoiceProblem } from './revoice.ts';

const POOL = ['كل', 'شكل', 'نقطة', 'خط', 'deux', 'points', 'ligne', 'carré', 'neuf', '٤', '17', 'sur', 'لا'];

/** What must survive re-voicing: everything about a cue except its times and the word text. */
const signature = (t: NarrationTimed) => ({
  kind: t.kind,
  id: t.id,
  order: t.order,
  verb: t.verb,
  args: t.args,
  edge: t.edge,
  offset: t.offset,
  span: t.span,
});

const wordMap = fc
  .array(
    fc.oneof(
      { weight: 6, arbitrary: fc.constantFrom(...POOL) },
      { weight: 1, arbitrary: fc.constant('') },
      { weight: 1, arbitrary: fc.constant('deux mots') },
    ),
    {
      minLength: 1,
      maxLength: 30,
    },
  )
  .map((list) => (word: string) => {
    let h = 0;
    for (const c of word) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
    return list[h % list.length] as string;
  });

describe('P5: re-voicing keeps every cue', () => {
  it('keeps the cue set, order and targets, and only the times change', async () => {
    const provider = fakeProvider({ audio: 'silent', sampleRate: 8000 });
    let changed = 0;
    await checkAsyncProperty(
      fc.asyncProperty(
        narrationScript,
        wordMap,
        fc.constantFrom('ar', 'fr', 'en'),
        fc.constantFrom(0.5, 0.8, 1, 1.3, 2),
        async (ast, map, to, speed) => {
          const before = await narrate(ast, { provider, lang: 'en' });
          const after = await revoice(ast, { provider, translator: fakeTranslator(map), from: 'en', to, speed });
          expect(cueTokens(after.ast)).toEqual(cueTokens(ast));
          expect(after.narration.cues.map(signature)).toEqual(before.cues.map(signature));
          expect(after.narration.marks.map(signature)).toEqual(before.marks.map(signature));
          expect(after.narration.lang).toBe(to);
          const times = (n: typeof before) => [...n.cues, ...n.marks].map((c) => c.start);
          if (JSON.stringify(times(after.narration)) !== JSON.stringify(times(before))) changed++;
        },
      ),
    );
    expect(changed).toBeGreaterThan(50);
  });

  it('rejects any change to the cue tokens: dropped, added, duplicated, edited or reordered', () => {
    type Mutation = 'drop' | 'add' | 'duplicate' | 'edit' | 'swap';
    checkProperty(
      fc.property(
        narrationScript,
        fc.constantFrom<Mutation>('drop', 'add', 'duplicate', 'edit', 'swap'),
        fc.nat(),
        fc.nat(),
        cueArb,
        (ast, mutation, a, b, extra) => {
          const tokens = ast.body
            .map((n, i) => [n, i] as const)
            .filter(([n]) => n.type !== 'text' && n.type !== 'direction');
          fc.pre(tokens.length >= (mutation === 'swap' ? 2 : mutation === 'add' ? 0 : 1));
          const body: ScriptNode[] = [...ast.body];
          const pickIndex = (k: number) => (tokens[k % tokens.length] as readonly [ScriptNode, number])[1];
          if (mutation === 'drop') body.splice(pickIndex(a), 1);
          else if (mutation === 'add') body.splice(a % (body.length + 1), 0, extra);
          else if (mutation === 'duplicate') body.splice(pickIndex(a), 0, ast.body[pickIndex(a)] as ScriptNode);
          else if (mutation === 'edit') {
            const i = pickIndex(a);
            const node = body[i] as ScriptNode;
            body[i] =
              node.type === 'cue'
                ? { ...node, args: [...node.args, 'changed'] }
                : node.type === 'pause'
                  ? { ...node, seconds: node.seconds === 1 ? 2 : 1 }
                  : node.type === 'mark'
                    ? { ...node, name: `${node.name}x` }
                    : node.type === 'turn'
                      ? { ...node, speaker: `${node.speaker}x` }
                      : node;
          } else {
            const i = pickIndex(a);
            const j = pickIndex(a + 1 + (b % (tokens.length - 1)));
            [body[i], body[j]] = [body[j] as ScriptNode, body[i] as ScriptNode];
          }
          const mutated: Script = { type: 'script', body };
          const same = JSON.stringify(cueTokens(mutated)) === JSON.stringify(cueTokens(ast));
          fc.pre(!same);
          const problem = revoiceProblem(ast, mutated);
          expect(problem?.code).toBe('OMNI_SPEECH_REVOICE_CUES');
          expect(() => checkRevoice(ast, mutated)).toThrow();
        },
      ),
      { numRuns: 300 },
    );
  });

  it('refuses a translator that broke a cue, before any synthesis', async () => {
    let calls = 0;
    const inner = fakeProvider();
    const provider = {
      ...inner,
      synthesize: (r: Parameters<typeof inner.synthesize>[0]) => {
        calls++;
        return inner.synthesize(r);
      },
    };
    const script = 'Every shape {show dot}starts {pause 0.2}here.';
    await expect(
      revoice(script, { provider, translator: () => 'كل شكل {show circle}يبدأ {pause 0.2}هنا.', to: 'ar' }),
    ).rejects.toMatchObject({
      code: 'OMNI_SPEECH_REVOICE_CUES',
      details: { missing: ['{show dot}'], added: ['{show circle}'] },
    });
    await expect(
      revoice(script, { provider, translator: () => 'كل {pause 0.2} شكل {show dot} هنا.', to: 'ar' }),
    ).rejects.toThrow(/reordered/);
    await expect(revoice(script, { provider, translator: () => 'كل {show dot', to: 'ar' })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_UNCLOSED',
    });
    expect(calls).toBe(0);
    const ok = await revoice(script, {
      provider,
      translator: fakeTranslator({ every: 'كل', shape: 'شكل', starts: 'يبدأ', 'here.': 'هنا.' }),
      to: 'ar',
    });
    expect(ok.script).toBe('كل شكل {show dot}يبدأ {pause 0.2}هنا.');
    expect(printScript(ok.ast)).toBe(ok.script);
    expect(calls).toBe(2);
  });
});
