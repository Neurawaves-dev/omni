/** Package-wide rules: src never imports Node, every error code is documented, the entry points load in plain Node. */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AUDIO_ERRORS } from './index.ts';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const ERRORS_MD = readFileSync(fileURLToPath(new URL('../../../docs/agents/errors.md', import.meta.url)), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

describe('@omni/audio', () => {
  it('keeps src free of Node built-ins, the wall clock and unseeded randomness, so it runs in an AudioWorklet', () => {
    const builtins = new Set(builtinModules);
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(30);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/from '([^']+)'/g)) {
        const spec = m[1] as string;
        expect(spec.startsWith('node:') || builtins.has(spec), `${file} imports ${spec}`).toBe(false);
      }
      expect(/\b(Date\.now|performance\.now|Math\.random|setTimeout|setInterval)\b/.test(text), file).toBe(false);
    }
  });

  it('documents every audio error code in docs/agents/errors.md', () => {
    for (const code of Object.keys(AUDIO_ERRORS)) {
      expect(ERRORS_MD, `${code} is missing from errors.md`).toContain(`### ${code}\n`);
    }
  });

  it('loads its entry points in plain Node through the package exports', () => {
    const script = `
      const audio = await import('@omni/audio');
      const node = await import('@omni/audio/node');
      await import('@omni/audio/worklet');
      const g = audio.audioGraph({ nodes: [audio.synth({ id: 'p', recipe: 'pop', start: 0.1 })], output: 'p' });
      const r = audio.mix(g, { duration: 0.5 });
      console.log(JSON.stringify({ frames: r.frames, hash: audio.mixHash(r.audio).length, read: typeof node.readWav }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: PACKAGE,
      encoding: 'utf8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    expect(JSON.parse(out.trim())).toEqual({ frames: 24_000, hash: 64, read: 'function' });
  });
});
