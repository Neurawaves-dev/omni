import { decodeWav } from '@omni/audio';
import { describe, expect, it } from 'vitest';
import type { SpeechEvent } from '../provider/types.ts';
import { fakePlan, fakeProvider } from './fake-provider.ts';

async function events(stream: AsyncIterable<SpeechEvent>): Promise<SpeechEvent[]> {
  const out: SpeechEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

describe('the fake provider', () => {
  it('streams meta, audio and words events, then done, like the Neurawaves stream', async () => {
    const list = await events(fakeProvider({ chunkBytes: 8192 }).stream({ text: 'Every shape starts with a point.' }));
    expect(list[0]).toMatchObject({
      type: 'meta',
      timing: 'exact',
      format: 'wav',
      mime: 'audio/wav',
      sampleRate: 24_000,
    });
    expect(list[list.length - 1]?.type).toBe('done');
    const audio = list.filter((e) => e.type === 'audio');
    expect(audio.length).toBeGreaterThan(3);
    expect(audio.map((e) => e.seq)).toEqual(audio.map((_, i) => i));
    const words = list.flatMap((e) => (e.type === 'words' ? e.words : []));
    expect(words.map((w) => w.text)).toEqual(['Every', 'shape', 'starts', 'with', 'a', 'point.']);
    // Words arrive interleaved with the audio, not all at the end.
    expect(list.findIndex((e) => e.type === 'words')).toBeLessThan(list.length - 2);
  });

  it('is deterministic: the same request gives the same bytes; another voice or text does not', async () => {
    const a = await fakeProvider().synthesize({ text: 'Omni speaks.', voice: 'narrator' });
    const b = await fakeProvider().synthesize({ text: 'Omni speaks.', voice: 'narrator' });
    const c = await fakeProvider().synthesize({ text: 'Omni speaks.', voice: 'guest' });
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(Buffer.from(a.bytes).equals(Buffer.from(c.bytes))).toBe(false);
    expect(a.words).toEqual(b.words);
  });

  it('places words exactly where its audio has sound, and reports numbers as spoken words', async () => {
    const result = await fakeProvider().synthesize({ text: 'It has 4 sides and 125 corners.', lang: 'en' });
    expect(result.words.map((w) => w.text)).toEqual([
      'It',
      'has',
      'four',
      'sides',
      'and',
      'one',
      'hundred',
      'twenty-five',
      'corners.',
    ]);
    const wav = decodeWav(result.bytes);
    const samples = wav.channels[0] as Float32Array;
    const rms = (from: number, to: number) => {
      let sum = 0;
      const a = Math.round(from * wav.sampleRate);
      const b = Math.round(to * wav.sampleRate);
      for (let i = a; i < b; i++) sum += (samples[i] as number) ** 2;
      return Math.sqrt(sum / Math.max(1, b - a));
    };
    for (const w of result.words) expect(rms(w.start, w.end)).toBeGreaterThan(0.02);
    expect(rms(0, 0.1)).toBeLessThan(0.002);
    expect(result.words[2]?.start).toBeGreaterThan(result.words[1]?.end as number);
  });

  it('speaks Arabic and French, slower or faster', () => {
    const slow = fakePlan('كل شكل يبدأ من نقطة.', { lang: 'ar', speed: 0.5 });
    const fast = fakePlan('كل شكل يبدأ من نقطة.', { lang: 'ar', speed: 2 });
    expect(slow.words).toHaveLength(5);
    expect(slow.duration).toBeGreaterThan(fast.duration * 2.5);
    expect(fakePlan('Il y a 71 côtés.', { lang: 'fr' }).words.map((w) => w.text)).toEqual([
      'Il',
      'y',
      'a',
      'soixante-et-onze',
      'côtés.',
    ]);
  });

  it('refuses what the API refuses', async () => {
    const p = fakeProvider();
    await expect(p.synthesize({ text: '  ' })).rejects.toMatchObject({ code: 'OMNI_SPEECH_REFUSED' });
    await expect(p.synthesize({ text: 'a'.repeat(2001) })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_REFUSED',
      details: { status: 413, code: 'text_too_long' },
    });
    await expect(p.synthesize({ text: 'hi', speed: 3 })).rejects.toMatchObject({ details: { code: 'invalid_body' } });
  });

  it('without timings streams audio only, and transcription finds the words again', async () => {
    const p = fakeProvider({ timing: 'none' });
    const text = 'Two points draw a line, and three make a triangle.';
    const result = await p.synthesize({ text, lang: 'en' });
    expect(result.meta.timing).toBe('none');
    expect(result.words).toEqual([]);
    const transcript = await p.transcribe?.({ audio: result.bytes, mime: 'audio/wav', lang: 'en' });
    const exact = fakePlan(text, { lang: 'en' }).words;
    expect(transcript?.words.map((w) => w.text)).toEqual(exact.map((w) => w.text));
    transcript?.words.forEach((w, i) => {
      expect(Math.abs(w.start - (exact[i]?.start as number))).toBeLessThan(0.025);
      expect(Math.abs(w.end - (exact[i]?.end as number))).toBeLessThan(0.025);
    });
    await expect(p.transcribe?.({ audio: new Uint8Array(64), mime: 'audio/wav' })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_REFUSED',
    });
  });
});
