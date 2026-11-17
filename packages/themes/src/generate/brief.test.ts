import { OmniError } from '@omni/core';
import { fakeLlm, validateSchema } from '@omni/llm';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sampleInput } from '../../test/fixtures.ts';
import { BUILTIN_THEMES, checkContrast, defineTheme } from '../index.ts';
import type { ThemeInput } from '../types.ts';
import { generateTheme, generatorSchema } from './brief.ts';

const answer = (input: ThemeInput = sampleInput()): string => JSON.stringify(input);
const MODEL = 'fake-model';

/** A sample whose muted text and accent sit almost on the bg: it fails AA until repaired. */
function lowContrast(): ThemeInput {
  const input = sampleInput();
  return { ...input, colors: { ...input.colors, muted: '#1d2430', accent: '#20293a', ink: '#2a3342' } };
}

async function failure(run: Promise<unknown>): Promise<OmniError> {
  try {
    await run;
  } catch (error) {
    expect(error).toBeInstanceOf(OmniError);
    return error as OmniError;
  }
  throw new Error('expected the call to throw');
}

describe('generatorSchema', () => {
  it('accepts every built-in theme and a theme written by hand', () => {
    const schema = generatorSchema();
    for (const theme of BUILTIN_THEMES) {
      expect(validateSchema(schema, theme), theme.id).toEqual({ ok: true });
    }
    expect(validateSchema(schema, sampleInput())).toEqual({ ok: true });
  });

  it('limits fonts to the bundled families and ids to lower case with hyphens', () => {
    const schema = generatorSchema();
    const font = validateSchema(schema, {
      ...sampleInput(),
      type: { ...sampleInput().type, families: { ...sampleInput().type.families, display: 'Comic Sans' } },
    });
    expect(font.ok).toBe(false);
    expect(validateSchema(schema, { ...sampleInput(), id: 'Not An Id' }).ok).toBe(false);
  });
});

describe('generateTheme', () => {
  it('returns a valid AA theme from a good answer, with a quiet report', async () => {
    const llm = fakeLlm({ script: [answer()] });
    const { theme, report } = await generateTheme({ brief: 'A calm lesson on tides' }, { provider: llm, model: MODEL });
    expect(theme.id).toBe('sample');
    expect(checkContrast(theme).pass).toBe(true);
    expect(report.attempts).toBe(1);
    expect(report.contrastChanges).toEqual([]);
    expect(report.notes).toEqual([]);
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]?.schema?.name).toBe('omni_theme');
    expect(JSON.stringify(llm.requests[0]?.messages)).toContain('A calm lesson on tides');
  });

  it('repairs contrast and says what moved', async () => {
    const llm = fakeLlm({ script: [answer(lowContrast())] });
    const { theme, report } = await generateTheme({ brief: 'Dim and moody' }, { provider: llm, model: MODEL });
    expect(checkContrast(theme).pass).toBe(true);
    expect(report.contrastFailures).toBeGreaterThan(0);
    expect(report.contrastChanges.length).toBeGreaterThan(0);
    expect(new Set(report.contrastChanges.map((c) => c.role))).toContain('muted');
    expect(report.notes.join(' ')).toMatch(/Contrast: .*muted/);
    // Hue and chroma of a repaired role are kept.
    const input = lowContrast();
    expect(theme.colors.muted.oklch[2]).toBeCloseTo(defineTheme(input).colors.muted.oklch[2], 3);
    // No repair request was needed: contrast repair is local.
    expect(llm.requests).toHaveLength(1);
  });

  it('sends one repair request when the answer fails the schema, and lists the problems', async () => {
    const broken = JSON.parse(answer()) as Record<string, unknown>;
    delete broken.motion;
    const llm = fakeLlm({ script: [JSON.stringify(broken), answer()] });
    const { theme, report } = await generateTheme({ brief: 'Playful' }, { provider: llm, model: MODEL });
    expect(report.attempts).toBe(2);
    expect(checkContrast(theme).pass).toBe(true);
    expect(llm.requests).toHaveLength(2);
    const repair = llm.requests[1]?.messages.at(-1);
    expect(repair?.role).toBe('user');
    expect(JSON.stringify(repair)).toContain('motion');
    expect(report.notes.join(' ')).toContain('one repair request');
  });

  it('repairs an answer that is not JSON, and one that names a font that is not bundled', async () => {
    const llm = fakeLlm({ script: ['not json at all', answer()] });
    const { report } = await generateTheme({ brief: 'x', id: 'mine', name: 'Mine' }, { provider: llm, model: MODEL });
    expect(report.attempts).toBe(2);
    expect(JSON.stringify(llm.requests[0]?.messages)).toContain('Use the id \\"mine\\"');

    const input = sampleInput();
    const wrongFont = {
      ...input,
      type: { ...input.type, families: { ...input.type.families, display: 'Comic Sans' } },
    };
    const second = fakeLlm({ script: [answer(wrongFont), answer()] });
    const result = await generateTheme({ brief: 'x' }, { provider: second, model: MODEL });
    expect(result.report.attempts).toBe(2);
    expect(JSON.stringify(second.requests[1]?.messages.at(-1))).toContain('families');
  });

  it('applies a forced id and name', async () => {
    const llm = fakeLlm({ script: [answer()] });
    const { theme } = await generateTheme({ brief: 'x', id: 'tides', name: 'Tides' }, { provider: llm, model: MODEL });
    expect(theme.id).toBe('tides');
    expect(theme.name).toBe('Tides');
  });

  it('throws OMNI_THEME_GENERATE_FAILED after one repair request, with every problem', async () => {
    const broken = JSON.parse(answer()) as Record<string, unknown>;
    delete broken.shape;
    const llm = fakeLlm({ script: [JSON.stringify(broken), JSON.stringify(broken)] });
    const error = await failure(generateTheme({ brief: 'x' }, { provider: llm, model: MODEL }));
    expect(error.code).toBe('OMNI_THEME_GENERATE_FAILED');
    expect(error.hint).toBeTruthy();
    expect((error.details as { attempts: number }).attempts).toBe(2);
    expect(JSON.stringify(error.details)).toContain('shape');
    expect(llm.requests).toHaveLength(2);
  });

  it('rejects an empty brief before any call', async () => {
    const llm = fakeLlm({ script: [answer()] });
    const error = await failure(generateTheme({ brief: '   ' }, { provider: llm, model: MODEL }));
    expect(error.code).toBe('OMNI_THEME_BAD_INPUT');
    expect(llm.requests).toHaveLength(0);
  });

  it('always ends with a theme that passes AA, for random palettes', async () => {
    const oklch = fc.tuple(
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0, max: 0.35, noNaN: true }),
      fc.double({ min: 0, max: 360, noNaN: true }),
    );
    const palette = fc.record({
      bg: oklch,
      surface: oklch,
      ink: oklch,
      muted: oklch,
      accent: oklch,
      accent2: oklch,
      positive: oklch,
      caution: oklch,
      negative: oklch,
      grid: oklch,
    });
    await fc.assert(
      fc.asyncProperty(palette, async (colors) => {
        const input = sampleInput();
        const written = Object.fromEntries(Object.entries(colors).map(([role, value]) => [role, { oklch: value }]));
        const llm = fakeLlm({ script: [answer({ ...input, colors: written as ThemeInput['colors'] })] });
        const { theme } = await generateTheme({ brief: 'random' }, { provider: llm, model: MODEL });
        expect(checkContrast(theme).pass).toBe(true);
      }),
      { numRuns: 60 },
    );
  });
});
