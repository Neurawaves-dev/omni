import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CueStream, parseUnits } from './cue-stream.ts';
import { UnitSplitter } from './split.ts';

const REPLY =
  'Every shape starts from a {show dot}point. Three points make a {show tri ~}triangle, {glow tri @end +0.2s}see? ' +
  'Its area is {write eq "a = b x h / 2"}half of base times height!{pause 0.4} Next, a "quoted. phrase." ends here.\n' +
  '@guest: Is 3.5 bigger than {mark m1}three? Yes\u2026 it is.';

const strip = (units: ReturnType<typeof parseUnits>) =>
  units.map((u) => ({
    source: u.source,
    text: u.text,
    speaker: u.speaker,
    firstWord: u.firstWord,
    pauseBefore: u.pauseBefore,
    pauseAfter: u.pauseAfter,
    cues: u.cues.map((c) => [c.kind, c.index, c.verb, c.args, c.edge, c.offset, c.span, c.next, c.prev]),
  }));

describe('unit splitter', () => {
  it('splits after sentence ends, line breaks and pauses, never inside cues, quotes or numbers', () => {
    const s = new UnitSplitter();
    expect([...s.push(REPLY), ...s.flush()]).toEqual([
      'Every shape starts from a {show dot}point. ',
      'Three points make a {show tri ~}triangle, {glow tri @end +0.2s}see? ',
      'Its area is {write eq "a = b x h / 2"}half of base times height!{pause 0.4}',
      ' Next, a "quoted. ',
      'phrase." ',
      'ends here.\n',
      '@guest: Is 3.5 bigger than {mark m1}three? ',
      'Yes\u2026 ',
      'it is.',
    ]);
  });

  it('splits a long sentence at its last clause end or space', () => {
    const s = new UnitSplitter({ maxChars: 40 });
    const words = 'one, two three four five six seven eight nine ten eleven twelve thirteen fourteen.';
    const units = [...s.push(words), ...s.flush()];
    expect(units.length).toBeGreaterThan(1);
    expect(units.join('')).toBe(words);
    for (const u of units) expect(u.length).toBeLessThanOrEqual(48);
  });

  it('keeps an escaped brace as text', () => {
    const s = new UnitSplitter();
    expect([...s.push('Price: \\{free. still\\}. Done.'), ...s.flush()]).toEqual([
      'Price: \\{free. ',
      'still\\}. ',
      'Done.',
    ]);
  });
});

describe('cue stream', () => {
  it('gives one unit per sentence with its words, cues, speaker and pauses', () => {
    const units = parseUnits(REPLY);
    expect(units.map((u) => u.text)).toEqual([
      'Every shape starts from a point.',
      'Three points make a triangle, see?',
      'Its area is half of base times height!',
      'Next, a "quoted.',
      'phrase."',
      'ends here.',
      'Is 3.5 bigger than three?',
      'Yes\u2026',
      'it is.',
    ]);
    const [first, second, third, fourth] = units;
    expect(first?.cues.map((c) => [c.verb, c.args, c.next])).toEqual([['show', ['dot'], 5]]);
    expect(second?.firstWord).toBe(6);
    expect(second?.cues.map((c) => [c.index, c.verb, c.span, c.edge, c.offset, c.next, c.prev])).toEqual([
      [1, 'show', true, 'start', 0, 4, 3],
      [2, 'glow', false, 'end', 0.2, 5, 4],
    ]);
    expect(third?.cues[0]?.args).toEqual(['eq', 'a = b x h / 2']);
    expect(third?.pauseAfter).toBeCloseTo(0.4);
    expect(fourth?.pauseBefore).toBe(0);
    expect(units[6]?.speaker).toBe('guest');
    expect(units[8]?.speaker).toBe('guest');
    expect(units[6]?.cues[0]).toMatchObject({ kind: 'mark', index: 0, verb: 'mark', args: ['m1'] });
    expect(units.every((u) => u.error === null && u.blocked.length === 0)).toBe(true);
  });

  it('streams to the same units whatever the chunking (200 runs)', () => {
    const whole = strip(parseUnits(REPLY));
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: REPLY.length - 1 }), { maxLength: 40 }), (cuts) => {
        const points = [...new Set(cuts)].sort((a, b) => a - b);
        const stream = new CueStream();
        const units = [];
        let at = 0;
        for (const p of [...points, REPLY.length]) {
          units.push(...stream.push(REPLY.slice(at, p)));
          at = p;
        }
        units.push(...stream.flush());
        expect(strip(units)).toEqual(whole);
        expect(stream.received).toBe(REPLY);
      }),
      { numRuns: 200 },
    );
  });

  it('emits a unit as soon as its sentence ends, before the stream does', () => {
    const stream = new CueStream();
    expect(stream.push('Hello {show a}there')).toEqual([]);
    expect(stream.push('. Second')).toHaveLength(1);
    expect(stream.flush().map((u) => u.text)).toEqual(['Second']);
  });

  it('speaks a sentence with a malformed cue without its cues, and reports it', () => {
    const [unit] = parseUnits('A {show "unclosed}cue here. ');
    expect(unit?.error?.code).toBe('OMNI_LIVE_CUE');
    expect(unit?.cues).toEqual([]);
    expect(unit?.text.replace(/\s+/g, ' ')).toBe('A cue here.');
  });

  it('marks text the guard blocks, carries pause-only units, and keeps cue-only units', () => {
    const units = parseUnits('{pause 0.5}\n{show x}\nfine words.', { guard: { extra: { explicit: ['words'] } } });
    expect(units).toHaveLength(2);
    expect(units[0]?.words).toEqual([]);
    expect(units[0]?.pauseBefore).toBeCloseTo(0.5);
    expect(units[0]?.cues[0]?.verb).toBe('show');
    expect(units[1]?.blocked.length).toBeGreaterThan(0);
  });

  it('keeps directions inline for voices that take them', () => {
    const [plain] = parseUnits('[warmly] Hello there.');
    const [kept] = parseUnits('[warmly] Hello there.', { directions: true });
    expect(plain?.speech).toBe('Hello there.');
    expect(kept?.speech).toBe('[warmly] Hello there.');
  });
});
