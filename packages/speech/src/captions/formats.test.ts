import { describe, expect, it } from 'vitest';
import { buildCaptions, type CaptionWord } from './build.ts';
import { assTimestamp, timestamp, toAss, toSrt, toVtt } from './formats.ts';

const words = (texts: string[], step = 0.4): CaptionWord[] =>
  texts.map((text, i) => ({ text, start: 1 + i * step, end: 1 + i * step + 0.3 }));

describe('caption building', () => {
  it('breaks after sentences and balances two lines', () => {
    const w = words(
      'Every shape starts from a point. Two dots draw a line between them, and three make a triangle.'.split(' '),
    );
    const captions = buildCaptions(w, { format: '16:9' });
    expect(captions.map((c) => c.lines.map((l) => l.text))).toEqual([
      ['Every shape starts from a point.'],
      ['Two dots draw a line between them,', 'and three make a triangle.'],
    ]);
    expect(captions[0]).toMatchObject({ start: 1, direction: 'ltr' });
    expect(captions[0]?.end).toBeCloseTo(captions[1]?.start as number, 9);
  });

  it('uses 32 characters for 9:16 and marks Arabic captions right to left', () => {
    const w = words('كل شكل يبدأ من نقطة واحدة ثم يمتد خطا طويلا بين نقطتين'.split(' '));
    const captions = buildCaptions(w, { format: '9:16', lang: 'ar' });
    for (const c of captions) {
      expect(c.direction).toBe('rtl');
      for (const l of c.lines) expect(Array.from(l.text).length).toBeLessThanOrEqual(32);
    }
    expect(buildCaptions(w)[0]?.direction).toBe('rtl');
  });

  it('refuses limits outside their ranges', () => {
    expect(() => buildCaptions([], { maxChars: 4 })).toThrow(/maxChars/);
    expect(() => buildCaptions([], { maxLines: 3 })).toThrow(/maxLines/);
    expect(() => buildCaptions([], { format: '21:9' as never })).toThrow(/format/);
  });
});

describe('caption files', () => {
  const captions = buildCaptions(words(['Hello', 'world.', 'Second', 'caption', 'here.'], 0.5), {});

  it('formats timestamps', () => {
    expect(timestamp(3725.0456, ',')).toBe('01:02:05,046');
    expect(timestamp(0, '.')).toBe('00:00:00.000');
    expect(assTimestamp(3725.0456)).toBe('1:02:05.05');
  });

  it('writes SRT and WebVTT, with karaoke tags on request', () => {
    expect(toSrt(captions)).toBe(
      '1\n00:00:01,000 --> 00:00:02,000\nHello world.\n\n2\n00:00:02,000 --> 00:00:03,600\nSecond caption here.\n',
    );
    expect(toVtt(captions)).toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nHello world.\n\n2\n00:00:02.000 --> 00:00:03.600\nSecond caption here.\n',
    );
    const w = words(['Hello', 'world.', 'Second', 'caption', 'here.'], 0.5);
    expect(toVtt(captions, { words: w })).toContain('Hello <00:00:01.500>world.');
    expect(
      toVtt([
        {
          ...(captions[0] as (typeof captions)[0]),
          lines: [{ text: 'a<b & c', words: [0], runs: [{ word: 0, text: 'a<b & c', join: false }] }],
        },
      ]),
    ).toContain('a&lt;b &amp; c');
  });

  it('writes ASS with a style, line breaks and karaoke timing', () => {
    const ass = toAss(captions, { font: 'Inter', size: 60 });
    expect(ass).toContain('PlayResX: 1920\nPlayResY: 1080');
    expect(ass).toContain('Style: Default,Inter,60,&H00FFFFFF,&H0015CCFA,&H00000000');
    expect(ass).toContain('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello world.');
    const w = words(['Hello', 'world.', 'Second', 'caption', 'here.'], 0.5);
    const karaoke = toAss(captions, { words: w });
    expect(karaoke).toContain('{\\k50}Hello {\\k50}world.');
    expect(karaoke).toContain('Style: Default,Inter,54,&H0015CCFA,&H00FFFFFF');
    expect(
      toAss([
        {
          ...(captions[0] as (typeof captions)[0]),
          lines: [{ text: '{x}\\N', words: [0], runs: [{ word: 0, text: '{x}\\N', join: false }] }],
        },
      ]),
    ).toContain('\\{x\\}\\\u2060N');
  });

  it('starts right-to-left lines with a right-to-left mark', () => {
    const ar = buildCaptions(words(['٤', 'نقاط', 'تصنع', 'مربعا.']), { lang: 'ar' });
    expect(toSrt(ar)).toContain('\n\u200F٤ نقاط تصنع مربعا.\n');
    expect(toVtt(ar)).toContain('\n\u200F٤ نقاط تصنع مربعا.\n');
    expect(toAss(ar)).toContain(',,\u200F٤ نقاط تصنع مربعا.');
  });
});
