/**
 * A server-sent events parser (the WHATWG event-stream format): UTF-8 bytes
 * in any chunking, LF, CR or CRLF line ends, comments, multi-line data, the
 * `event` and `id` fields. An event still open when the stream ends is
 * delivered rather than dropped, so a final `done` without its blank line is
 * not lost. Browser-safe.
 */

export type SseEvent = { event: string; data: string; id?: string };

/** Parse an event stream from byte chunks. */
export async function* parseSse(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let first = true;
  let skipLf = false;
  let type = '';
  let data: string[] = [];
  let lastId: string | undefined;
  let hasData = false;

  const dispatch = (): SseEvent | null => {
    if (!hasData) {
      type = '';
      return null;
    }
    const event: SseEvent = { event: type === '' ? 'message' : type, data: data.join('\n') };
    if (lastId !== undefined) event.id = lastId;
    type = '';
    data = [];
    hasData = false;
    return event;
  };

  const line = (text: string): SseEvent | null => {
    if (text === '') return dispatch();
    if (text.startsWith(':')) return null;
    const colon = text.indexOf(':');
    const field = colon < 0 ? text : text.slice(0, colon);
    let value = colon < 0 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') {
      data.push(value);
      hasData = true;
    } else if (field === 'event') type = value;
    else if (field === 'id' && !value.includes('\u0000')) lastId = value;
    return null;
  };

  const drain = function* (): Generator<SseEvent> {
    let start = 0;
    for (let i = 0; i < buffer.length; i++) {
      const c = buffer[i];
      if (skipLf) {
        skipLf = false;
        if (c === '\n') {
          start = i + 1;
          continue;
        }
      }
      if (c === '\n' || c === '\r') {
        const event = line(buffer.slice(start, i));
        if (event !== null) yield event;
        if (c === '\r') {
          if (i + 1 < buffer.length) {
            if (buffer[i + 1] === '\n') i++;
          } else skipLf = true;
        }
        start = i + 1;
      }
    }
    buffer = buffer.slice(start);
  };

  for await (const chunk of chunks) {
    let text = decoder.decode(chunk, { stream: true });
    if (first && text !== '') {
      if (text.startsWith('\uFEFF')) text = text.slice(1);
      first = false;
    }
    buffer += text;
    yield* drain();
  }
  buffer += decoder.decode();
  yield* drain();
  if (buffer !== '') {
    const event = line(buffer);
    if (event !== null) yield event;
    buffer = '';
  }
  const last = dispatch();
  if (last !== null) yield last;
}

/** The chunks of a fetch Response body (or any web ReadableStream) as an async iterable; leaving early cancels it. */
export async function* streamChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  let finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        return;
      }
      if (value !== undefined) yield value;
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
