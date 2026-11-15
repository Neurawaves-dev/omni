/** The cue stripper: speakable text and offset cues, the same for any chunking, with the guard on spoken words. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cueTarget, wordsOf } from './align.ts';
import { CueStripper, stripCueScript } from './strip.ts';

const REPLY =
  '@host: [warmly] Here is a {show tri}triangle. {pause 0.3}Its area is {write eq ~}half the base, ' +
  'times the {pulse tri @end +0.2s}height.\nPrice: \\{free\\}, {mark m1}mail hi\\@example.com {text t1 960 200 "a}b"}now.';

describe('CueStripper', () => {
  it('sends only speakable text and gives each cue its offset in it', () => {
    const out = stripCueScript(REPLY);
    expect(out.text).toBe(
      'Here is a triangle. Its area is half the base, times the height. Price: {free}, mail hi@example.com now.',
    );
    expect(out.cues.map((c) => [c.verb, c.args, c.offset, c.edge, c.delay, c.span])).toEqual([
      ['show', ['tri'], 10, 'start', 0, false],
      ['write', ['eq'], 32, 'start', 0, true],
      ['pulse', ['tri'], 57, 'end', 0.2, false],
      ['text', ['t1', '960', '200', 'a}b'], 100, 'start', 0, false],
    ]);
    const words = wordsOf(out.text);
    const at = (i: number) => words[i]?.text;
    expect(at(cueTarget(words, 10, 'start'))).toBe('triangle.');
    expect(at(cueTarget(words, 32, 'start'))).toBe('half');
    // `{pulse tri @end}` stands after "the ": its @end edge is the end of "the".
    expect(at(cueTarget(words, 57, 'end'))).toBe('the');
    expect(at(cueTarget(words, 100, 'start'))).toBe('now.');
  });

  it('places a cue inside a word before it, and one before punctuation after the word', () => {
    const out = stripCueScript('A tri{x}angle and a line{y}. Then{z @end}, more.');
    const words = wordsOf(out.text);
    const [x, y, z] = out.cues;
    expect(words[cueTarget(words, x?.offset ?? -1, 'start')]?.text).toBe('triangle');
    expect(words[cueTarget(words, y?.offset ?? -1, 'start')]?.text).toBe('Then,');
    expect(words[cueTarget(words, z?.offset ?? -1, 'end')]?.text).toBe('Then,');
  });

  it('drops malformed and unclosed tokens, and pauses and markers, without speaking braces', () => {
    const out = stripCueScript('One {show} two {pause 0.2} three {mark a} four {broken "x five.\nSix [sad seven.');
    expect(out.text).toBe('One two three four Six');
    expect(out.cues.map((c) => c.verb)).toEqual(['show']);
  });

  it('gives the same text and cues for any chunking (200 runs)', () => {
    const whole = stripCueScript(REPLY);
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: REPLY.length }), { maxLength: 40 }), (cuts) => {
        const points = [...new Set(cuts)].sort((a, b) => a - b);
        const s = new CueStripper();
        let text = '';
        const cues = [];
        let from = 0;
        for (const p of [...points, REPLY.length]) {
          const o = s.push(REPLY.slice(from, p));
          text += o.text;
          cues.push(...o.cues);
          from = p;
        }
        const end = s.flush();
        text += end.text;
        cues.push(...end.cues);
        expect(text).toBe(whole.text);
        expect(cues).toEqual(whole.cues);
        // A cue is released only with text up to its place: no cue points past what was sent with it.
        for (const c of cues) expect(c.offset).toBeLessThanOrEqual(text.length);
      }),
      { numRuns: 200 },
    );
  });

  it('holds each word until it ends, so a cue split across chunks is never spoken', () => {
    const s = new CueStripper();
    expect(s.push('Here is a {sh')).toEqual({ text: 'Here is a', cues: [], blocked: [] });
    expect(s.push('ow tri}tri')).toEqual({ text: '', cues: [], blocked: [] });
    const o = s.push('angle. Next');
    expect(o.text).toBe(' triangle.');
    expect(o.cues).toMatchObject([{ verb: 'show', offset: 10 }]);
    expect(s.flush().text).toBe(' Next');
  });

  it('cuts the rest of a sentence the guard refuses, with its cues, and goes on with the next', () => {
    const out = stripCueScript('Fine {show a}words here. Then zorblax {show b}this goes. And {show c}back.', {
      guard: { extra: { explicit: ['zorblax'] } },
    });
    // Words already sent stay sent; the refused word and the rest of its sentence never are.
    expect(out.text).toBe('Fine words here. Then And back.');
    expect(out.cues.map((c) => c.args[0])).toEqual(['a', 'c']);
    expect(out.blocked.length).toBeGreaterThan(0);
    const words = wordsOf(out.text);
    expect(words[cueTarget(words, out.cues[1]?.offset ?? -1, 'start')]?.text).toBe('back.');
  });
});
