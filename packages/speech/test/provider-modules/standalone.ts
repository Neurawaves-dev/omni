/**
 * A provider module that imports nothing from Omni, as an outside provider
 * would: one tone burst per word as a 16 kHz WAV, with exact word times. Its
 * errors are plain Error objects with an OMNI_SPEECH_* `code`, which
 * loadProvider turns into OmniErrors. For tests of module loading and of the
 * provider contract.
 */
type Word = { text: string; start: number; end: number };
type Request = { text: string; speed?: number; wordTiming?: boolean; voice?: string; lang?: string };
type Options = { voice?: string; log?: (line: string) => void; [key: string]: unknown };

const RATE = 16_000;
const MAX_BYTES = 500;
const encoder = new TextEncoder();

function refuse(message: string): Error {
  return Object.assign(new Error(`The standalone provider refused the request: ${message}`), {
    code: 'OMNI_SPEECH_BAD_OPTIONS',
    hint: 'The standalone test provider takes 1 to 500 bytes at a speed from 0.5 to 2.',
    details: { provider: 'standalone' },
  });
}

function plan(text: string, speed: number): { words: Word[]; duration: number } {
  const words: Word[] = [];
  let t = 0.1;
  for (const token of text.split(/\s+/).filter(Boolean)) {
    const seconds = (0.08 + 0.05 * [...token].length) / speed;
    words.push({ text: token, start: t, end: t + seconds });
    t += seconds + 0.06 / speed;
  }
  return { words, duration: t + 0.1 };
}

function wav(words: Word[], duration: number): Uint8Array {
  const frames = Math.round(duration * RATE);
  const out = new Uint8Array(44 + frames * 2);
  const view = new DataView(out.buffer);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, out.length - 8, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, frames * 2, true);
  words.forEach((w, k) => {
    const hz = 180 + 20 * (k % 5);
    for (let i = Math.round(w.start * RATE); i < Math.min(frames, Math.round(w.end * RATE)); i++) {
      view.setInt16(44 + i * 2, Math.round(8000 * Math.sin((2 * Math.PI * hz * i) / RATE)), true);
    }
  });
  return out;
}

export default function createProvider(options: Options = {}) {
  const capabilities = { directions: false, maxTextBytes: MAX_BYTES, speed: { min: 0.5, max: 2 } };
  const check = (request: Request) => {
    if (typeof request.text !== 'string' || request.text.trim() === '') throw refuse('text is empty.');
    const bytes = encoder.encode(request.text).length;
    if (bytes > MAX_BYTES) throw refuse(`text is ${bytes} bytes.`);
    const speed = request.speed ?? 1;
    if (!(speed >= 0.5 && speed <= 2)) throw refuse(`speed ${speed} is outside 0.5 to 2.`);
  };
  async function* stream(request: Request) {
    check(request);
    const { words, duration } = plan(request.text, request.speed ?? 1);
    const bytes = wav(words, duration);
    const exact = request.wordTiming !== false;
    yield {
      type: 'meta' as const,
      id: `standalone-${bytes.length}`,
      timing: exact ? ('exact' as const) : ('none' as const),
      format: 'wav' as const,
      mime: 'audio/wav',
      sampleRate: RATE,
    };
    for (let seq = 0, at = 0; at < bytes.length; seq++, at += 4096) {
      yield { type: 'audio' as const, seq, mime: 'audio/wav', bytes: bytes.slice(at, at + 4096) };
    }
    if (exact) yield { type: 'words' as const, words };
    yield { type: 'done' as const, durationMs: Math.round(duration * 1000) };
  }
  async function synthesize(request: Request) {
    let meta: unknown;
    const chunks: Uint8Array[] = [];
    const words: Word[] = [];
    for await (const event of stream(request)) {
      if (event.type === 'meta') meta = event;
      else if (event.type === 'audio') chunks.push(event.bytes);
      else if (event.type === 'words') words.push(...event.words);
    }
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    options.log?.(
      `standalone: ${encoder.encode(request.text).length} bytes, voice ${request.voice ?? options.voice ?? 'tone'}`,
    );
    return { meta, bytes, words };
  }
  /** Realtime transcription stand-in: commits "heard <ms> ms" on finalize or close; the term "refuse" fails it. */
  function listen(listenOptions: { sampleRate?: number; terms?: string[] } = {}) {
    const rate = listenOptions.sampleRate ?? 16_000;
    let ms = 0;
    let turn = 0;
    const listeners = new Set<(event: { type: string; [key: string]: unknown }) => void>();
    const committed: { text: string; turn: number }[] = [];
    const refused = listenOptions.terms?.includes('refuse') === true;
    const commit = () => {
      const t = { type: 'committed', turn, text: `heard ${Math.round(ms)} ms`, words: [], reason: 'finalize' };
      const full = { ...t, userTurn: true, audioStart: 0, audioEnd: ms / 1000 };
      for (const l of listeners) l(full);
      committed.push(full);
      turn += 1;
    };
    return {
      started: refused ? Promise.reject(refuse('the session was refused.')) : Promise.resolve(),
      send(pcm: Uint8Array) {
        ms += (pcm.length / 2 / rate) * 1000;
      },
      finalize: commit,
      on(listener: (event: { type: string; [key: string]: unknown }) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      nextTurn: async () => {
        if (refused) throw refuse('the session was refused.');
        const next = committed.shift();
        if (next === undefined) throw refuse('no turn was committed.');
        return next;
      },
      close: async () => {
        if (ms > 0 && turn === 0) commit();
        return { seconds: Math.ceil(ms / 1000) };
      },
    };
  }
  return {
    id: 'standalone',
    capabilities,
    stream,
    synthesize,
    listen,
    voices: async () => [{ id: 'tone', name: 'Tone', languages: ['en'], default: true }],
  };
}
