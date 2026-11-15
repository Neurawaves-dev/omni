/**
 * fast-check generators for speech: cue-script ASTs that a parser could
 * produce (P15), narration scripts with words and cues (P3, P4, P5), word
 * timings and caption words (P8), and strings rich in cue-script syntax for
 * the malformed-input property.
 */
import fc from 'fast-check';
import type { CueNode, MarkNode, Script, ScriptNode } from '../src/script/ast.ts';

const pick = <T>(items: readonly T[]) => fc.constantFrom(...items);

/** Characters for narration text, cue syntax included (the printer must escape them). */
const TEXT_CHARS = [
  'a',
  'b',
  'e',
  'o',
  'T',
  'é',
  'ç',
  'ب',
  'ك',
  'ة',
  'ـ',
  '٣',
  '4',
  '2',
  ' ',
  ' ',
  '\t',
  '\n',
  '\r\n',
  '.',
  ',',
  '?',
  '؟',
  '-',
  "'",
  '"',
  ':',
  '{',
  '}',
  '[',
  ']',
  '\\',
  '@',
  '@x:',
  '~',
  '+',
  '😀',
];

export const textValue = fc
  .array(pick(TEXT_CHARS), { minLength: 1, maxLength: 12 })
  .map((parts) => parts.join(''))
  .filter((s) => s !== '');

const nameStart = pick(['a', 'b', 's', 'Z', '_', 'ع', 'é']);
const nameRest = fc.array(pick(['a', 'x', '1', '0', '_', '.', ':', '-', 'ب']), { maxLength: 6 }).map((p) => p.join(''));
export const verb = fc
  .tuple(nameStart, nameRest)
  .map(([a, b]) => a + b)
  .filter((v) => v !== 'pause' && v !== 'mark');
const speakerRest = fc.array(pick(['a', 'x', '1', '_', '.', '-', 'ب']), { maxLength: 6 }).map((p) => p.join(''));
export const speaker = fc.tuple(pick(['h', 'g', '_', '1', 'ع']), speakerRest).map(([a, b]) => a + b);
export const markName = fc.tuple(pick(['m', 'k', '1', '_', 'ع']), nameRest).map(([a, b]) => a + b);

/** Any argument without a line break: quoting and escaping are the printer's job. */
export const arg = fc
  .array(pick(['a', 'tri', ' ', '"', '\\', '{', '}', '[', ']', '@end', '~', '+0.2s', '-1', '=', 'x', 'ب', '']), {
    maxLength: 4,
  })
  .map((p) => p.join(''));

export const offset = fc.oneof(
  fc.constant(0),
  fc.integer({ min: 1, max: 3_600_000 }).map((ms) => ms / 1000),
  fc.integer({ min: 1, max: 3_600_000 }).map((ms) => -ms / 1000),
);

const modifiers = fc.record({
  edge: pick(['start', 'end'] as const),
  offset,
  span: fc.boolean(),
});

export const cueNode: fc.Arbitrary<CueNode> = fc
  .tuple(verb, fc.array(arg, { maxLength: 3 }), modifiers)
  .map(([v, args, m]) => ({ type: 'cue', verb: v, args, ...m }));

const pauseNode = fc.integer({ min: 1, max: 60_000 }).map((ms): ScriptNode => ({ type: 'pause', seconds: ms / 1000 }));

const directionValue = fc
  .array(pick(['whispers', 'excited', ' ', 'slow', 'ب', '"', '@', ':', '~']), { minLength: 1, maxLength: 4 })
  .map((p) => p.join('').trim())
  .filter((v) => v !== '');

type Kind = 'text' | 'cue' | 'pause' | 'mark' | 'direction' | 'turn';

/** Scripts a parser could produce: no adjacent text nodes, turns only at line starts, unique marker names. */
export const scriptAst: fc.Arbitrary<Script> = fc
  .array(
    fc.tuple(
      pick<Kind>(['text', 'text', 'cue', 'cue', 'pause', 'mark', 'direction', 'turn']),
      textValue,
      cueNode,
      pauseNode,
      markName,
      modifiers,
      directionValue,
      speaker,
    ),
    { maxLength: 14 },
  )
  .map((items) => {
    const body: ScriptNode[] = [];
    const marks = new Set<string>();
    let lineStart = true;
    for (const [kind, text, cue, pause, name, mods, direction, who] of items) {
      const prev = body[body.length - 1];
      if (kind === 'text') {
        if (prev?.type === 'text') continue;
        body.push({ type: 'text', value: text });
        lineStart = /[\n\r\u2028\u2029][ \t]*$/.test(text) || (lineStart && /^[ \t]*$/.test(text));
        continue;
      }
      if (kind === 'turn') {
        if (!lineStart) {
          // A turn needs a line of its own: break the line first when the previous node allows it.
          if (prev?.type === 'text') continue;
          body.push({ type: 'text', value: '\n' });
        }
        body.push({ type: 'turn', speaker: who });
        lineStart = false;
        continue;
      }
      if (kind === 'mark') {
        if (marks.has(name)) continue;
        marks.add(name);
        body.push({ type: 'mark', name, ...mods } satisfies MarkNode);
      } else if (kind === 'cue') body.push(cue);
      else if (kind === 'pause') body.push(pause);
      else body.push({ type: 'direction', value: direction });
      lineStart = false;
    }
    return { type: 'script', body } as Script;
  });

/** Strings dense with cue-script syntax, for the never-crash property. */
export const scriptLike = fc
  .array(
    pick([
      'a',
      'word ',
      ' ',
      '\n',
      '\r',
      '{',
      '}',
      '[',
      ']',
      '\\',
      '\\{',
      '"',
      '@',
      '@end',
      '@host:',
      '~',
      '+0.2s',
      '+0.2',
      '-5ms',
      '{pause',
      '{pause 0.4}',
      '{mark ',
      'mark',
      '{show tri}',
      '{ }',
      '[whispers]',
      '\u2028',
      'ب',
      '٤',
      '😀',
      '\uD800',
    ]),
    { maxLength: 40 },
  )
  .map((parts) => parts.join(''));

const WORDS = [
  'every',
  'shape',
  'starts',
  'with',
  'a',
  'point',
  'line',
  'triangle,',
  'square.',
  '4',
  '12',
  'كل',
  'شكل',
  'نقطة.',
  'café',
  'l’eau',
  'forty-two',
  'end?',
];

/** A narration script: words with cues, markers, pauses and turns between them. */
export const narrationScript = fc
  .array(
    fc.oneof(
      { weight: 6, arbitrary: pick(WORDS).map((w) => ({ kind: 'word' as const, w })) },
      { weight: 2, arbitrary: cueNode.map((c) => ({ kind: 'cue' as const, c })) },
      {
        weight: 1,
        arbitrary: fc.integer({ min: 50, max: 800 }).map((ms) => ({ kind: 'pause' as const, s: ms / 1000 })),
      },
      { weight: 1, arbitrary: markName.map((n) => ({ kind: 'mark' as const, n })) },
      { weight: 1, arbitrary: pick(['host', 'guest']).map((s) => ({ kind: 'turn' as const, s })) },
    ),
    { minLength: 1, maxLength: 24 },
  )
  .map((items) => {
    const body: ScriptNode[] = [];
    const marks = new Set<string>();
    let text = '';
    const flush = () => {
      if (text !== '') body.push({ type: 'text', value: text });
      text = '';
    };
    for (const item of items) {
      if (item.kind === 'word') text += `${item.w} `;
      else if (item.kind === 'turn') {
        text += '\n';
        flush();
        body.push({ type: 'turn', speaker: item.s });
        text = ' ';
      } else {
        flush();
        if (item.kind === 'cue') body.push(item.c);
        else if (item.kind === 'pause') body.push({ type: 'pause', seconds: item.s });
        else if (!marks.has(item.n)) {
          marks.add(item.n);
          body.push({ type: 'mark', name: item.n, edge: 'start', offset: 0, span: false });
        }
      }
    }
    flush();
    return { type: 'script', body } as Script;
  });

/** Timed caption words: positive durations, gaps that are sometimes long. */
export const captionWords = fc
  .array(
    fc.record({
      text: fc
        .array(pick(['a', 'word', 'longerword', 'كلمة', 'é', '42', '.', ',', '😀', 'x']), {
          minLength: 1,
          maxLength: 4,
        })
        .map((p) => p.join('')),
      gap: fc.oneof(
        { weight: 8, arbitrary: fc.double({ min: 0, max: 0.4, noNaN: true }) },
        { weight: 1, arbitrary: fc.double({ min: 0, max: 4, noNaN: true }) },
      ),
      length: fc.double({ min: 0, max: 1.5, noNaN: true }),
    }),
    { minLength: 0, maxLength: 60 },
  )
  .map((items) => {
    let t = 0;
    return items.map(({ text, gap, length }) => {
      const start = t + gap;
      const end = start + length;
      t = end;
      return { text, start, end };
    });
  });
