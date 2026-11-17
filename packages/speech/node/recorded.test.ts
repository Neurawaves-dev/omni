/**
 * Real Neurawaves speech, recorded once (T7b) and replayed with no network:
 * alignment, cue timing against an onset clock on the decoded audio, number
 * spelling, voice directions and the transcription fallback.
 */
import { describe, expect, it } from 'vitest';
import { narrate } from '../src/narrate/narrate.ts';
import type { NarrationResult } from '../src/narrate/result.ts';
import {
  cueClock,
  errorStats,
  loadRecorded,
  onsetClock,
  RECORDED,
  type RecordedFixture,
  replayProvider,
} from '../test/recorded.ts';
import { ffmpegDecoder } from './ffmpeg-decode.ts';

const SNAP = { maxShiftMs: 2000 };

const narrations = new Map<string, Promise<NarrationResult>>();
function replay(
  name: (typeof RECORDED)[number],
  options: { wordTiming?: boolean; snap?: boolean } = {},
): Promise<NarrationResult> {
  const key = `${name}|${options.wordTiming ?? true}|${options.snap ?? false}`;
  let n = narrations.get(key);
  if (n === undefined) {
    const f = loadRecorded(name);
    n = narrate(f.script, {
      provider: replayProvider(f),
      lang: f.lang,
      speed: f.speed,
      decoder: ffmpegDecoder,
      ...(options.wordTiming === undefined ? {} : { wordTiming: options.wordTiming }),
      ...(options.snap === true ? { snapToOnsets: SNAP } : {}),
    });
    narrations.set(key, n);
  }
  return n;
}

const english = RECORDED.filter((n) => n.endsWith('-en') || n.startsWith('directions'));
const arabic = RECORDED.filter((n) => n.endsWith('-ar'));
const providerWords = (f: RecordedFixture) => f.requests.flatMap((r) => r.words.map((w) => w.text));

describe('recorded real speech', () => {
  it('replays every recording with the requests it was recorded with, every narration word matched', async () => {
    for (const name of RECORDED) {
      const f = loadRecorded(name);
      const provider = replayProvider(f);
      const n = await narrate(f.script, { provider, lang: f.lang, speed: f.speed, decoder: ffmpegDecoder });
      expect(provider.calls).toEqual(f.requests.map((r) => r.text));
      expect(n.timing).toBe('exact');
      expect(n.alignment.ratio).toBe(1);
      // Each request's decoded audio, primer dropped, runs to the provider's duration plus at most two frames.
      for (const [k, r] of n.requests.entries()) {
        const recorded = f.requests[k]?.durationMs as number;
        expect(r.duration * 1000 - recorded).toBeGreaterThanOrEqual(-1);
        expect(r.duration * 1000 - recorded).toBeLessThan((2 * 1152 * 1000) / 44_100);
      }
    }
  });

  it('puts English cues on the sound: p95 under 65 ms against onsets, no bias', async () => {
    const words: number[] = [];
    const cues: number[] = [];
    for (const name of english) {
      const n = await replay(name);
      words.push(...onsetClock(n).map((r) => r.error));
      cues.push(...cueClock(n).map((r) => r.error));
    }
    const w = errorStats(words);
    const c = errorStats(cues);
    // Measured in T7b: words n 40, mean -15, p50 23, p95 53 ms; cues n 16, p95 61 ms. With the MP3
    // primer left in, the mean is -66 ms and p95 110 ms.
    expect(w.n).toBeGreaterThanOrEqual(38);
    expect(Math.abs(w.meanMs)).toBeLessThanOrEqual(25);
    expect(w.p95Ms).toBeLessThanOrEqual(60);
    expect(c.n).toBe(16);
    expect(c.p95Ms).toBeLessThanOrEqual(65);
  });

  it('times most Arabic words as well, but gross errors from the provider remain', async () => {
    const rows = [];
    for (const name of arabic) rows.push(...onsetClock(await replay(name)));
    const s = errorStats(rows.map((r) => r.error));
    // Measured in T7b: n 28, p50 29 ms; 6 words off by 0.47 to 1.86 s (after a digit or a sentence end).
    expect(s.n).toBeGreaterThanOrEqual(26);
    expect(s.p50Ms).toBeLessThanOrEqual(40);
    expect(rows.filter((r) => Math.abs(r.error) > 0.3).length).toBeLessThanOrEqual(6);
  });

  it('snaps cues onto the sound (T7c): p95 within 50 ms in English and Arabic, against two differently tuned clocks', async () => {
    // The clock `snapToOnsets` uses (the target, 50 ms), and a second detector with other levels and window, whose
    // onsets sit up to 55 ms from the first one's on slow-rising words, so "snapped" is not true only by
    // construction (60 ms). Measured before: English words p95 53 ms, Arabic 1669 ms (6 gross errors).
    const clocks = [
      { options: {}, p95: 50 },
      { options: { edgeDb: 30, window: 0.01, speechDb: 25 }, p95: 60 },
    ];
    for (const [names, minWords] of [
      [english, 38],
      [arabic, 26],
    ] as const) {
      for (const { options: clock, p95 } of clocks) {
        const words: number[] = [];
        const cues: number[] = [];
        for (const name of names) {
          const n = await replay(name, { snap: true });
          expect(n.alignment.ratio).toBe(1);
          words.push(...onsetClock(n, clock).map((r) => r.error));
          cues.push(...cueClock(n, clock).map((r) => r.error));
        }
        const w = errorStats(words);
        const c = errorStats(cues);
        expect(w.n).toBeGreaterThanOrEqual(minWords);
        expect(w.p95Ms).toBeLessThanOrEqual(p95);
        expect(w.maxMs).toBeLessThanOrEqual(300);
        expect(c.n).toBe(16);
        expect(c.p95Ms).toBeLessThanOrEqual(p95);
      }
    }
  });

  it('snaps without breaking the narration: the same words, in order, inside the audio, the same audio', async () => {
    for (const name of RECORDED) {
      const plain = await replay(name);
      const snapped = await replay(name, { snap: true });
      expect(snapped.words.map((w) => w.text)).toEqual(plain.words.map((w) => w.text));
      expect(snapped.duration).toBe(plain.duration);
      expect(snapped.audio.channels[0]).toEqual(plain.audio.channels[0]);
      snapped.words.forEach((w, i) => {
        expect(w.end).toBeGreaterThanOrEqual(w.start);
        expect(w.end).toBeLessThanOrEqual(snapped.duration);
        if (i > 0) expect(w.start).toBeGreaterThanOrEqual(snapped.words[i - 1]?.start as number);
      });
      for (const [i, c] of snapped.cues.entries()) {
        expect(c.id).toBe(plain.cues[i]?.id);
        if (i > 0) expect(c.start).toBeGreaterThanOrEqual(snapped.cues[i - 1]?.start as number);
      }
    }
  });

  it('snaps transcribed timings too', async () => {
    const n = await replay('corpus-en', { wordTiming: false, snap: true });
    expect(n.timing).toBe('transcribed');
    const s = errorStats(cueClock(n).map((r) => r.error));
    // Without snapping the same cues have p95 68 ms (T7b).
    expect(s.n).toBe(16);
    expect(s.p95Ms).toBeLessThanOrEqual(50);
  });

  it('records how the timings spell numbers and symbols: written digits, split at punctuation, symbols dropped', async () => {
    const en = loadRecorded('numbers-en');
    const tokens = providerWords(en);
    // "In 1999 ... rose 3.5% and ran 2x faster ... 50 % higher ... at 10:30 on 15/11/2026 ... November 15th
    // ... $5.99, about 1,250 euros, and 3/4 of the team came 1st. The low was -2°C, the score 7-3,
    // the plan 2.0 & more, item #4 of 100+."
    expect(tokens.slice(0, 8)).toEqual(['In', '1999', 'the', 'price', 'rose', '3', '5', 'and']);
    for (const run of [
      ['10', '30'],
      ['15', '11', '2026'],
      ['5', '99'],
      ['1', '250'],
      ['3', '4'],
      ['2', 'C'],
      ['7', '3'],
      ['2', '0', 'more'],
    ]) {
      const at = tokens.findIndex((_, i) => run.every((t, k) => tokens[i + k] === t));
      expect(at, run.join(' ')).toBeGreaterThan(0);
    }
    for (const kept of ['2x', '15th', '1st', '100']) expect(tokens).toContain(kept);
    for (const dropped of ['%', '&', '#4', '+', '°']) expect(tokens.some((t) => t.includes(dropped))).toBe(false);
    const ar = providerWords(loadRecorded('numbers-ar'));
    expect(ar.slice(0, 7)).toEqual(['في', 'عام', '١٩٩٩', 'ارتفع', 'السعر', '٣', '٥']);
    // Narration words span every provider part: "3.5%" from "3" to "5"; "1999" ends where "the" starts.
    const n = await replay('numbers-en');
    const word = (text: string) => n.words.find((w) => w.text === text);
    const r0 = en.requests[0]?.words ?? [];
    expect(word('3.5%')).toMatchObject({ start: r0[5]?.start, end: r0[6]?.end, source: 'exact' });
    expect(word('1999')).toMatchObject({ start: 0.24, end: 1.12 });
  });

  it('never times or speaks a voice direction', async () => {
    const plain = providerWords(loadRecorded('directions-plain'));
    for (const name of ['directions-warmly', 'directions-whispers'] as const) {
      const f = loadRecorded(name);
      expect(f.requests[0]?.text.startsWith('[')).toBe(true);
      expect(providerWords(f)).toEqual(plain);
      expect(f.requests[0]?.transcript?.text).toBe('Every shape starts from a point. Two dots draw a line.');
      const n = await replay(name);
      expect(n.words.map((w) => w.text)).toEqual([
        'Every',
        'shape',
        'starts',
        'from',
        'a',
        'point.',
        'Two',
        'dots',
        'draw',
        'a',
        'line.',
      ]);
    }
    // "[laughing]" is performed: the transcription hears a laugh where the direction was.
    const excited = loadRecorded('directions-excited');
    expect(excited.requests[0]?.transcript?.text).toMatch(/line\. \[[a-z]+\] Two dots/);
  });

  it('falls back to the recorded transcription without word timings (R14.3)', async () => {
    const n = await replay('corpus-en', { wordTiming: false });
    expect(n.timing).toBe('transcribed');
    expect(n.alignment.ratio).toBeGreaterThanOrEqual(0.95);
    const s = errorStats(cueClock(n).map((r) => r.error));
    // Measured in T7b: n 16, mean +27, p95 68 ms (the transcription runs on the same 80 ms grid).
    expect(s.n).toBe(16);
    expect(s.p95Ms).toBeLessThanOrEqual(80);
  });
});
