import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findFfmpeg, runProcess } from '@omni/render';
import { describe, expect, it } from 'vitest';
import { ffmpegDecoder, mp3Priming } from './ffmpeg-decode.ts';

const RATE = 44_100;
const meta = { type: 'meta', id: 'x', timing: 'exact', format: 'mp3', mime: 'audio/mpeg', sampleRate: RATE } as const;

/** Silence, then tone bursts with sharp starts at known samples. */
function signal(): Float32Array {
  const x = new Float32Array(Math.round(RATE * 0.8));
  for (const [at, f] of [
    [8820, 1000],
    [17_640, 1500],
    [26_460, 700],
  ] as const) {
    for (let i = 0; i < 1500; i++)
      x[at + i] = 0.5 * Math.sin((2 * Math.PI * f * i) / RATE) * Math.min(1, (1500 - i) / 300);
  }
  return x;
}

async function encode(x: Float32Array, extra: string[]): Promise<Uint8Array> {
  const ffmpeg = await findFfmpeg();
  const pcm = new Uint8Array(x.buffer.slice(0));
  // A file, not a pipe: ffmpeg fills the Info tag in only on output it can seek back into.
  const dir = mkdtempSync(join(tmpdir(), 'omni-mp3-'));
  const file = join(dir, 'out.mp3');
  try {
    const r = await runProcess(
      ffmpeg.path,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'f32le',
        '-ar',
        String(RATE),
        '-ac',
        '1',
        '-i',
        'pipe:0',
        '-b:a',
        '64k',
        ...extra,
        '-f',
        'mp3',
        file,
      ],
      pcm,
    );
    if (r.code !== 0) throw new Error(r.stderr);
    return new Uint8Array(readFileSync(file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The headerless stream with an all-zero frame in front: an encoder reserved a tag frame and never filled it. */
function withEmptyFrame(mp3: Uint8Array): Uint8Array {
  const pad = ((mp3[2] as number) >> 1) & 1;
  const length = Math.floor((144 * 64_000) / RATE) + pad;
  const out = new Uint8Array(length + mp3.length);
  out.set(mp3.subarray(0, 4), 0);
  out.set(mp3, length);
  return out;
}

/** Lag of `y` against `x` with the highest correlation, within ±range samples. */
function lag(x: Float32Array, y: Float32Array, range = 3000): number {
  let best = Number.NEGATIVE_INFINITY;
  let at = 0;
  for (let d = -range; d <= range; d++) {
    let s = 0;
    for (let i = Math.max(0, -d); i < x.length && i + d < y.length; i++) s += (x[i] as number) * (y[i + d] as number);
    if (s > best) {
      best = s;
      at = d;
    }
  }
  return at;
}

describe('MP3 priming', () => {
  it('trims the encoder and decoder delay so decoded audio starts where the source did', async () => {
    const x = signal();
    const headerless = await encode(x, ['-write_xing', '0', '-id3v2_version', '0']);
    const tagged = await encode(x, []);
    const reserved = withEmptyFrame(headerless);
    expect(mp3Priming(tagged)).toMatchObject({ kind: 'tag', samples: 0 });
    expect(mp3Priming(headerless)).toMatchObject({ kind: 'headerless', samples: 1105, sampleRate: RATE });
    expect(mp3Priming(reserved)).toMatchObject({ kind: 'empty-frame', samples: 2257, sampleRate: RATE });
    for (const bytes of [headerless, tagged, reserved]) {
      const decoded = (await ffmpegDecoder(bytes, meta)).channels[0] as Float32Array;
      expect(Math.abs(lag(x, decoded))).toBeLessThanOrEqual(1);
      // What is left at the end is the encoder's padding, under two frames.
      expect(decoded.length).toBeGreaterThanOrEqual(x.length);
      expect(decoded.length - x.length).toBeLessThan(2 * 1152);
    }
  });

  it('reads the priming at another output rate and through an ID3 tag, and leaves other bytes alone', async () => {
    const x = signal();
    const reserved = withEmptyFrame(await encode(x, ['-write_xing', '0', '-id3v2_version', '0']));
    const at24k = (await ffmpegDecoder(reserved, { ...meta, sampleRate: 24_000 })).channels[0] as Float32Array;
    // The first burst starts at 0.2 s.
    let first = 0;
    while (first < at24k.length && Math.abs(at24k[first] as number) < 0.05) first++;
    expect(Math.abs(first / 24_000 - 0.2)).toBeLessThan(0.002);
    const id3 = new Uint8Array(20 + reserved.length);
    id3.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 10], 0);
    id3.set(reserved, 20);
    expect(mp3Priming(id3)).toMatchObject({ kind: 'empty-frame', samples: 2257 });
    expect(mp3Priming(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
  });

  it('finds the reserved empty frame in recorded Neurawaves speech', () => {
    const bytes = new Uint8Array(
      readFileSync(new URL('../test/fixtures/recorded/narration-en-0.mp3', import.meta.url)),
    );
    expect(mp3Priming(bytes)).toEqual({ kind: 'empty-frame', samples: 2257, sampleRate: RATE });
  });
});
