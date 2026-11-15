import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SseParser, sseEvents } from './sse.ts';

function parseAll(text: string, cuts: number[] = []): { event: string | undefined; data: string }[] {
  const parser = new SseParser();
  const out = [];
  let at = 0;
  for (const cut of [...new Set(cuts.map((c) => c % (text.length + 1)))].sort((a, b) => a - b)) {
    out.push(...parser.push(text.slice(at, cut)));
    at = cut;
  }
  out.push(...parser.push(text.slice(at)), ...parser.flush());
  return out;
}

describe('SseParser', () => {
  it('parses events, event names, comments, multi-line data and both newline styles', () => {
    const text = ': hello\r\nevent: a\r\ndata: 1\r\n\r\ndata: x\ndata: y\n\nid: 5\n\nevent: b\ndata:z\r\r';
    expect(parseAll(text)).toEqual([
      { event: 'a', data: '1' },
      { event: undefined, data: 'x\ny' },
      { event: 'b', data: 'z' },
    ]);
  });

  it('dispatches a last event that has no closing blank line, and drops a bare byte order mark', () => {
    expect(parseAll('\ufeffdata: [DONE]')).toEqual([{ event: undefined, data: '[DONE]' }]);
  });

  it('gives the same events however the text is cut, including between \\r and \\n', () => {
    const alphabet = ['data: ', 'event: ', ': c', '\n', '\r', '\r\n', 'x', 'é', '😀', '{"a":1}', ' '];
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...alphabet), { maxLength: 40 }),
        fc.array(fc.nat(), { maxLength: 10 }),
        (parts, cuts) => {
          const text = parts.join('');
          expect(parseAll(text, cuts)).toEqual(parseAll(text));
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('sseEvents', () => {
  it('decodes UTF-8 characters split across byte chunks', async () => {
    const bytes = new TextEncoder().encode('data: héllo 😀 مرحبا\n\ndata: two\n\n');
    for (let size = 1; size <= 5; size++) {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
          controller.close();
        },
      });
      const out: string[] = [];
      for await (const e of sseEvents(stream)) out.push(e.data);
      expect(out).toEqual(['héllo 😀 مرحبا', 'two']);
    }
  });

  it('cancels the byte stream when the consumer stops early', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('data: x\n\n'));
      },
      cancel() {
        cancelled = true;
      },
    });
    for await (const _ of sseEvents(stream)) break;
    expect(cancelled).toBe(true);
  });
});
