import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../core/test/property.ts';
import {
  canvasKitInfo,
  checkOutput,
  checkRange,
  codecForOutput,
  codecSpec,
  concatList,
  fitsPreset,
  frameHash,
  getPreset,
  listPresets,
  loadCanvasKit,
  parseEncoders,
  parseFrameRange,
  parseMaxRss,
  pngPattern,
  RENDER_ERRORS,
  splitRange,
  unpremultiply,
} from './index.ts';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

describe('CanvasKit', () => {
  it('loads the full build once per thread, with Paragraph, Skottie and runtime effects', async () => {
    const first = await loadCanvasKit();
    const second = await loadCanvasKit();
    expect(second).toBe(first);
    const info = canvasKitInfo();
    expect(info).toMatchObject({
      version: '0.42.0',
      build: 'full',
      features: { paragraph: true, skottie: true, runtimeEffect: true },
    });
    expect(info?.wasmPath).toMatch(/bin\/full\/canvaskit\.wasm$/);
    expect(info?.wasmBytes).toBeGreaterThan(8_000_000);
  });
});

describe('error catalog', () => {
  it('documents every render code in docs/agents/errors.md', () => {
    for (const code of Object.keys(RENDER_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
    }
  });

  it('lists every code the source raises', () => {
    const used = new Set<string>();
    for (const file of sourceFiles(SRC)) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'(OMNI_RENDER_[A-Z_]+)'/g)) used.add(match[1] as string);
    }
    expect(used.size).toBeGreaterThan(10);
    for (const code of used) expect(Object.keys(RENDER_ERRORS), `${code} is not in RENDER_ERRORS`).toContain(code);
  });
});

describe('frame hashes and pixels', () => {
  it('hashes RGBA bytes with SHA-256', () => {
    expect(frameHash(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(frameHash(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('unpremultiplies, keeping opaque and clearing transparent pixels', () => {
    const px = Uint8Array.of(10, 20, 30, 255, 64, 32, 0, 128, 5, 5, 5, 0, 200, 0, 0, 200);
    const out = new Uint8Array(px.length);
    expect(unpremultiply(px, out)).toBe(false);
    expect([...out]).toEqual([10, 20, 30, 255, 128, 64, 0, 128, 0, 0, 0, 0, 255, 0, 0, 200]);
    const opaque = Uint8Array.of(1, 2, 3, 255);
    expect(unpremultiply(opaque, opaque)).toBe(true);
  });

  it('inverts premultiplication of exact multiples (property)', () => {
    checkProperty(
      fc.property(fc.integer({ min: 1, max: 255 }), fc.integer({ min: 0, max: 255 }), (a, c) => {
        const premul = Math.round((c * a) / 255);
        const px = Uint8Array.of(premul, premul, premul, a);
        unpremultiply(px, px);
        // Unpremultiplying loses at most the precision premultiplying threw away.
        expect(Math.abs((px[0] as number) - c)).toBeLessThanOrEqual(Math.ceil(255 / a / 2) + 1);
        expect(px[3]).toBe(a);
      }),
    );
  });
});

describe('frame ranges', () => {
  it('splits a range into contiguous chunks that cover it exactly (property)', () => {
    checkProperty(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 1, max: 600 }),
        fc.integer({ min: 1, max: 40 }),
        (start, length, parts) => {
          const range = { start, end: start + length };
          const chunks = splitRange(range, parts);
          expect(chunks.length).toBe(Math.min(parts, length));
          expect(chunks[0]?.start).toBe(start);
          expect(chunks[chunks.length - 1]?.end).toBe(range.end);
          for (let i = 1; i < chunks.length; i++) expect(chunks[i]?.start).toBe(chunks[i - 1]?.end);
          const sizes = chunks.map((c) => c.end - c.start);
          expect(Math.min(...sizes)).toBeGreaterThan(0);
          expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
        },
      ),
    );
  });

  it('parses inclusive a-b ranges and rejects ranges outside the composition', () => {
    expect(parseFrameRange('0-89', 300)).toEqual({ start: 0, end: 90 });
    expect(parseFrameRange('299', 300)).toEqual({ start: 299, end: 300 });
    expect(() => parseFrameRange('10-300', 300)).toThrowError(
      expect.objectContaining({ code: 'OMNI_RENDER_BAD_RANGE' }),
    );
    expect(() => parseFrameRange('20-10', 300)).toThrowError(
      expect.objectContaining({ code: 'OMNI_RENDER_BAD_RANGE' }),
    );
    expect(() => parseFrameRange('a-b', 300)).toThrowError(expect.objectContaining({ code: 'OMNI_RENDER_BAD_RANGE' }));
    expect(() => checkRange({ start: 0, end: 0 }, 10)).toThrow();
  });
});

describe('presets', () => {
  it('covers 16:9, 9:16, 1:1 and 4:5 at common sizes and frame rates', () => {
    const presets = listPresets();
    for (const aspect of ['16:9', '9:16', '1:1', '4:5']) expect(presets.some((p) => p.aspect === aspect)).toBe(true);
    for (const p of presets) {
      const [w, h] = p.aspect.split(':').map(Number) as [number, number];
      expect(Math.abs(p.width / p.height - w / h)).toBeLessThan(0.01);
      expect([24, 25, 30, 60]).toContain(p.fps);
      expect(p.id).toBe(`${p.aspect}-${Math.min(p.width, p.height)}p${p.fps}`);
    }
    expect(getPreset('9:16-1080p30')).toMatchObject({ width: 1080, height: 1920, fps: 30 });
    expect(fitsPreset(1920, 1080, getPreset('16:9-720p30'))).toBe(true);
    expect(fitsPreset(1920, 1080, getPreset('1:1-1080p30'))).toBe(false);
  });

  it('suggests the closest preset for a typo', () => {
    expect(() => getPreset('16:9-1080p3')).toThrowError(expect.objectContaining({ code: 'OMNI_RENDER_BAD_PRESET' }));
    try {
      getPreset('9:16-1080p3');
    } catch (error) {
      expect((error as Error).message).toContain('Did you mean');
    }
  });
});

describe('ffmpeg plumbing', () => {
  it('parses the encoder list', () => {
    const text = [
      'Encoders:',
      ' V..... = Video',
      ' ------',
      ' V....D libx264              libx264 H.264 / AVC',
      ' V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)',
      ' A....D aac                  AAC (Advanced Audio Coding)',
    ].join('\n');
    expect([...parseEncoders(text)]).toEqual(['libx264', 'h264_nvenc', 'aac']);
  });

  it('reads the peak memory from -benchmark output', () => {
    expect(parseMaxRss('[info] bench: maxrss=42176KiB\n')).toBe(42176 * 1024);
    expect(parseMaxRss('nothing')).toBeNull();
  });

  it('infers codecs from output names and builds PNG patterns', () => {
    expect(codecForOutput('out/a.mp4')).toBe('h264');
    expect(codecForOutput('out/a.webm')).toBe('vp9');
    expect(codecForOutput('out/a.mov')).toBe('prores');
    expect(codecForOutput('out/a.gif')).toBe('gif');
    expect(codecForOutput('out/frames/')).toBe('png');
    expect(() => codecForOutput('out/a.avi')).toThrowError(expect.objectContaining({ code: 'OMNI_RENDER_BAD_CODEC' }));
    expect(pngPattern('out/frames/')).toBe('out/frames/frame-%05d.png');
    expect(pngPattern('out/shot.png')).toBe('out/shot-%05d.png');
    expect(pngPattern('out/f-%04d.png')).toBe('out/f-%04d.png');
    expect(() => checkOutput(codecSpec('png'), 'out/a.mp4')).toThrowError(
      expect.objectContaining({ code: 'OMNI_RENDER_BAD_CODEC' }),
    );
    expect(() => checkOutput(codecSpec('vp9'), 'out/a.mp4')).toThrowError(
      expect.objectContaining({ code: 'OMNI_RENDER_BAD_CODEC' }),
    );
    expect(() => checkOutput(codecSpec('h264'), 'out/a.mov')).not.toThrow();
  });

  it('quotes concat list entries', () => {
    expect(concatList(["/tmp/it's/a.mp4"])).toBe("ffconcat version 1.0\nfile '/tmp/it'\\''s/a.mp4'\n");
  });
});
