/**
 * The provider contract against the fake provider, a standalone module and
 * deliberately broken providers. Set OMNI_PROVIDER_CONTRACT_MODULE to a
 * provider spec (for example module:/path/to/index.ts) to run it against that
 * provider too.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fakeProvider } from '../src/fake/fake-provider.ts';
import { collectStream } from '../src/provider/collect.ts';
import type { SpeechEvent, SpeechProvider, SpeechRequest } from '../src/provider/types.ts';
import createStandalone from '../test/provider-modules/standalone.ts';
import { type ContractReport, loadProvider, runProviderContract } from './index.ts';

const MODULES = fileURLToPath(new URL('../test/provider-modules/', import.meta.url));
const NAMES = [
  'shape',
  'stream events',
  'synthesize',
  'word timings',
  'no word timing',
  'transcribe',
  'voices',
  'errors',
];

const failed = (report: ContractReport) => report.failures.map((c) => `${c.name}: ${c.error}`);

describe('runProviderContract', () => {
  it('passes for the fake provider, in English, French and Arabic', async () => {
    const report = await runProviderContract(fakeProvider());
    expect(failed(report)).toEqual([]);
    expect(report.checks.map((c) => c.name)).toEqual(NAMES);
    expect(report.checks.filter((c) => c.skipped)).toEqual([]);
    for (const [lang, text] of [
      ['fr', 'Chaque forme commence par un point.'],
      ['ar', 'كل شكل يبدأ من نقطة.'],
    ] as const) {
      expect(failed(await runProviderContract(fakeProvider(), { lang, text })), lang).toEqual([]);
    }
  });

  it('passes for the fake without word timings, timing words by transcription', async () => {
    const report = await runProviderContract(fakeProvider({ timing: 'none' }));
    expect(failed(report)).toEqual([]);
    expect(report.checks.find((c) => c.name === 'word timings')?.skipped).toBe(true);
    expect(report.checks.find((c) => c.name === 'transcribe')?.skipped).toBeUndefined();
  });

  it('passes for a standalone module loaded with loadProvider, and fails it unwrapped', async () => {
    const report = await runProviderContract(await loadProvider(`module:${MODULES}standalone.ts`));
    expect(failed(report)).toEqual([]);
    expect(report.checks.find((c) => c.name === 'transcribe')).toMatchObject({ ok: true, skipped: true });
    // Without loadProvider its errors are plain Errors, which the contract does not accept.
    const raw = await runProviderContract(createStandalone() as unknown as SpeechProvider);
    expect(raw.failures.map((c) => c.name)).toEqual(['errors']);
    expect(raw.failures[0]?.error).toContain('not an OmniError');
  });

  it('names what a broken provider gets wrong', async () => {
    const fake = fakeProvider();
    const mutate = (
      edit: (events: SpeechEvent[]) => SpeechEvent[],
      fix: (request: SpeechRequest) => SpeechRequest = (r) => r,
    ): SpeechProvider => {
      async function* stream(request: SpeechRequest): AsyncGenerator<SpeechEvent> {
        const events: SpeechEvent[] = [];
        for await (const e of fake.stream(fix(request))) events.push(e);
        yield* edit(events);
      }
      return {
        id: 'mutant',
        capabilities: fake.capabilities,
        stream,
        synthesize: (request) => collectStream(stream(request)),
      };
    };
    const late = await runProviderContract(
      mutate((events) =>
        events.map((e) =>
          e.type === 'words'
            ? { ...e, words: e.words.map((w) => ({ ...w, start: w.start + 60, end: w.end + 60 })) }
            : e,
        ),
      ),
    );
    expect(late.failures.map((c) => c.name)).toEqual(['word timings']);
    expect(late.failures[0]?.error).toContain('after the audio');
    const reordered = await runProviderContract(
      mutate((events) => [events[1] as SpeechEvent, events[0] as SpeechEvent, ...events.slice(2)]),
    );
    expect(reordered.failures.map((c) => c.name)).toContain('stream events');
    const lenient = await runProviderContract(
      mutate(
        (events) => events,
        (request) => (request.text.trim() === '' ? { ...request, text: 'fine' } : request),
      ),
    );
    expect(lenient.failures.map((c) => c.name)).toEqual(['errors']);
    expect(lenient.failures[0]?.error).toContain('empty text was accepted');
    const shapeless = await runProviderContract({ id: 'x' } as unknown as SpeechProvider);
    expect(shapeless.failures.map((c) => c.name)).toEqual(NAMES);
  });

  const spec = process.env.OMNI_PROVIDER_CONTRACT_MODULE;
  it.runIf(spec !== undefined && spec !== '')(`passes for ${spec}`, async () => {
    const provider = await loadProvider(spec);
    for (const [lang, text] of [
      ['en', 'Every shape starts from a point.'],
      ['fr', 'Chaque forme commence par un point.'],
      ['ar', 'كل شكل يبدأ من نقطة.'],
    ] as const) {
      const report = await runProviderContract(provider, { lang, text });
      expect(failed(report), lang).toEqual([]);
    }
  });
});
