import { isOmniError, type OmniError } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { cueNode, type Script, stripLocs } from './ast.ts';
import { parseScript, tryParseScript } from './parse.ts';
import { planScript } from './plan.ts';
import { printScript } from './print.ts';

const body = (source: string) => stripLocs(parseScript(source)).body;

function errorsOf(source: string): OmniError[] {
  const result = tryParseScript(source);
  expect(result.ok).toBe(false);
  return result.errors;
}

describe('cue-script syntax (design section 14)', () => {
  it('parses narration, cues, markers, pauses, directions and turns', () => {
    const source =
      '@host: [warmly] Every shape starts with a {show dot}point.{pause 0.4} {mark proof}Then {draw tri @end +0.2s ~}three.';
    expect(body(source)).toEqual([
      { type: 'turn', speaker: 'host' },
      { type: 'text', value: ' ' },
      { type: 'direction', value: 'warmly' },
      { type: 'text', value: ' Every shape starts with a ' },
      cueNode('show', ['dot']),
      { type: 'text', value: 'point.' },
      { type: 'pause', seconds: 0.4 },
      { type: 'text', value: ' ' },
      { type: 'mark', name: 'proof', edge: 'start', offset: 0, span: false },
      { type: 'text', value: 'Then ' },
      cueNode('draw', ['tri'], { edge: 'end', offset: 0.2, span: true }),
      { type: 'text', value: 'three.' },
    ]);
  });

  it('reads offsets in seconds or milliseconds, quoted arguments and escapes', () => {
    expect(body('{a x -150ms}')).toEqual([cueNode('a', ['x'], { offset: -0.15 })]);
    expect(body('{label tri "Right angle" "say \\"hi\\""}')).toEqual([
      cueNode('label', ['tri', 'Right angle', 'say "hi"']),
    ]);
    expect(body('{move x "-20" "@end" "~"}')).toEqual([cueNode('move', ['x', '-20', '@end', '~'])]);
    expect(body('a \\{b\\} \\[c\\] \\\\ \\@d')).toEqual([{ type: 'text', value: 'a {b} [c] \\ @d' }]);
    expect(body('{pause 400ms}{pause 1.5s}')).toEqual([
      { type: 'pause', seconds: 0.4 },
      { type: 'pause', seconds: 1.5 },
    ]);
  });

  it('starts turns only at the start of a line', () => {
    expect(body('@a: hi\n  @b: there, mail me at x@y.z')).toEqual([
      { type: 'turn', speaker: 'a' },
      { type: 'text', value: ' hi\n  ' },
      { type: 'turn', speaker: 'b' },
      { type: 'text', value: ' there, mail me at x@y.z' },
    ]);
    expect(body('say @a: hi')).toEqual([{ type: 'text', value: 'say @a: hi' }]);
    expect(body('@everyone hi')).toEqual([{ type: 'text', value: '@everyone hi' }]);
  });

  it('keeps source locations', () => {
    const script = parseScript('ab {show x} c');
    expect(script.body.map((n) => n.loc)).toEqual([
      { start: 0, end: 3 },
      { start: 3, end: 11 },
      { start: 11, end: 13 },
    ]);
  });

  it('prints canonically and parses back to the same AST', () => {
    const source = '{ show   tri  ~ @end } x {pause 400ms} {mark  m1 +200ms}';
    const printed = printScript(parseScript(source));
    expect(printed).toBe('{show tri @end ~} x {pause 0.4} {mark m1 +0.2s}');
    expect(body(printed)).toEqual(body(source));
    const text = '@host: line one\n@guest: {say "a b"} \\{literal\\} [softly] done.';
    expect(printScript(parseScript(text))).toBe(text);
  });

  it('refuses ASTs no script could produce', () => {
    const bad = (node: unknown) => () => printScript({ type: 'script', body: [node] } as Script);
    expect(bad({ type: 'cue', verb: 'pause', args: [], edge: 'start', offset: 0, span: false })).toThrow(
      /own node type/,
    );
    expect(bad({ type: 'cue', verb: 'show', args: ['a\nb'], edge: 'start', offset: 0, span: false })).toThrow(
      /line breaks/,
    );
    expect(bad({ type: 'pause', seconds: 0 })).toThrow(/pause/);
    expect(bad({ type: 'direction', value: ' x' })).toThrow(/direction/);
  });
});

describe('positioned errors', () => {
  const cases: [string, string, number, number][] = [
    ['hello {show tri', 'OMNI_SPEECH_UNCLOSED', 1, 7],
    ['a {show\ntri}', 'OMNI_SPEECH_UNCLOSED', 1, 3],
    ['x } y', 'OMNI_SPEECH_UNEXPECTED', 1, 3],
    ['{show {x}}', 'OMNI_SPEECH_UNEXPECTED', 1, 7],
    ['[whis', 'OMNI_SPEECH_UNCLOSED', 1, 1],
    ['[a{b}]', 'OMNI_SPEECH_UNEXPECTED', 1, 3],
    ['back\\slash', 'OMNI_SPEECH_BAD_ESCAPE', 1, 5],
    ['{}', 'OMNI_SPEECH_BAD_CUE', 1, 1],
    ['{9lives}', 'OMNI_SPEECH_BAD_CUE', 1, 2],
    ['{show x @start}', 'OMNI_SPEECH_BAD_MODIFIER', 1, 9],
    ['{show x +0.2}', 'OMNI_SPEECH_BAD_MODIFIER', 1, 9],
    ['{show x ~ ~}', 'OMNI_SPEECH_BAD_MODIFIER', 1, 11],
    ['{pause}', 'OMNI_SPEECH_BAD_PAUSE', 1, 1],
    ['{pause 90}', 'OMNI_SPEECH_BAD_PAUSE', 1, 1],
    ['{pause 1 @end}', 'OMNI_SPEECH_BAD_PAUSE', 1, 1],
    ['{mark}', 'OMNI_SPEECH_BAD_MARK', 1, 1],
    ['{mark a}{mark a}', 'OMNI_SPEECH_BAD_MARK', 1, 9],
    ['[  ]', 'OMNI_SPEECH_BAD_DIRECTION', 1, 1],
    ['line one\nكلمة {say "open', 'OMNI_SPEECH_UNCLOSED', 2, 11],
  ];
  it.each(cases)('%j raises %s at line %i, column %i', (source, code, line, column) => {
    const [first] = errorsOf(source);
    expect(first?.code).toBe(code);
    expect(first?.path).toBe(`script:${line}:${column}`);
    expect(first?.details).toMatchObject({ line, column });
    expect(String(first?.details?.excerpt)).toContain('^');
  });

  it('reports every error in one pass and throws the first with all of them', () => {
    const source = '{show tri\n} oops {pause x} [ ]';
    expect(errorsOf(source).map((e) => e.code)).toEqual([
      'OMNI_SPEECH_UNCLOSED',
      'OMNI_SPEECH_UNEXPECTED',
      'OMNI_SPEECH_BAD_PAUSE',
      'OMNI_SPEECH_BAD_DIRECTION',
    ]);
    try {
      parseScript(source);
      expect.unreachable();
    } catch (error) {
      expect(isOmniError(error)).toBe(true);
      expect((error as OmniError).details?.issues).toHaveLength(4);
      expect((error as OmniError).docAnchor).toBe('docs/agents/errors.md#omni_speech_unclosed');
    }
  });
});

describe('speech plans', () => {
  it('places cues before the next word, @end cues after the previous one, and splits at pauses and turns', () => {
    const plan = planScript(
      parseScript('{a}One two{b @end} {pause 0.5} three{mark m} {c}\n@guest: four, — five {d}{pause 1}'),
    );
    expect(plan.words.map((w) => w.text)).toEqual(['One', 'two', 'three', 'four, —', 'five']);
    expect(plan.segments.map((s) => [s.speaker, s.pauseBefore, s.firstWord, s.endWord])).toEqual([
      [null, 0, 0, 2],
      [null, 0.5, 2, 3],
      ['guest', 0, 3, 5],
    ]);
    expect(plan.timed.map((t) => [t.id, t.next, t.prev])).toEqual([
      ['cue-0', 0, -1],
      ['cue-1', 2, 1],
      ['m', 3, 2],
      ['cue-2', 3, 2],
      ['cue-3', -1, 4],
    ]);
    expect(plan.trailingPause).toBe(1);
    expect(plan.speakers).toEqual(['guest']);
  });

  it('treats a cue inside a word as before it', () => {
    const plan = planScript(parseScript('the tri{show x}angle'));
    expect(plan.words.map((w) => w.text)).toEqual(['the', 'triangle']);
    expect(plan.timed[0]).toMatchObject({ next: 1, prev: 0 });
  });
});
