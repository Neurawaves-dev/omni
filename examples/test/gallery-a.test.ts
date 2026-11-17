/**
 * Golden tests for the gallery examples of batch A (T34a): each scene has the
 * size and length it claims, its narration (where it has one) is what the fake
 * voice makes of its cue script, three frames hash to the committed values and
 * render the same again in reverse order, the mix lands on -14 LUFS, and a
 * committed `scene.json` compiles to the same IR as the TS scene.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mixComposition } from '@omni/audio';
import { loadAudioAssets } from '@omni/audio/node';
import { type Composition, evaluateFrame, serialize } from '@omni/core';
import { layoutReport, safeZone } from '@omni/layout';
import { compileScene } from '@omni/scene';
import { narrationData } from '@omni/speech';
import { narrationWav } from '@omni/speech/node';
import { type TextOpData, textReady } from '@omni/text';
import { getTheme } from '@omni/themes';
import { describe, expect, it } from 'vitest';
import { makeNarration, type NarratedName } from '../gallery/make-narration-a.ts';
import { GALLERY_A, galleryDir, galleryGolden } from './gallery-a-golden.ts';
import { environment, hashFrames, readGolden } from './golden.ts';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe.each(GALLERY_A)('gallery example $name', (example) => {
  const dir = galleryDir(example.name);

  it('is the size and length it claims, with a brief next to it', async () => {
    const scene = await example.load();
    expect(scene).toMatchObject({ width: example.width, height: example.height, fps: { num: 30, den: 1 } });
    expect(scene.durationFrames).toBe(example.seconds * 30);
    expect(existsSync(join(dir, 'brief.json'))).toBe(true);
    expect(existsSync(join(dir, 'README.md'))).toBe(true);
    expect(existsSync(join(dir, 'sheet.png'))).toBe(true);
  });

  it.runIf(example.narrated)('commits the narration the fake voice makes of its cue script', async () => {
    const result = await makeNarration(example.name as NarratedName);
    const bytes = narrationWav(result);
    expect(sha256(readFileSync(join(dir, 'assets/narration.wav')))).toBe(sha256(bytes));
    const json = JSON.parse(readFileSync(join(dir, 'assets/narration.json'), 'utf8'));
    expect(json).toEqual({ ...narrationData(result), sha256: sha256(bytes) });
    expect(result.timing).toBe('exact');
    const scene = await example.load();
    expect(Object.keys(scene.anchors).filter((id) => id.startsWith('cue-'))).toHaveLength(result.cues.length);
    expect(scene.assets.voice?.sha256).toBe(sha256(bytes));
  });

  it('matches the golden frame hashes, and a second render in reverse order gives the same bytes', async () => {
    const golden = readGolden(galleryGolden(example.name));
    const scene = await example.load();
    const first = await hashFrames(scene, example.frames, dir);
    const second = await hashFrames(scene, [...example.frames].reverse(), dir);
    expect(second).toEqual(first);
    const recorded = JSON.stringify(golden.recordedWith);
    const now = JSON.stringify(environment());
    for (const frame of example.frames) {
      expect(first[String(frame)], `frame ${frame} (recorded with ${recorded}, now ${now})`).toBe(
        golden.frames[String(frame)],
      );
    }
    expect(new Set(Object.values(first)).size).toBe(example.frames.length);
  });

  it('mixes to -14 LUFS within 0.5 LU, with no true peak above -1 dBTP', async () => {
    const scene = await example.load();
    const assets = await loadAudioAssets(scene, { baseDir: dir });
    const report = await mixComposition(scene, { assets });
    expect(Math.abs((report.loudness?.integrated ?? 0) + 14)).toBeLessThanOrEqual(0.5);
    expect(report.loudness?.truePeak ?? 0).toBeLessThanOrEqual(-0.9);
  });

  it.runIf(example.json)('has a scene.json that compiles to the same IR', async () => {
    const compiled = compileScene(JSON.parse(readFileSync(join(dir, 'scene.json'), 'utf8')));
    if (!compiled.ok) throw new Error(compiled.errors.map((e) => `${e.code} at ${e.path}: ${e.message}`).join('\n'));
    expect(serialize(compiled.ir)).toBe(serialize(await example.load()));
  });
});

describe('gallery example vertical-short: the safe zone', () => {
  it('keeps every flagged node and every caption box inside the vertical safe zone', async () => {
    await textReady();
    const scene = (await GALLERY_A.find((e) => e.name === 'vertical-short')?.load()) as Composition;
    const zone = safeZone(scene.width, scene.height);
    expect(zone).toEqual({ x: 120, y: 288, width: 660, height: 960 });
    const [padX, padY] = getTheme('playful').caption.padding;
    let captionFrames = 0;
    for (let frame = 0; frame < scene.durationFrames; frame += 6) {
      const report = layoutReport(scene, frame);
      expect(
        (report?.issues ?? []).filter((i) => i.code === 'OMNI_LAYOUT_UNSAFE'),
        `frame ${frame}`,
      ).toEqual([]);
      const op = evaluateFrame(scene, frame).ops.find((o) => o.id === 'captions' && o.op === 'custom');
      if (op?.op !== 'custom') continue;
      captionFrames++;
      const { box } = op.data as unknown as TextOpData;
      const left = (op.matrix[4] as number) + box.x - (padX as number);
      const right = left + box.width + 2 * (padX as number);
      const top = (op.matrix[5] as number) + box.y - (padY as number);
      const bottom = top + box.height + 2 * (padY as number);
      expect(left, `frame ${frame} left`).toBeGreaterThanOrEqual(zone.x);
      expect(right, `frame ${frame} right`).toBeLessThanOrEqual(zone.x + zone.width);
      expect(top, `frame ${frame} top`).toBeGreaterThanOrEqual(zone.y);
      expect(bottom, `frame ${frame} bottom`).toBeLessThanOrEqual(zone.y + zone.height);
    }
    expect(captionFrames).toBeGreaterThan(60);
  });
});
