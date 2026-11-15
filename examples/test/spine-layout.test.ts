/**
 * Golden test for the layout reference scene examples/spine/layout.ts in
 * both formats: the foreground is placed only by relations and containers,
 * the layout report shows no overlap (and no other issue) at any frame, the
 * peak label follows its growing bar, the text re-wraps to the width its
 * relations give it, and sampled frames hash to the committed values twice.
 */
import type { Composition } from '@omni/core';
import { layoutIssues, layoutReport } from '@omni/layout';
import { textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import landscape, { vertical } from '../spine/layout.ts';
import { environment, hashFrames, LAYOUT_FRAMES, readGolden } from './golden.ts';

beforeAll(async () => {
  await textReady();
});

const FOREGROUND = ['title', 'body', 'chart', 'peak', 'caption'];

const formats: [string, Composition, string, [number, number]][] = [
  ['16:9', landscape, 'spine-layout', [1920, 1080]],
  ['9:16', vertical, 'spine-layout-vertical', [1080, 1920]],
];

describe.each(formats)('reference scene spine/layout at %s', (_name, scene, golden, [width, height]) => {
  it('is 6 s at 30 fps, with the foreground placed only by relations and containers', () => {
    expect(scene).toMatchObject({ width, height, fps: { num: 30, den: 1 }, durationFrames: 180 });
    for (const id of FOREGROUND) {
      const node = scene.nodes[id];
      expect(node?.props.x, id).toBeUndefined();
      expect(node?.props.y, id).toBeUndefined();
      expect(node?.layout, id).toBeDefined();
    }
  });

  it('has no overlap, no unsafe node and no unsatisfiable relation at any frame', () => {
    expect(layoutIssues(scene)).toEqual([]);
  });

  it('keeps the peak label on its growing bar, and wraps the body to its relations', () => {
    for (const frame of [50, 60, 70, 90]) {
      const r = layoutReport(scene, frame);
      const bar = r?.boxes['bar-4'] as { y: number; height: number; x: number; width: number };
      const peak = r?.boxes.peak as { y: number; height: number; x: number; width: number };
      expect(peak.y + peak.height).toBeCloseTo(bar.y - 12, 6);
      expect(peak.x + peak.width / 2).toBeCloseTo(bar.x + bar.width / 2, 6);
    }
    const r = layoutReport(scene, 179);
    const body = r?.boxes.body as { x: number; width: number };
    if (width > height) {
      expect(body.x + body.width).toBeCloseTo((r?.boxes.chart?.x ?? 0) - 72, 6);
    } else {
      expect(body.width).toBeCloseTo(r?.safeZone.width ?? 0, 6);
    }
  });

  it('matches the golden frame hashes, and renders them identically twice', async () => {
    const recorded = readGolden(golden);
    const first = await hashFrames(scene, LAYOUT_FRAMES, '.');
    const second = await hashFrames(scene, [...LAYOUT_FRAMES].reverse(), '.');
    expect(second).toEqual(first);
    const env = JSON.stringify(environment());
    for (const frame of LAYOUT_FRAMES) {
      expect(
        first[String(frame)],
        `frame ${frame} (recorded with ${JSON.stringify(recorded.recordedWith)}, now ${env})`,
      ).toBe(recorded.frames[String(frame)]);
    }
  });
});
