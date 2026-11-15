import { composition, keyframes, rect } from '@omni/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { findMissingGlyphs, findMissingGlyphsIn, text, textReady } from './index.ts';

beforeAll(async () => {
  await textReady();
});

describe('missing glyphs', () => {
  it('reports characters no font of the chain covers, with node id, code points and ranges', () => {
    const node = text({ id: 'mixed', text: 'Hi 中文 😀 مرحبا ∑' });
    const [issue, ...rest] = findMissingGlyphs(node);
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({
      code: 'OMNI_TEXT_MISSING_GLYPH',
      severity: 'error',
      nodeId: 'mixed',
      missing: '中文',
      codepoints: ['U+4E2D', 'U+6587'],
      ranges: [[3, 5]],
      docAnchor: 'docs/agents/errors.md#omni_text_missing_glyph',
      path: 'nodes.mixed.props.text',
    });
    expect(issue?.fonts[0]).toBe('Inter');
    expect(issue?.message).toContain('"mixed"');
  });

  it('checks only the fonts in the chain', () => {
    const issues = findMissingGlyphs(text({ id: 'bare', text: 'ok 😀 سلام', fallback: [] }));
    expect(issues[0]?.codepoints).toEqual(['U+1F600', 'U+0633', 'U+0644', 'U+0627', 'U+0645']);
    expect(issues[0]?.fonts).toEqual(['Inter']);
  });

  it('checks every known value of animated text and every span', () => {
    const animated = text({
      id: 'anim',
      text: keyframes([
        [0, 'fine'],
        [1, 'then 한국어'],
      ]),
    });
    expect(findMissingGlyphs(animated).map((i) => i.text)).toEqual(['then 한국어']);
    const spans = text({ id: 'spans', spans: [{ text: 'fine ' }, { text: '日本', font: 'Inter' }] });
    expect(findMissingGlyphs(spans)[0]).toMatchObject({
      missing: '日本',
      ranges: [[5, 7]],
      path: 'nodes.spans.props.spans',
    });
  });

  it('ignores spaces, controls and joiners, and finds nothing in covered text', () => {
    expect(findMissingGlyphs(text({ text: 'Tab\tline\nZW\u200dJ \u200f' }))).toEqual([]);
    expect(findMissingGlyphs(text({ text: 'حركة تنطق مع كل كلمة', font: 'Noto Naskh Arabic' }))).toEqual([]);
  });

  it('scans every text node of a composition', () => {
    const ir = composition({
      id: 'scan',
      width: 100,
      height: 100,
      fps: 30,
      duration: 1,
      children: [rect({ fill: '#fff' }), text({ id: 'a', text: 'ok' }), text({ id: 'b', text: '漢字' })],
    });
    expect(findMissingGlyphsIn(ir).map((i) => i.nodeId)).toEqual(['b']);
  });
});
