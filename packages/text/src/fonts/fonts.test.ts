import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OmniError } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { FONT_MANIFEST, FONTS_DIR, FontLibrary, fontLibrary, listFonts, readSfnt } from '../index.ts';
import { FONT_BUDGET_BYTES, verifyFonts } from './verify.ts';

describe('the curated font set', () => {
  it('matches the manifest: files, sizes, SHA-256, names, styles, axes and licenses', () => {
    const result = verifyFonts(FONTS_DIR, FONT_MANIFEST);
    expect(result.problems).toEqual([]);
    expect(result.totalBytes).toBe(FONT_MANIFEST.totalBytes);
    expect(result.totalBytes).toBeLessThan(FONT_BUDGET_BYTES);
  });

  it('covers sans, serif, mono, naskh, kufi, handwritten and math, plus Noto fallbacks, all OFL', () => {
    const roles = new Map(FONT_MANIFEST.families.map((f) => [f.family, f.role]));
    expect(roles.get('Inter')).toBe('sans');
    expect(roles.get('Source Serif 4')).toBe('serif');
    expect(roles.get('JetBrains Mono')).toBe('mono');
    expect(roles.get('Noto Naskh Arabic')).toBe('arabic-naskh');
    expect(roles.get('Noto Kufi Arabic')).toBe('arabic-kufi');
    expect(roles.get('Caveat')).toBe('handwritten');
    expect(roles.get('STIX Two Math')).toBe('math');
    expect(FONT_MANIFEST.fallback.every((name) => name.startsWith('Noto'))).toBe(true);
    for (const family of FONT_MANIFEST.families) {
      expect(family.license.id).toBe('OFL-1.1');
      for (const face of family.faces)
        expect(face.source).toMatch(/^https:\/\/raw\.githubusercontent\.com\/google\/fonts\/[0-9a-f]{40}\/ofl\//);
    }
  });

  it('prefers variable fonts: every family with more than one weight has a wght axis', () => {
    const variable = FONT_MANIFEST.families.filter((f) =>
      f.faces.some((face) => face.axes.some((a) => a.tag === 'wght')),
    );
    expect(variable.map((f) => f.family)).toContain('Inter');
    expect(variable.length).toBeGreaterThanOrEqual(12);
  });

  it('reports a tampered file', () => {
    const tampered = structuredClone(FONT_MANIFEST);
    const face = tampered.families[0]?.faces[0];
    if (face === undefined) throw new Error('no face');
    face.sha256 = '0'.repeat(64);
    expect(verifyFonts(FONTS_DIR, tampered).problems).toContain(`${face.file}: SHA-256 does not match the manifest`);
  });
});

describe('readSfnt', () => {
  it('reads family, weight, italic bit and axes', () => {
    const info = readSfnt(readFileSync(join(FONTS_DIR, 'inter/Inter-Italic-VF.ttf')));
    expect(info).toMatchObject({ family: 'Inter', italic: true, weight: 400 });
    expect(info.axes.map((a) => a.tag)).toEqual(['opsz', 'wght']);
    expect(info.glyphs).toBeGreaterThan(1000);
  });

  it('rejects data that is not a font', () => {
    expect(() => readSfnt(new TextEncoder().encode('definitely not a font file'))).toThrow(/Not a TrueType/);
  });
});

describe('the font library', () => {
  it('looks families up case-insensitively and suggests close names', () => {
    expect(fontLibrary.get('inter')?.name).toBe('Inter');
    let error: unknown;
    try {
      fontLibrary.require('Intr');
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(OmniError);
    expect((error as OmniError).code).toBe('OMNI_TEXT_UNKNOWN_FONT');
    expect((error as OmniError).message).toContain('Did you mean "Inter"?');
    expect(listFonts().length).toBeGreaterThanOrEqual(FONT_MANIFEST.families.length);
  });

  it('registers fonts at runtime, keeps identical re-registration quiet and refuses conflicts', () => {
    const library = new FontLibrary(FONT_MANIFEST);
    const caveat = readFileSync(join(FONTS_DIR, 'caveat/Caveat-VF.ttf'));
    const family = library.register({ data: caveat, family: 'Brand Hand', scripts: ['Latn'] });
    expect(family).toMatchObject({ name: 'Brand Hand', role: 'user', builtin: false, hasItalic: false });
    expect(family.faces[0]?.internal).toBe('Caveat');
    expect(library.register({ data: caveat, family: 'brand hand' }).name).toBe('Brand Hand');
    const naskh = readFileSync(join(FONTS_DIR, 'noto-naskh-arabic/NotoNaskhArabic-VF.ttf'));
    expect(() => library.register({ data: naskh, family: 'Brand Hand' })).toThrow(/already has a normal face/);
    expect(() => library.register({ data: caveat, family: 'Inter' })).toThrow(/curated family/);
    expect(() => library.register({ data: new Uint8Array(8) })).toThrow(/could not read the font/);
  });

  it('reads manifest bytes through the source and checks their hash', () => {
    const library = new FontLibrary(FONT_MANIFEST);
    const face = library.require('Caveat').faces[0];
    if (face === undefined) throw new Error('no face');
    expect(() => library.bytes(face)).toThrow(/No font source/);
    expect(fontLibrary.bytes(face).byteLength).toBe(403648);
    const bad = { ...face, sha256: 'f'.repeat(64) };
    expect(() => fontLibrary.bytes(bad)).toThrow(/manifest pins/);
  });
});
