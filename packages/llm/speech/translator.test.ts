import {
  cueTokens,
  fakeProvider,
  fakeTranslator,
  narrate,
  parseScript,
  printScript,
  revoice,
  stripLocs,
} from '@omni/speech';
import { describe, expect, it } from 'vitest';
import { type FakeReply, fakeLlm, type LlmResult } from '../src/index.ts';
import { modelTranslator } from './index.ts';

const SCRIPT = [
  '@host: [warmly] Every shape starts from a {show dot}point.{pause 0.3}',
  'Three make a {show tri ~}triangle, {glow tri @end +0.2s}then {mark proof}four make a square.',
  '@guest: Is that all?',
].join('\n');

const ARABIC: Record<string, string> = {
  every: 'كل',
  shape: 'شكل',
  starts: 'يبدأ',
  from: 'من',
  a: '',
  point: 'نقطة',
  three: 'ثلاث',
  make: 'تصنع',
  triangle: 'مثلثا',
  four: 'أربع',
  square: 'مربعا',
  is: 'هل',
  that: 'هذا',
  all: 'كل شيء',
};

/** What a careful model would send back: the narration in Arabic, every token where it was. */
const arabic = fakeTranslator(ARABIC);

function userScript(request: { messages: readonly { role: string; content?: unknown }[] }): string {
  const first = request.messages[0] as { content: string };
  return first.content;
}

const speech = () => fakeProvider({ audio: 'silent', sampleRate: 8000 });
const translate = (replies: (FakeReply | string)[] | ((script: string, call: number) => string)) =>
  fakeLlm({
    script: Array.isArray(replies) ? replies : (request, call) => replies(userScript(request as never), call),
  });

describe('modelTranslator', () => {
  it('round-trips a cue script from English to Arabic through the fake provider with every cue intact', async () => {
    const results: LlmResult[] = [];
    const llm = translate(
      (script) => arabic({ script, ast: stripLocs(parseScript(script)), from: 'en', to: 'ar' }) as string,
    );
    const original = await narrate(SCRIPT, { provider: speech(), lang: 'en' });
    const out = await revoice(SCRIPT, {
      provider: speech(),
      translator: modelTranslator({
        provider: llm,
        model: 'fake-model',
        effort: 'minimal',
        onResult: (r) => results.push(r),
      }),
      from: 'en',
      to: 'ar',
    });
    // The model was asked once, with the languages and the script.
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]?.system).toContain('English (en) to Arabic (ar)');
    expect(llm.requests[0]?.effort).toBe('minimal');
    expect(userScript(llm.requests[0] as never)).toBe(printScript(stripLocs(parseScript(SCRIPT))));
    expect(results).toHaveLength(1);
    // The cue tokens survived in order, the narration is Arabic, and the cues resolved on the new words.
    expect(cueTokens(out.ast)).toEqual(cueTokens(parseScript(SCRIPT)));
    expect(out.script).toMatch(/[\u0600-\u06FF]/);
    expect(out.script).not.toMatch(/\bshape\b/i);
    expect(out.narration.lang).toBe('ar');
    const key = (t: {
      kind: string;
      id: string;
      order: number;
      verb: string;
      args: readonly string[];
      edge: string;
      offset: number;
      span: boolean;
    }) => [t.kind, t.id, t.order, t.verb, t.args.join(' '), t.edge, t.offset, t.span].join('|');
    expect([...out.narration.cues, ...out.narration.marks].map(key)).toEqual(
      [...original.cues, ...original.marks].map(key),
    );
    expect(out.narration.words.length).toBeGreaterThan(5);
  });

  it('sends one repair request when a cue is dropped, naming the token, and accepts the fixed answer', async () => {
    const good = arabic({ script: SCRIPT, ast: stripLocs(parseScript(SCRIPT)), from: 'en', to: 'ar' }) as string;
    const dropped = good.replace('{show dot}', '');
    const llm = translate([dropped, good]);
    const translator = modelTranslator({ provider: llm, model: 'm' });
    const text = await translator({ script: SCRIPT, ast: stripLocs(parseScript(SCRIPT)), from: 'en', to: 'ar' });
    expect(text).toBe(good);
    expect(llm.requests).toHaveLength(2);
    const repair = llm.requests[1]?.messages ?? [];
    expect(repair.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect((repair[1] as { content: string }).content).toBe(dropped);
    const ask = (repair[2] as { content: string }).content;
    expect(ask).toContain('{show dot}');
    expect(ask).toContain('exactly these, in this order');
  });

  it('repairs an answer that is not a valid script (an unclosed cue)', async () => {
    const good = arabic({ script: SCRIPT, ast: stripLocs(parseScript(SCRIPT)), from: 'en', to: 'ar' }) as string;
    const llm = translate([good.replace('{show dot}', '{show dot'), good]);
    const text = await modelTranslator({ provider: llm, model: 'm' })({
      script: SCRIPT,
      ast: stripLocs(parseScript(SCRIPT)),
      from: 'en',
      to: 'ar',
    });
    expect(text).toBe(good);
    expect(((llm.requests[1]?.messages ?? [])[2] as { content: string }).content).toContain('not a valid cue script');
  });

  it("throws the validator's error after the one repair, and re-voicing never synthesizes", async () => {
    const wrong = 'كل شكل {show circle}يبدأ من نقطة.';
    const llm = translate([wrong, wrong]);
    let synthesized = 0;
    const inner = speech();
    const provider = {
      ...inner,
      synthesize: (r: Parameters<typeof inner.synthesize>[0]) => {
        synthesized++;
        return inner.synthesize(r);
      },
    };
    await expect(
      revoice('Every shape {show dot}starts here.', {
        provider,
        translator: modelTranslator({ provider: llm, model: 'm' }),
        from: 'en',
        to: 'ar',
      }),
    ).rejects.toMatchObject({ code: 'OMNI_SPEECH_REVOICE_CUES', details: { attempts: 2 } });
    expect(llm.requests).toHaveLength(2);
    expect(synthesized).toBe(0);
  });

  it('accepts an answer in a code fence', async () => {
    const good = arabic({ script: SCRIPT, ast: stripLocs(parseScript(SCRIPT)), from: 'en', to: 'ar' }) as string;
    const llm = translate([`\`\`\`text\n${good}\n\`\`\`\n`]);
    const text = await modelTranslator({ provider: llm, model: 'm' })({
      script: SCRIPT,
      ast: stripLocs(parseScript(SCRIPT)),
      from: 'en',
      to: 'ar',
    });
    expect(text).toBe(good);
    expect(llm.requests).toHaveLength(1);
  });

  it('does not call the model for a script with no narration, or when the language does not change', async () => {
    const llm = translate([]);
    const t = modelTranslator({ provider: llm, model: 'm' });
    const cues = '{show a}{pause 0.5}';
    expect(await t({ script: cues, ast: stripLocs(parseScript(cues)), from: 'en', to: 'ar' })).toBe(cues);
    expect(await t({ script: SCRIPT, ast: stripLocs(parseScript(SCRIPT)), from: 'en', to: 'en' })).toBe(SCRIPT);
    expect(llm.requests).toHaveLength(0);
  });
});
