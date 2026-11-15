/**
 * Server-sent events over Web Streams. Handles any chunking of the bytes
 * (split inside a line, inside a UTF-8 character, between `\r` and `\n`),
 * comments, multi-line data and a final event without a closing blank line.
 */

export type SseEvent = { event: string | undefined; data: string };

/** Incremental SSE parser: `push` text, get the events it completed; `flush` at the end of the stream. */
export class SseParser {
  #buffer = '';
  #event: string | undefined;
  #data: string[] = [];
  #started = false;
  #skipLf = false;

  push(text: string): SseEvent[] {
    let chunk = text;
    if (!this.#started && chunk.length > 0) {
      this.#started = true;
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
    }
    if (this.#skipLf && chunk.length > 0) {
      if (chunk.charCodeAt(0) === 10) chunk = chunk.slice(1);
      this.#skipLf = false;
    }
    this.#buffer += chunk;
    const out: SseEvent[] = [];
    let start = 0;
    const buf = this.#buffer;
    for (let i = 0; i < buf.length; i++) {
      const c = buf.charCodeAt(i);
      if (c !== 10 && c !== 13) continue;
      const line = buf.slice(start, i);
      if (c === 13) {
        if (i + 1 < buf.length) {
          if (buf.charCodeAt(i + 1) === 10) i++;
        } else {
          this.#skipLf = true;
        }
      }
      start = i + 1;
      const done = this.#line(line);
      if (done !== null) out.push(done);
    }
    this.#buffer = buf.slice(start);
    return out;
  }

  /** The event in progress at the end of the stream, if it has data. */
  flush(): SseEvent[] {
    const out: SseEvent[] = [];
    if (this.#buffer.length > 0) {
      const done = this.#line(this.#buffer);
      this.#buffer = '';
      if (done !== null) out.push(done);
    }
    const last = this.#dispatch();
    if (last !== null) out.push(last);
    return out;
  }

  #line(line: string): SseEvent | null {
    if (line === '') return this.#dispatch();
    if (line.startsWith(':')) return null;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') this.#data.push(value);
    else if (field === 'event') this.#event = value;
    return null;
  }

  #dispatch(): SseEvent | null {
    if (this.#data.length === 0) {
      this.#event = undefined;
      return null;
    }
    const event = { event: this.#event, data: this.#data.join('\n') };
    this.#data = [];
    this.#event = undefined;
    return event;
  }
}

/** Events from a byte stream. Cancels the stream when the consumer stops early. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = new SseParser();
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const event of parser.push(decoder.decode(value, { stream: true }))) yield event;
    }
    for (const event of parser.push(decoder.decode())) yield event;
    for (const event of parser.flush()) yield event;
    finished = true;
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
