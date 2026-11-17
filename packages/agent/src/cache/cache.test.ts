import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composition, rect } from '@omni/core';
import { fakeProvider, type SpeechProvider, type SpeechRequest } from '@omni/speech';
import { afterAll, describe, expect, it } from 'vitest';
import { json, memoryIo, tempDir, text } from '../../test/helpers.ts';
import { compositionKey, compositionKeyParts, referencedFiles, sourceClosure } from './composition-key.ts';
import { engineFingerprint, fingerprintPackage, omniPackages } from './fingerprint.ts';
import { gridChunks, planCachedRender, unsupportedReason } from './render.ts';
import { cachedProvider, speechKey } from './speech.ts';
import { CacheStore, cacheRoot } from './store.ts';

const FIXTURES = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
const dir = tempDir('cache');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);

describe('the cache store', () => {
  it('writes an entry atomically, reads its files, and lists and clears by kind', async () => {
    const store = new CacheStore(join(dir, 'store'));
    expect(store.info()).toMatchObject({ exists: false, bytes: 0 });
    await store.write('speech', KEY_A, { 'a.bin': new Uint8Array([1, 2, 3]), 'b.json': '{}' });
    await store.write('chunks', KEY_B, { 'chunk.mp4': new Uint8Array(1000) });
    expect(store.has('speech', KEY_A)).toBe(true);
    expect((await store.read('speech', KEY_A, 'a.bin'))?.length).toBe(3);
    expect(await store.read('speech', KEY_A, 'missing')).toBeUndefined();
    expect(await store.read('speech', KEY_B, 'a.bin')).toBeUndefined();
    const info = store.info();
    expect(info.kinds).toEqual([
      { kind: 'speech', entries: 1, bytes: 5 },
      { kind: 'chunks', entries: 1, bytes: 1000 },
    ]);
    expect(info.bytes).toBe(1005);
    const removed = await store.clear('speech');
    expect(removed.bytes).toBe(5);
    expect(store.has('speech', KEY_A)).toBe(false);
    expect(store.has('chunks', KEY_B)).toBe(true);
    await store.clear();
    expect(store.info().bytes).toBe(0);
  });

  it('keeps the first entry when two writers store the same key, and rejects a key that is not a hash', async () => {
    const store = new CacheStore(join(dir, 'race'));
    await Promise.all([store.write('speech', KEY_A, { f: 'one' }), store.write('speech', KEY_A, { f: 'two' })]);
    expect(['one', 'two']).toContain((await store.read('speech', KEY_A, 'f'))?.toString());
    expect(() => store.entryDir('speech', '../escape')).toThrow(/64 hex/);
  });

  it('is under .omni/cache of the working folder, or OMNI_CACHE_DIR', () => {
    expect(cacheRoot('/work', {})).toBe('/work/.omni/cache');
    expect(cacheRoot('/work', { OMNI_CACHE_DIR: 'elsewhere' })).toBe('/work/elsewhere');
    expect(cacheRoot('/work', { OMNI_CACHE_DIR: '/abs/cache' })).toBe('/abs/cache');
  });
});

describe('the engine fingerprint', () => {
  it('covers every Omni package next to the agent and is stable', () => {
    const names = omniPackages().map((p) => p.name);
    for (const name of ['@omni/core', '@omni/render', '@omni/speech', '@omni/text', '@omni/themes', '@omni/agent']) {
      expect(names).toContain(name);
    }
    expect(engineFingerprint().hash).toBe(engineFingerprint().hash);
    expect(engineFingerprint().hash).toMatch(/^[0-9a-f]{64}$/);
    expect(omniPackages().every((p) => p.files > 0)).toBe(true);
  });

  it('changes with a source file or the version, not with a test, a README or a font binary', () => {
    const pkg = join(dir, 'pkg');
    mkdirSync(join(pkg, 'src'), { recursive: true });
    mkdirSync(join(pkg, 'fonts', 'f'), { recursive: true });
    writeFileSync(join(pkg, 'package.json'), '{"name":"@omni/x","version":"0.0.0"}');
    writeFileSync(join(pkg, 'src', 'a.ts'), 'export const a = 1;');
    writeFileSync(join(pkg, 'fonts', 'manifest.json'), '{"f":"sha"}');
    const base = fingerprintPackage(pkg).hash;
    writeFileSync(join(pkg, 'src', 'a.test.ts'), 'test');
    writeFileSync(join(pkg, 'README.md'), 'docs');
    writeFileSync(join(pkg, 'fonts', 'f', 'font.ttf'), 'binary');
    expect(fingerprintPackage(pkg).hash).toBe(base);
    writeFileSync(join(pkg, 'src', 'a.ts'), 'export const a = 2;');
    expect(fingerprintPackage(pkg).hash).not.toBe(base);
    writeFileSync(join(pkg, 'src', 'a.ts'), 'export const a = 1;');
    expect(fingerprintPackage(pkg).hash).toBe(base);
    writeFileSync(join(pkg, 'fonts', 'manifest.json'), '{"f":"sha2"}');
    expect(fingerprintPackage(pkg).hash).not.toBe(base);
  });
});

describe('the composition key', () => {
  const scene = (fill: string, src?: string) =>
    composition({
      id: 'k',
      width: 64,
      height: 36,
      fps: 30,
      duration: 1,
      ...(src === undefined ? {} : { assets: { logo: { kind: 'image', src } } }),
      children: [rect({ x: 32, y: 18, width: 20, height: 10, fill })],
    });
  const ctx = { baseDir: dir, canvaskit: '0.42.0' };

  it('is the same for the same composition and differs when anything the frames depend on does', () => {
    const base = compositionKey(scene('#ff0000'), ctx);
    expect(compositionKey(scene('#ff0000'), ctx)).toBe(base);
    expect(compositionKey(scene('#00ff00'), ctx)).not.toBe(base);
    expect(compositionKey(scene('#ff0000'), { ...ctx, canvaskit: '0.43.0' })).not.toBe(base);
  });

  it('includes the content of every file the composition names', () => {
    writeFileSync(join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const ir = scene('#ff0000', 'logo.svg');
    expect(referencedFiles(ir, dir)).toEqual([join(dir, 'logo.svg')]);
    const before = compositionKey(ir, ctx);
    writeFileSync(join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="2"/>');
    expect(compositionKey(ir, ctx)).not.toBe(before);
    expect(referencedFiles(scene('#ff0000', 'not a file'), dir)).toEqual([]);
  });

  it('hashes the scene file and its relative imports when expressions can capture values, and not otherwise', () => {
    mkdirSync(join(dir, 'closure', 'lib'), { recursive: true });
    writeFileSync(join(dir, 'closure', 'scene.ts'), "import { N } from './lib/n.ts';\nexport default N;");
    writeFileSync(join(dir, 'closure', 'lib', 'n.ts'), 'export const N = 1;');
    writeFileSync(join(dir, 'closure', 'other.ts'), 'export const X = 1;');
    const before = sourceClosure(join(dir, 'closure', 'scene.ts'));
    expect(before.files).toBe(2);
    writeFileSync(join(dir, 'closure', 'other.ts'), 'export const X = 2;');
    expect(sourceClosure(join(dir, 'closure', 'scene.ts')).hash).toBe(before.hash);
    writeFileSync(join(dir, 'closure', 'lib', 'n.ts'), 'export const N = 2;');
    expect(sourceClosure(join(dir, 'closure', 'scene.ts')).hash).not.toBe(before.hash);
    // No expressions: the IR text is the whole story, so the scene file is not part of the key.
    expect(
      compositionKeyParts(scene('#fff'), { ...ctx, sceneFile: join(dir, 'closure', 'scene.ts') }).source,
    ).toBeNull();
  });
});

describe('the speech cache', () => {
  function counting(): { provider: SpeechProvider; calls: SpeechRequest[] } {
    const inner = fakeProvider();
    const calls: SpeechRequest[] = [];
    return {
      calls,
      provider: {
        id: inner.id,
        capabilities: inner.capabilities,
        stream: (r) => inner.stream(r),
        synthesize: (r) => {
          calls.push(r);
          return inner.synthesize(r);
        },
      },
    };
  }
  const request = (over: Partial<SpeechRequest> = {}): SpeechRequest => ({ text: 'Hello there, world.', ...over });

  it('asks the provider once per request and returns the same synthesis from disk', async () => {
    const store = new CacheStore(join(dir, 'speech-a'));
    const { provider, calls } = counting();
    const cached = cachedProvider(provider, store);
    const miss = await cached.synthesize(request());
    const hit = await cached.synthesize(request());
    expect(calls).toHaveLength(1);
    expect(cached.stats).toEqual({ hits: 1, misses: 1, savedCharacters: 19 });
    expect(Buffer.from(hit.bytes).equals(Buffer.from(miss.bytes))).toBe(true);
    expect(hit.meta).toEqual(miss.meta);
    expect(hit.words).toEqual(miss.words);
    expect(hit.durationMs).toBe(miss.durationMs);
    expect(store.info().kinds[0]?.entries).toBe(1);
  });

  it('keys on provider, voice, model, text, speed, language and word timing', () => {
    const { provider } = counting();
    const base = speechKey(provider, request());
    expect(speechKey(provider, request())).toBe(base);
    for (const over of [
      { text: 'Hello there, world!' },
      { voice: 'v2' },
      { model: 'expressive' },
      { speed: 1.25 },
      { lang: 'fr' },
      { wordTiming: false },
      { format: 'wav' as const },
    ]) {
      expect(speechKey(provider, request(over)), JSON.stringify(over)).not.toBe(base);
    }
    expect(speechKey({ ...provider, id: 'neurawaves' }, request())).not.toBe(base);
    // The abort signal is not an input.
    expect(speechKey(provider, request({ signal: new AbortController().signal }))).toBe(base);
  });

  it('treats a damaged entry as a miss and replaces it', async () => {
    const store = new CacheStore(join(dir, 'speech-b'));
    const { provider, calls } = counting();
    const cached = cachedProvider(provider, store);
    await cached.synthesize(request());
    const key = speechKey(provider, request());
    writeFileSync(join(store.entryDir('speech', key), 'synthesis.json'), '{ broken');
    const again = await cached.synthesize(request());
    expect(calls).toHaveLength(2);
    expect(again.bytes.length).toBeGreaterThan(100);
    const third = await cached.synthesize(request());
    expect(calls).toHaveLength(2);
    expect(third.bytes.length).toBe(again.bytes.length);
  });
});

describe('omni voice with the speech cache', () => {
  const cwd = join(dir, 'voice');
  mkdirSync(cwd, { recursive: true });
  writeFileSync(
    join(cwd, 'script.txt'),
    'Every shape starts from a {show dot}point. {pause 0.3}Two dots draw a {show line}line.\n',
  );

  it('serves the second narration from disk, with identical WAV and timings, and says so', async () => {
    const first = await json<{ cache: { enabled: boolean; hits: number; misses: number } }>(
      ['voice', 'script.txt', '-o', 'a.wav', '--provider', 'fake'],
      cwd,
    );
    expect(first.cache).toMatchObject({ enabled: true, hits: 0 });
    expect(first.cache.misses).toBeGreaterThan(0);
    const second = await json<{ cache: { hits: number; misses: number; savedCharacters: number } }>(
      ['voice', 'script.txt', '-o', 'b.wav', '--provider', 'fake'],
      cwd,
    );
    expect(second.cache).toMatchObject({ misses: 0, hits: first.cache.misses });
    expect(second.cache.savedCharacters).toBeGreaterThan(40);
    expect(readFileSync(join(cwd, 'a.wav')).equals(readFileSync(join(cwd, 'b.wav')))).toBe(true);
    const a = JSON.parse(readFileSync(join(cwd, 'a.json'), 'utf8')) as Record<string, unknown>;
    const b = JSON.parse(readFileSync(join(cwd, 'b.json'), 'utf8')) as Record<string, unknown>;
    expect(b).toEqual(a);
    const plain = await text(['voice', 'script.txt', '-o', 'c.wav', '--provider', 'fake'], cwd);
    expect(plain.err).toContain('speech cache: ');
    expect(plain.err).toContain('served from .omni/cache');
    expect(readFileSync(join(cwd, 'c.wav')).equals(readFileSync(join(cwd, 'a.wav')))).toBe(true);
  });

  it('shows the cached requests in the estimate, and --no-disk-cache skips the cache', async () => {
    const run = await json<{
      estimate: { speech: { requests: number; fromCache: number } };
      cache: { enabled: boolean };
    }>(['voice', 'script.txt', '-o', 'd.wav', '--provider', 'fake'], cwd);
    expect(run.estimate.speech).toMatchObject({ requests: 0 });
    expect(run.estimate.speech.fromCache).toBeGreaterThan(0);
    const off = await json<{ estimate: { speech: { requests: number } }; cache: { enabled: boolean } }>(
      ['voice', 'script.txt', '-o', 'e.wav', '--provider', 'fake', '--no-disk-cache'],
      cwd,
    );
    expect(off.cache.enabled).toBe(false);
    expect(off.estimate.speech.requests).toBeGreaterThan(0);
    expect(readFileSync(join(cwd, 'e.wav')).equals(readFileSync(join(cwd, 'a.wav')))).toBe(true);
  });

  it('a different voice setting is a miss', async () => {
    const other = await json<{ cache: { hits: number; misses: number } }>(
      ['voice', 'script.txt', '-o', 'f.wav', '--provider', 'fake', '--speed', '1.5'],
      cwd,
    );
    expect(other.cache.hits).toBe(0);
    expect(other.cache.misses).toBeGreaterThan(0);
  });

  it('omni cache info and clear list and remove the entries', async () => {
    const info = await json<{
      kinds: { kind: string; entries: number; bytes: number }[];
      bytes: number;
      exists: boolean;
    }>(['cache', 'info'], cwd);
    expect(info.exists).toBe(true);
    const speech = info.kinds.find((k) => k.kind === 'speech');
    expect(speech?.entries).toBeGreaterThanOrEqual(2);
    expect(speech?.bytes).toBeGreaterThan(1000);
    const plain = await text(['cache', 'info'], cwd);
    expect(plain.out).toContain('cache: .omni/cache');
    expect(plain.out).toMatch(/speech\s+\d+ entries/);
    const cleared = await json<{ entries: number; bytes: number }>(['cache', 'clear', 'speech'], cwd);
    expect(cleared.entries).toBe(speech?.entries);
    expect(cleared.bytes).toBe(speech?.bytes);
    const empty = await text(['cache', 'info'], cwd);
    expect(empty.out).toBe('cache: .omni/cache is empty\n');
    const bad = await text(['cache', 'clear', 'everything'], cwd);
    expect(bad.code).toBe(2);
  });
});

describe('the chunk cache', () => {
  const card = join(FIXTURES, 'card.ts');
  const ir = composition({
    id: 'chunks',
    width: 128,
    height: 72,
    fps: 30,
    duration: 1,
    children: [rect({ x: 64, y: 36, width: 100, height: 50, fill: '#336699' })],
  });
  const ffprobeFrames = async (file: string): Promise<number> => {
    const { findFfmpeg, runProcess } = await import('@omni/render');
    const ffmpeg = await findFfmpeg();
    const out = await runProcess(ffmpeg.ffprobe, [
      '-v',
      'error',
      '-count_frames',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=nb_read_frames',
      '-of',
      'csv=p=0',
      file,
    ]);
    return Number(out.stdout.toString().trim());
  };

  it('cuts a range on a fixed grid, so a shorter render shares chunks with a longer one', () => {
    expect(gridChunks({ start: 0, end: 30 }, 10)).toEqual([
      { start: 0, end: 10 },
      { start: 10, end: 20 },
      { start: 20, end: 30 },
    ]);
    expect(gridChunks({ start: 5, end: 25 }, 10)).toEqual([
      { start: 5, end: 10 },
      { start: 10, end: 20 },
      { start: 20, end: 25 },
    ]);
    expect(gridChunks({ start: 0, end: 5 }, 120)).toEqual([{ start: 0, end: 5 }]);
  });

  it('does not chunk gif or png output, or a render that wants frame hashes', () => {
    expect(unsupportedReason({ output: 'a.gif' })).toContain('gif');
    expect(unsupportedReason({ output: 'a-%05d.png' })).toContain('png');
    expect(unsupportedReason({ output: 'a.mp4', hashes: true })).toContain('hashes');
    expect(unsupportedReason({ output: 'a.mp4' })).toBeUndefined();
    expect(unsupportedReason({ output: 'a.webm' })).toBeUndefined();
  });

  it('renders a miss, then a hit, and the two files are byte-identical (a second apart)', async () => {
    const store = new CacheStore(join(dir, 'chunks-a'));
    const ctx = { store, baseDir: dir, chunkFrames: 10 };
    const options = { output: join(dir, 'miss.mp4'), assets: { baseDir: dir } };
    const planA = await planCachedRender(ir, options, ctx);
    expect(planA.chunks).toHaveLength(3);
    expect([planA.frames, planA.cachedFrames, planA.missingFrames]).toEqual([30, 0, 30]);
    const miss = await planA.run();
    expect(miss.chunkCache).toEqual({ chunks: 3, hits: 0, misses: 3, framesFromCache: 0, framesDrawn: 30 });
    expect(await ffprobeFrames(options.output)).toBe(30);
    expect(store.info().kinds[1]?.entries).toBe(3);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    const planB = await planCachedRender(ir, { ...options, output: join(dir, 'hit.mp4') }, ctx);
    expect([planB.cachedFrames, planB.missingFrames]).toEqual([30, 0]);
    const hit = await planB.run();
    expect(hit.chunkCache).toEqual({ chunks: 3, hits: 3, misses: 0, framesFromCache: 30, framesDrawn: 0 });
    expect(hit.width).toBe(128);
    expect(hit.frames).toBe(30);
    const a = readFileSync(join(dir, 'miss.mp4'));
    const b = readFileSync(join(dir, 'hit.mp4'));
    expect(a.length).toBeGreaterThan(1000);
    expect(b.equals(a)).toBe(true);
  });

  it('reuses chunks across ranges, and a changed composition, quality, worker count or size is a new key', async () => {
    const store = new CacheStore(join(dir, 'chunks-a'));
    const ctx = { store, baseDir: dir, chunkFrames: 10 };
    const options = { output: join(dir, 'part.mp4'), assets: { baseDir: dir } };
    const part = await planCachedRender(ir, { ...options, frames: [10, 19] as const }, ctx);
    expect([part.chunks.length, part.missingFrames]).toEqual([1, 0]);
    const keys = (await planCachedRender(ir, options, ctx)).chunks.map((c) => c.key);
    const changed = composition({
      id: 'chunks',
      width: 128,
      height: 72,
      fps: 30,
      duration: 1,
      children: [rect({ x: 64, y: 36, width: 100, height: 50, fill: '#336698' })],
    });
    const variants = [
      await planCachedRender(changed, options, ctx),
      await planCachedRender(ir, { ...options, quality: { crf: 30 } }, ctx),
      await planCachedRender(ir, { ...options, workers: 2 }, ctx),
      await planCachedRender(ir, { ...options, width: 64, height: 36 }, ctx),
      await planCachedRender(ir, { ...options, background: '#ffffff' }, ctx),
    ];
    for (const [i, variant] of variants.entries()) {
      expect(
        variant.chunks.map((c) => c.cached),
        `variant ${i}`,
      ).toEqual([false, false, false]);
      expect(
        variant.chunks.some((c) => keys.includes(c.key)),
        `variant ${i}`,
      ).toBe(false);
    }
  });

  it('draws only the missing chunks of a partly cached render and joins them with the cached ones', async () => {
    const store = new CacheStore(join(dir, 'chunks-b'));
    const ctx = { store, baseDir: dir, chunkFrames: 10 };
    const first = await planCachedRender(ir, { output: join(dir, 'p1.mp4'), frames: [0, 9] as const }, ctx);
    await first.run();
    const whole = await planCachedRender(ir, { output: join(dir, 'p2.mp4') }, ctx);
    expect([whole.cachedFrames, whole.missingFrames]).toEqual([10, 20]);
    const done = await whole.run();
    expect(done.chunkCache).toMatchObject({ hits: 1, misses: 2, framesFromCache: 10, framesDrawn: 20 });
    expect(await ffprobeFrames(join(dir, 'p2.mp4'))).toBe(30);
  });

  it('muxes new audio into cached chunks without drawing a frame', async () => {
    const cwd = join(dir, 'cli-audio');
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, 'one.txt'), 'One short line.\n');
    writeFileSync(join(cwd, 'two.txt'), 'A different and longer second line.\n');
    await json(['voice', 'one.txt', '-o', 'one.wav', '--provider', 'fake'], cwd);
    await json(['voice', 'two.txt', '-o', 'two.wav', '--provider', 'fake'], cwd);
    const run = (audio: string, out: string) =>
      json<{ chunkCache: { hits: number; misses: number; framesDrawn: number }; audio: { source: string } }>(
        ['render', card, '-o', out, '--audio', audio, '--disk-cache'],
        cwd,
      );
    const first = await run('one.wav', 'a.mp4');
    expect(first.chunkCache).toMatchObject({ hits: 0, misses: 1, framesDrawn: 30 });
    expect(first.audio.source).toBe('file');
    const second = await run('two.wav', 'b.mp4');
    expect(second.chunkCache).toMatchObject({ hits: 1, misses: 0, framesDrawn: 0 });
    expect(readFileSync(join(cwd, 'a.mp4')).equals(readFileSync(join(cwd, 'b.mp4')))).toBe(false);
  });
});

describe('omni render --disk-cache', () => {
  const card = join(FIXTURES, 'card.ts');
  const cwd = join(dir, 'cli-render');
  mkdirSync(cwd, { recursive: true });

  it('draws on a miss, reuses on a hit, gives identical bytes, and the estimate counts only what is left to draw', async () => {
    const first = await json<{
      chunkCache: { chunks: number; hits: number; misses: number };
      estimate: { render: { frames: number } };
    }>(['render', card, '-o', 'first.mp4', '--disk-cache'], cwd);
    expect(first.chunkCache).toMatchObject({ chunks: 1, hits: 0, misses: 1 });
    expect(first.estimate.render.frames).toBe(30);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const second = await json<{
      chunkCache: { hits: number; misses: number };
      estimate: { renderSeconds: number; render: { frames: number } };
    }>(['render', card, '-o', 'second.mp4', '--disk-cache'], cwd);
    expect(second.chunkCache).toMatchObject({ hits: 1, misses: 0 });
    expect(second.estimate).toMatchObject({ renderSeconds: 0, render: { frames: 0 } });
    expect(readFileSync(join(cwd, 'first.mp4')).equals(readFileSync(join(cwd, 'second.mp4')))).toBe(true);
    const plain = await text(['render', card, '-o', 'third.mp4', '--disk-cache'], cwd);
    expect(plain.out).toContain('disk cache: 1 of 1 chunks reused (30 frames), 0 drawn (0 frames)');
    const info = await json<{ kinds: { kind: string; entries: number }[] }>(['cache', 'info'], cwd);
    expect(info.kinds.find((k) => k.kind === 'chunks')?.entries).toBe(1);
    // Drawn again from nothing, the file is the same: the cache changes how fast, not what comes out.
    await json(['cache', 'clear', 'chunks'], cwd);
    const again = await json<{ chunkCache: { hits: number; misses: number } }>(
      ['render', card, '-o', 'again.mp4', '--disk-cache'],
      cwd,
    );
    expect(again.chunkCache).toMatchObject({ hits: 0, misses: 1 });
    expect(readFileSync(join(cwd, 'first.mp4')).equals(readFileSync(join(cwd, 'again.mp4')))).toBe(true);
  });

  it('is off by default, falls back for gif and frame hashes, and does not write a cache', async () => {
    const quiet = join(dir, 'cli-render-off');
    mkdirSync(quiet, { recursive: true });
    const off = await json<{ chunkCache?: unknown }>(['render', card, '-o', 'o.mp4'], quiet);
    expect(off.chunkCache).toBeUndefined();
    expect(existsSync(join(quiet, '.omni', 'cache'))).toBe(false);
    const gif = await text(['render', card, '-o', 'o.gif', '--disk-cache'], quiet);
    expect(gif.code, gif.err).toBe(0);
    expect(gif.err).toContain('disk cache: not used (gif output is not cut into chunks)');
    const hashed = await json<{ hashes: string[]; chunkCache?: unknown }>(
      ['render', card, '-o', 'h.mp4', '--disk-cache', '--hashes'],
      quiet,
    );
    expect(hashed.hashes).toHaveLength(30);
    expect(hashed.chunkCache).toBeUndefined();
    expect(memoryIo(quiet).err).toBe('');
  });
});
