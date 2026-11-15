/**
 * Golden test for the speech reference scene examples/spine/narration.ts:
 * the committed narrations are what the fake provider makes, every cue fires
 * on its word with 0 ms error against the fake provider's word starts, the
 * Arabic re-voicing keeps every cue and its captions run right to left, the
 * frames and mixes hash to the committed values, and both renders mux a
 * 48 kHz stereo audio stream that ffprobe confirms.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { mixHash } from '@omni/audio';
import { evaluate } from '@omni/core';
import { checkRevoice, type NarrationData, narrationData, parseScript } from '@omni/speech';
import { narrationWav } from '@omni/speech/node';
import { type TextOpData, textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import { NARRATION_AR, NARRATION_EN } from '../spine/make-narration.ts';
import narration, { arabic, NARRATION_START, narrationAr, narrationEn } from '../spine/narration.ts';
import { makeNarrations, NARRATION_SPEED, narrationProvider, SCRIPT_EN } from '../spine/narration-script.ts';
import { environment, hashFrames } from './golden.ts';
import { mixScene, NARRATION_FRAMES, readNarrationGolden, SPINE } from './narration-golden.ts';

const run = promisify(execFile);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

beforeAll(async () => {
  await textReady();
});

/** Largest |cue time - (the fake provider's time of its word + offset)| in ms, over every cue and marker. */
function cueErrorMs(n: NarrationData, lang: string): number {
  const provider = narrationProvider();
  const starts: number[] = [];
  const ends: number[] = [];
  for (const r of n.requests) {
    for (const w of provider.plan({ text: r.text, lang, speed: NARRATION_SPEED }).words) {
      starts.push(r.start + w.start);
      ends.push(r.start + w.end);
    }
  }
  expect(starts).toHaveLength(n.words.length);
  let worst = 0;
  for (const c of [...n.cues, ...n.marks]) {
    const base = c.edge === 'end' ? (ends[c.word] as number) : (starts[c.word] as number);
    worst = Math.max(worst, Math.abs(c.start - (base + c.offset)) * 1000);
  }
  return worst;
}

describe('reference scene spine/narration', () => {
  it('commits the narrations the fake provider makes, English and its Arabic re-voicing', async () => {
    const { en, ar, arScript } = await makeNarrations();
    for (const [result, wav] of [
      [en, NARRATION_EN],
      [ar, NARRATION_AR],
    ] as const) {
      const bytes = narrationWav(result);
      expect(sha256(readFileSync(wav)), wav).toBe(sha256(bytes));
      const json = JSON.parse(readFileSync(wav.replace(/\.wav$/, '.json'), 'utf8'));
      expect(json).toEqual({ ...narrationData(result), sha256: sha256(bytes) });
    }
    expect(narrationEn.script).toBe(SCRIPT_EN);
    expect(narrationAr.script).toBe(arScript);
    expect(narrationAr.lang).toBe('ar');
    checkRevoice(parseScript(SCRIPT_EN), parseScript(arScript));
  });

  it('fires every cue on its word: 0 ms error against the fake provider’s word starts', () => {
    expect(narrationEn.timing).toBe('exact');
    expect(narrationAr.timing).toBe('exact');
    expect(cueErrorMs(narrationEn, 'en')).toBe(0);
    expect(cueErrorMs(narrationAr, 'ar')).toBe(0);
    // Re-voicing kept every cue, its order and target; only the times moved.
    const sig = (n: NarrationData) => n.cues.map((c) => [c.id, c.verb, c.args, c.edge, c.offset, c.span]);
    expect(sig(narrationAr)).toEqual(sig(narrationEn));
    expect(narrationAr.cues.map((c) => c.start)).not.toEqual(narrationEn.cues.map((c) => c.start));
  });

  it('is 12 s at 1080p30 with anchors on the words, a voice clip, and captions that follow them', () => {
    for (const [scene, n] of [
      [narration, narrationEn],
      [arabic, narrationAr],
    ] as const) {
      expect(scene).toMatchObject({ width: 1920, height: 1080, fps: { num: 30, den: 1 }, durationFrames: 360 });
      expect(scene.anchors['cue-0']).toMatchObject({
        kind: 'word',
        time: NARRATION_START + (n.cues[0]?.start as number),
      });
      expect(scene.anchors.intro?.kind).toBe('marker');
      expect(Object.keys(scene.anchors).filter((id) => id.startsWith('word-'))).toHaveLength(n.words.length);
      expect(scene.nodes.captions?.type).toBe('captions');
      expect(scene.assets.voice?.sha256).toBe(n.sha256);
      expect(NARRATION_START + n.duration).toBeLessThan(12);
    }
    const captionAt = (scene: typeof narration, t: number) => {
      const op = evaluate(scene, t).ops.find((o) => o.id === 'captions' && o.op === 'custom');
      return op?.op === 'custom' ? (op.data as unknown as TextOpData) : undefined;
    };
    const word = narrationAr.words[1] as { start: number };
    const ar = captionAt(arabic, NARRATION_START + word.start + 0.01) as TextOpData;
    expect(ar.spec.direction).toBe('rtl');
    expect(ar.spec.spans.map((s) => s.text).join('')).toBe('كل شكل يبدأ من نقطة.');
    const lit = ar.fills.map((f) => (f?.type === 'solid' ? Math.round((f.color[0] as number) * 255) : 0));
    expect(lit).toEqual([248, 251, 248, 248, 248]);
    const en = captionAt(narration, NARRATION_START + (narrationEn.words[5]?.start as number) + 0.01) as TextOpData;
    expect(en.spec.direction).toBe('ltr');
    expect(en.fills.map((f) => (f?.type === 'solid' ? Math.round((f.color[0] as number) * 255) : 0))).toEqual([
      248, 248, 248, 248, 248, 251,
    ]);
  });

  it('matches the golden frame hashes and mix hashes, English and Arabic', async () => {
    const golden = readNarrationGolden();
    const recorded = JSON.stringify(golden.recordedWith);
    const now = JSON.stringify(environment());
    for (const [scene, g] of [
      [narration, golden.en],
      [arabic, golden.ar],
    ] as const) {
      const frames = await hashFrames(scene, NARRATION_FRAMES, SPINE);
      for (const frame of NARRATION_FRAMES) {
        expect(frames[String(frame)], `${scene.id} frame ${frame} (recorded with ${recorded}, now ${now})`).toBe(
          g.frames[String(frame)],
        );
      }
      const first = await mixScene(scene);
      const second = await mixScene(scene);
      expect(mixHash(second.audio)).toBe(mixHash(first.audio));
      expect(mixHash(first.audio), `${scene.id} mix`).toBe(g.audio.blake3);
      expect(Math.abs((first.loudness?.integrated ?? 0) + 14)).toBeLessThanOrEqual(0.5);
    }
  });

  it('renders both to MP4 through omni render with a 48 kHz stereo audio stream', async () => {
    const out = fileURLToPath(new URL('../../out/test-examples-narration/', import.meta.url));
    mkdirSync(out, { recursive: true });
    try {
      const bin = fileURLToPath(new URL('../../packages/agent/bin/omni.ts', import.meta.url));
      const scene = fileURLToPath(new URL('../spine/narration.ts', import.meta.url));
      for (const [name, extra] of [
        ['narration-en.mp4', []],
        ['narration-ar.mp4', ['--export', 'arabic']],
      ] as const) {
        const file = join(out, name);
        await run(process.execPath, [bin, 'render', scene, '-o', file, '--frames', '60-119', ...extra], {
          env: { ...process.env, NODE_NO_WARNINGS: '1' },
        });
        const { stdout } = await run('ffprobe', [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_type,codec_name,sample_rate,channels,duration',
          '-of',
          'json',
          file,
        ]);
        const streams = (JSON.parse(stdout) as { streams: Record<string, string | number>[] }).streams;
        expect(streams.map((s) => s.codec_type)).toEqual(['video', 'audio']);
        expect(streams[1]).toMatchObject({ codec_name: 'aac', sample_rate: '48000', channels: 2 });
        expect(Math.abs(Number(streams[1]?.duration) - 2)).toBeLessThan(0.05);
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
