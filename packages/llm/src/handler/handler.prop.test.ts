/**
 * The text filter hook sees the stream in whatever pieces the provider sends.
 * Property: however the reply is cut into chunks, the client receives exactly
 * what the filter makes of the whole text, and no cue token (or half of one)
 * leaks through.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cueStripper } from '../../test/support/cue-stripper.ts';
import { accumulate, OpenAiShapedClient } from '../../test/support/openai-client.ts';
import { fakeLlm } from '../providers/fake.ts';
import { createChatCompletionsHandler } from './handler.ts';

const word = fc.constantFrom('A', 'triangle', 'has', 'three', 'sides,', 'and', 'angles.', 'مثلث', 'ثلاثة', 'Ça', '😀');
const cue = fc.constantFrom('{show tri}', '{glow tri @end}', '{pause 0.4}', '{label tri "Right angle"}', '{mark a}');
const piece = fc.oneof(
  { weight: 3, arbitrary: word },
  { weight: 1, arbitrary: cue },
  { weight: 1, arbitrary: fc.constant(' ') },
);

/** Cut `text` (by code points) at the given positions into non-empty chunks. */
function cut(text: string, points: number[]): string[] {
  const chars = Array.from(text);
  const marks = [...new Set(points.map((p) => p % (chars.length + 1)))].sort((a, b) => a - b);
  const out: string[] = [];
  let at = 0;
  for (const m of [...marks, chars.length]) {
    if (m > at) out.push(chars.slice(at, m).join(''));
    at = Math.max(at, m);
  }
  return out;
}

describe('filterText hook (property)', () => {
  it('gives the same text for any chunking, with every cue token removed', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(piece, { minLength: 1, maxLength: 24 }),
        fc.array(fc.nat(), { maxLength: 12 }),
        async (pieces, points) => {
          const text = pieces.join('');
          const chunks = cut(text, points);
          const whole = cueStripper();
          const expected = whole.push(text) + whole.flush();
          const fake = fakeLlm({ script: [{ text: chunks }] });
          const handler = createChatCompletionsHandler(fake, { filterText: () => cueStripper() });
          const client = new OpenAiShapedClient({
            baseURL: 'http://omni.test/v1',
            apiKey: 'k',
            fetch: (url, init) => handler(new Request(url, init)),
          });
          const seen = await accumulate(
            await client.chat.completions.create({
              model: 'm',
              stream: true,
              messages: [{ role: 'user', content: 'x' }],
            }),
          );
          expect(seen.content).toBe(expected);
          expect(seen.content).not.toMatch(/[{}]/);
        },
      ),
      { numRuns: 150 },
    );
  });
});
