import { audioGraph, bus } from '@omni/audio';
import { at, composition, evaluate, prepare, rect, tween } from '@omni/core';
import { describe, expect, it } from 'vitest';
import { fakeProvider } from '../fake/fake-provider.ts';
import { collectStream } from '../provider/collect.ts';
import type { SpeechProvider, SpeechRequest } from '../provider/types.ts';
import { narrate } from './narrate.ts';
import { cueAnchor, narrationAnchors, narrationData, parseNarrationData, voiceAnchors, voiceClip } from './result.ts';

type Fake = ReturnType<typeof fakeProvider>;

/** The fake's exact word starts on the narration timeline: each request's place plus the fake's own times. */
function fakeStarts(n: Awaited<ReturnType<typeof narrate>>, provider: Fake, lang = 'en', speed = 1): number[] {
  return n.requests.flatMap((r) => provider.plan({ text: r.text, lang, speed }).words.map((w) => r.start + w.start));
}

describe('narrate with the fake provider', () => {
  it('resolves every cue to its word with 0 ms error', async () => {
    const provider = fakeProvider();
    const script =
      '{mark intro}Every shape starts from a {show dot}point. {pause 0.4}Two dots draw a {show line}line{glow line @end}. Three make a {show tri ~}triangle, and 4 make a {show square +0.25s}square.';
    const n = await narrate(script, { provider, lang: 'en' });
    expect(n.timing).toBe('exact');
    expect(n.alignment.ratio).toBe(1);
    expect(n.requests).toHaveLength(2);
    const starts = fakeStarts(n, provider);
    expect(n.words.map((w) => w.start)).toEqual(starts);
    const byId = Object.fromEntries(n.cues.map((c) => [c.id, c]));
    const word = (text: string) => n.words.findIndex((w) => w.text === text);
    expect(byId['cue-0']?.start).toBe(starts[word('point.')]);
    expect(byId['cue-1']?.start).toBe(starts[word('line.')]);
    expect(byId['cue-2']?.start).toBe(n.words[word('line.')]?.end);
    expect(byId['cue-3']).toMatchObject({ span: true, end: byId['cue-4']?.start, ref: 'triangle,' });
    expect(byId['cue-4']?.start).toBe((starts[word('square.')] as number) + 0.25);
    expect(n.marks[0]).toMatchObject({ id: 'intro', start: starts[0] });
    // The pause is silence on the timeline.
    const firstEnd = (n.requests[0]?.start as number) + (n.requests[0]?.duration as number);
    expect((n.requests[1]?.start as number) - firstEnd).toBeCloseTo(0.4, 9);
    // Cue error against the fake's word starts, for every cue that fires on a word start.
    const errors = n.cues.filter((c) => c.edge === 'start').map((c) => c.start - (starts[c.word] as number) - c.offset);
    expect(errors.map((e) => Math.abs(e) * 1000)).toEqual(errors.map(() => 0));
  });

  it('matches narration digits to the fake’s number words, and number words to digits', async () => {
    const provider = fakeProvider();
    const digits = await narrate('There are {count}42 of them.', { provider });
    expect(digits.requests[0]?.text).toBe('There are 42 of them.');
    expect(digits.alignment.ratio).toBe(1);
    expect(digits.cues[0]?.start).toBe(fakeStarts(digits, provider)[2]);
    const reporter = fakeProvider({ wordText: (w) => (w === 'forty-two' ? '42' : w) });
    const reverse = await narrate('There are {count}forty-two of them.', { provider: reporter });
    expect(reverse.alignment.ratio).toBe(1);
    expect(reverse.cues[0]?.start).toBe(fakeStarts(reverse, reporter)[2]);
  });

  it('narrates French and Arabic', async () => {
    const provider = fakeProvider();
    const fr = await narrate('Il y a {show}71 côtés.', { provider, lang: 'fr' });
    expect(fr.alignment.ratio).toBe(1);
    expect(fr.cues[0]?.start).toBe(fakeStarts(fr, provider, 'fr')[3]);
    const ar = await narrate('كل شكل يبدأ من {show dot}نقطة. ٤ تصنع {show square}مربعا.', { provider, lang: 'ar' });
    expect(ar.alignment.ratio).toBe(1);
    const starts = fakeStarts(ar, provider, 'ar');
    expect(ar.cues.map((c) => c.start)).toEqual([starts[4], starts[7]]);
  });

  it('gives each speaker their voice and strips directions for providers without them', async () => {
    const seen: SpeechRequest[] = [];
    const inner = fakeProvider();
    const spy: SpeechProvider = {
      ...inner,
      stream: (r) => {
        seen.push(r);
        return inner.stream(r);
      },
      synthesize: (r) => collectStream(spy.stream(r)),
    };
    const n = await narrate('@host: [warmly] Welcome back.\n@guest: Thanks, {wave}hi!', {
      provider: spy,
      voices: { host: 'low', guest: 'high' },
    });
    expect(seen.map((r) => [r.text, r.voice])).toEqual([
      ['Welcome back.', 'low'],
      ['Thanks, hi!', 'high'],
    ]);
    expect(n.words.map((w) => w.speaker)).toEqual(['host', 'host', 'guest', 'guest']);
    await expect(narrate('@host: hi', { provider: spy, voices: { hots: 'x' } })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_BAD_OPTIONS',
    });
  });

  it('splits text over the provider limit at sentences and keeps cues exact across requests', async () => {
    const provider = fakeProvider({ audio: 'silent', sampleRate: 8000 });
    const script = Array.from({ length: 100 }, (_, i) => `Sentence ${i} has a {mark m${i}}word in it.`).join(' ');
    const n = await narrate(script, { provider });
    expect(n.requests.length).toBeGreaterThan(1);
    for (const r of n.requests) {
      expect(new TextEncoder().encode(r.text).length).toBeLessThanOrEqual(2000);
      expect(r.text.endsWith('.')).toBe(true);
    }
    const starts = fakeStarts(n, provider);
    expect(n.marks.map((m) => m.start)).toEqual(n.marks.map((m) => starts[m.word]));
  });

  it('falls back to transcription when the provider gives no timings', async () => {
    const script = 'Two points draw a {show line}line, and three make a {show tri}triangle.';
    const provider = fakeProvider({ timing: 'none' });
    const n = await narrate(script, { provider });
    expect(n.timing).toBe('transcribed');
    expect(n.requests[0]?.timing).toBe('transcribed');
    const exact = fakeStarts(n, provider);
    for (const c of n.cues) expect(Math.abs(c.start - (exact[c.word] as number))).toBeLessThan(0.006);
    const asked = await narrate(script, { provider: fakeProvider(), wordTiming: false });
    expect(asked.timing).toBe('transcribed');
  });

  it('refuses blocked text before any request, unmatched words, and missing timings', async () => {
    let calls = 0;
    const inner = fakeProvider();
    const counting: SpeechProvider = {
      ...inner,
      synthesize: (r) => {
        calls++;
        return inner.synthesize(r);
      },
    };
    await expect(narrate('This is p0rn.', { provider: counting })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_BLOCKED_TEXT',
    });
    await expect(narrate('[whispers porn] hello', { provider: counting })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_BLOCKED_TEXT',
    });
    expect(calls).toBe(0);
    await narrate('[whispers] hello', { provider: counting });
    expect(calls).toBe(1);
    const liar = fakeProvider({ wordText: () => 'zzz' });
    await expect(narrate('every shape starts here', { provider: liar })).rejects.toMatchObject({
      code: 'OMNI_SPEECH_ALIGN',
    });
    const mute: SpeechProvider = { ...fakeProvider({ timing: 'none' }) };
    delete (mute as { transcribe?: unknown }).transcribe;
    await expect(narrate('hello', { provider: mute })).rejects.toMatchObject({ code: 'OMNI_SPEECH_NO_TIMINGS' });
  });
});

describe('narrations in compositions', () => {
  it('becomes word, cue and marker anchors and a voice clip that core and audio accept', async () => {
    const n = await narrate('{mark start}Every {show dot}shape {show tri ~}moves.', { provider: fakeProvider() });
    const data = parseNarrationData(JSON.parse(JSON.stringify(narrationData(n))));
    const anchors = narrationAnchors(data, { start: 1.5 });
    expect(anchors['word-1']).toMatchObject({ kind: 'word', ref: 'shape', time: 1.5 + (n.words[1]?.start as number) });
    expect(anchors['cue-0']).toMatchObject({ kind: 'word', ref: 'shape' });
    expect(anchors.start).toMatchObject({ kind: 'marker', ref: 'start' });
    expect(cueAnchor(data, 'show', 'tri')).toBe('cue-1');
    expect(() => cueAnchor(data, 'show', 'tir')).toThrow(/Did you mean \{show tri\}/);
    const clip = voiceClip(data, { id: 'vo', asset: 'vo', start: 1.5 });
    expect(clip).toMatchObject({
      kind: 'voice',
      start: 1.5,
      words: data.words.map(({ text, start, end }) => ({ text, start, end })),
    });
    const graph = audioGraph({ nodes: [clip, bus({ id: 'out', inputs: ['vo'] })], output: 'out' });
    expect(voiceAnchors(graph)['vo.cue-1']?.time).toBe(anchors['cue-1']?.time);
    const ir = composition({
      id: 'n',
      width: 64,
      height: 64,
      fps: 30,
      duration: 4,
      anchors,
      audio: graph,
      assets: { vo: { kind: 'audio', src: 'vo.wav' } },
      children: [
        rect({
          id: 'dot',
          width: 10,
          height: 10,
          fill: '#fff',
          opacity: tween(0, 1, { start: at('cue-0'), duration: 0.2 }),
        }),
      ],
    });
    prepare(ir);
    const cue = anchors['cue-0']?.time as number;
    expect(evaluate(ir, cue - 0.01).ops.find((o) => o.id === 'dot')).toBeUndefined();
    const after = evaluate(ir, cue + 0.2).ops.find((o) => o.id === 'dot');
    expect(after?.op === 'rect' ? after.opacity : 0).toBe(1);
  });
});
