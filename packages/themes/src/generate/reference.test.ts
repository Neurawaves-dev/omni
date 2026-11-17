import { OmniError } from '@omni/core';
import { fakeLlm, validateSchema } from '@omni/llm';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkContrast, themeFontFamilies } from '../index.ts';
import { FEELS, FONT_CATEGORIES, type ReferenceLook, slugify, TRACKINGS, WEIGHTS } from './map.ts';
import { referenceSchema, themeFromReference } from './reference.ts';

const MODEL = 'vision-model';
const IMAGE = { data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), mime: 'image/png' };

function look(patch: Partial<ReferenceLook> = {}): ReferenceLook {
  return {
    name: 'Harbor Dusk',
    summary: 'Deep navy with a warm amber accent and a serif headline.',
    palette: { bg: '#0f1b2d', ink: '#f2ede4', accent: '#f0a64a' },
    type: {
      display: { category: 'serif', weight: 'bold', tracking: 'tight' },
      body: { category: 'sans', weight: 'regular', tracking: 'normal' },
      size: 'balanced',
    },
    shape: { corner: 'round', stroke: 'regular', dashed: false },
    texture: { grain: 0.1, paper: 0, scanlines: 0 },
    motion: { feel: 'cinematic', camera: 'drift' },
    ...patch,
  };
}

const reply = (value: unknown): string => JSON.stringify(value);

async function failure(run: Promise<unknown>): Promise<OmniError> {
  try {
    await run;
  } catch (error) {
    expect(error).toBeInstanceOf(OmniError);
    return error as OmniError;
  }
  throw new Error('expected the call to throw');
}

describe('themeFromReference', () => {
  it('maps a described look to a valid AA theme and sends the image as a media part', async () => {
    const llm = fakeLlm({ script: [reply(look())] });
    const { theme, report } = await themeFromReference({ image: IMAGE }, { provider: llm, model: MODEL });
    expect(theme.id).toBe('harbor-dusk');
    expect(theme.name).toBe('Harbor Dusk');
    expect(theme.mode).toBe('dark');
    expect(checkContrast(theme).pass).toBe(true);
    expect(theme.type.families.display).toBe('Source Serif 4');
    expect(theme.type.families.body).toBe('Inter');
    expect(theme.motion.camera).toBe('drift');
    expect(theme.colors.bg.srgb).toBe('#0f1b2d');
    expect(theme.colors.accent.srgb).toBe('#f0a64a');
    expect(report.attempts).toBe(1);
    expect(llm.requests).toHaveLength(1);
    const content = llm.requests[0]?.messages[0]?.content;
    expect(Array.isArray(content)).toBe(true);
    expect(content).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'image', mime: 'image/png' })]));
  });

  it('sends a url image and a note', async () => {
    const llm = fakeLlm({ script: [reply(look())] });
    await themeFromReference(
      { image: { url: 'https://example.com/ref.png' }, note: 'for a chemistry channel' },
      { provider: llm, model: MODEL },
    );
    const content = llm.requests[0]?.messages[0]?.content as { type: string; text?: string; url?: string }[];
    expect(content.find((p) => p.type === 'image')?.url).toBe('https://example.com/ref.png');
    expect(content.find((p) => p.type === 'text')?.text).toContain('chemistry channel');
  });

  it('repairs a palette that fails contrast', async () => {
    const weak = look({ palette: { bg: '#0f1b2d', ink: '#1b2a40', accent: '#15233a', muted: '#13213a' } });
    const llm = fakeLlm({ script: [reply(weak)] });
    const { theme, report } = await themeFromReference({ image: IMAGE }, { provider: llm, model: MODEL });
    expect(checkContrast(theme).pass).toBe(true);
    expect(report.contrastFailures).toBeGreaterThan(0);
    expect(report.contrastChanges.length).toBeGreaterThan(0);
    expect(llm.requests).toHaveLength(1);
  });

  it('keeps the image in the repair request after a schema failure', async () => {
    const llm = fakeLlm({ script: [reply({ name: 'Half' }), reply(look())] });
    const { report } = await themeFromReference({ image: IMAGE }, { provider: llm, model: MODEL });
    expect(report.attempts).toBe(2);
    const second = llm.requests[1]?.messages ?? [];
    expect(second).toHaveLength(3);
    expect(JSON.stringify(second[2])).toContain('palette');
    expect(second[0]?.content).toEqual(llm.requests[0]?.messages[0]?.content);
  });

  it('matches an unknown typeface to the nearest bundled family and says so', async () => {
    const found = look({
      type: {
        display: { category: 'serif', name: 'Playfair Display', weight: 'black', tracking: 'wide' },
        body: { category: 'handwriting', name: 'caveat', weight: 'light', tracking: 'normal' },
        size: 'large',
      },
    });
    const llm = fakeLlm({ script: [reply(found)] });
    const { theme, report } = await themeFromReference({ image: IMAGE }, { provider: llm, model: MODEL });
    expect(theme.type.families.display).toBe('Source Serif 4');
    expect(theme.type.families.body).toBe('Caveat');
    expect(themeFontFamilies()).toContain(theme.type.families.display);
    expect(report.notes.join(' ')).toContain('Playfair Display');
    expect(report.notes.join(' ')).not.toContain('caveat');
  });

  it('fills missing roles from the ones it has, light and dark', async () => {
    const light = look({ palette: { bg: '#fbf6ec', ink: '#2b2118', accent: '#b4532a' } });
    const { theme } = await themeFromReference(
      { image: IMAGE },
      { provider: fakeLlm({ script: [reply(light)] }), model: MODEL },
    );
    expect(theme.mode).toBe('light');
    expect(theme.colors.surface.oklch[0]).toBeLessThan(theme.colors.bg.oklch[0]);
    expect(theme.colors.accent2.oklch[2]).not.toBeCloseTo(theme.colors.accent.oklch[2], 0);
    expect(checkContrast(theme).pass).toBe(true);
  });

  it('refuses a model without vision before any call', async () => {
    const llm = fakeLlm({ script: [reply(look())], capabilities: { vision: false } });
    const error = await failure(themeFromReference({ image: IMAGE }, { provider: llm, model: MODEL }));
    expect(error.code).toBe('OMNI_THEME_NO_VISION');
    expect(error.hint).toBeTruthy();
    expect(llm.requests).toHaveLength(0);
  });

  it('rejects an image that is not a url or inline image data', async () => {
    const llm = fakeLlm({ script: [reply(look())] });
    const bad: unknown[] = [
      null,
      {},
      { url: '' },
      { data: new Uint8Array(), mime: 'image/png' },
      { data: 'AAAA', mime: 'text/plain' },
    ];
    for (const image of bad) {
      const error = await failure(themeFromReference({ image: image as never }, { provider: llm, model: MODEL }));
      expect(error.code).toBe('OMNI_THEME_BAD_INPUT');
    }
    expect(llm.requests).toHaveLength(0);
  });

  it('throws OMNI_THEME_GENERATE_FAILED when the description stays invalid', async () => {
    const llm = fakeLlm({ script: [reply({ name: 'x' }), reply({ name: 'x' })] });
    const error = await failure(themeFromReference({ image: IMAGE }, { provider: llm, model: MODEL }));
    expect(error.code).toBe('OMNI_THEME_GENERATE_FAILED');
    expect(llm.requests).toHaveLength(2);
  });

  it('uses a forced id and name', async () => {
    const llm = fakeLlm({ script: [reply(look())] });
    const { theme } = await themeFromReference(
      { image: IMAGE, id: 'dusk', name: 'Dusk' },
      { provider: llm, model: MODEL },
    );
    expect([theme.id, theme.name]).toEqual(['dusk', 'Dusk']);
  });

  it('is deterministic: the same description gives the same theme', async () => {
    const run = async () =>
      (await themeFromReference({ image: IMAGE }, { provider: fakeLlm({ script: [reply(look())] }), model: MODEL }))
        .theme;
    expect(await run()).toEqual(await run());
  });

  it('gives a valid AA theme for any described look', async () => {
    const hex = fc
      .tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }))
      .map(([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
    const font = fc.record({
      category: fc.constantFrom(...FONT_CATEGORIES),
      weight: fc.constantFrom(...WEIGHTS),
      tracking: fc.constantFrom(...TRACKINGS),
    });
    const looks = fc.record({
      name: fc.string({ minLength: 1, maxLength: 20 }),
      summary: fc.string({ maxLength: 40 }),
      palette: fc.record({ bg: hex, ink: hex, accent: hex }, { requiredKeys: ['bg', 'ink', 'accent'] }),
      type: fc.record({ display: font, body: font, size: fc.constantFrom('compact', 'balanced', 'large') }),
      shape: fc.record({
        corner: fc.constantFrom('sharp', 'round', 'pill'),
        stroke: fc.constantFrom('thin', 'regular', 'bold'),
        dashed: fc.boolean(),
      }),
      texture: fc.record({
        grain: fc.double({ min: 0, max: 1, noNaN: true }),
        paper: fc.double({ min: 0, max: 1, noNaN: true }),
        scanlines: fc.double({ min: 0, max: 1, noNaN: true }),
      }),
      motion: fc.record({ feel: fc.constantFrom(...FEELS), camera: fc.constantFrom('locked', 'drift', 'push') }),
    });
    await fc.assert(
      fc.asyncProperty(looks, async (value) => {
        expect(validateSchema(referenceSchema(), value)).toEqual({ ok: true });
        const llm = fakeLlm({ script: [reply(value)] });
        const { theme } = await themeFromReference({ image: IMAGE }, { provider: llm, model: MODEL });
        expect(checkContrast(theme).pass).toBe(true);
        expect(theme.id).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
      }),
      { numRuns: 80 },
    );
  });
});

describe('slugify', () => {
  it('makes ids that start with a letter', () => {
    expect(slugify('Harbor Dusk')).toBe('harbor-dusk');
    expect(slugify('  2024 -- Neon!  ')).toBe('neon');
    expect(slugify('日本語')).toBe('reference');
  });
});
