import { rect } from '@omni/core';
import { text, textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import { scene } from '../test/helpers.ts';
import { DEFAULT_SAFE_ZONE, SAFE_ZONES, safeZone } from './index.ts';

beforeAll(async () => {
  await textReady();
});

describe('safe-zone presets', () => {
  it('gives pixel rectangles for each platform at 1080x1920 and 1920x1080', () => {
    expect(safeZone(1080, 1920, 'tiktok')).toEqual({ x: 120, y: 240, width: 660, height: 1020 });
    const reels = safeZone(1080, 1920, 'reels');
    expect(reels.x).toBeCloseTo(64.8, 9);
    expect(reels.y).toBeCloseTo(268.8, 9);
    expect(reels.y + reels.height).toBeCloseTo(1920 - 672, 9);
    expect(safeZone(1080, 1920, 'shorts')).toEqual({ x: 48, y: 288, width: 840, height: 960 });
    expect(safeZone(1080, 1920)).toEqual({ x: 120, y: 288, width: 660, height: 960 });
    const hd = safeZone(1920, 1080);
    expect(hd.x).toBeCloseTo(96, 9);
    expect(hd.y).toBeCloseTo(54, 9);
    expect(hd.width).toBeCloseTo(1728, 9);
    expect(hd.height).toBeCloseTo(972, 9);
    expect(safeZone(1080, 1080).width).toBeCloseTo(972, 9);
    expect(safeZone(1080, 1350).height).toBeCloseTo(1215, 9);
    // Scales with the frame: 720x1280 is two thirds of 1080x1920.
    expect(safeZone(720, 1280, 'tiktok')).toEqual({ x: 80, y: 160, width: 440, height: 680 });
  });

  it('has a source, a check date and a verification level for every preset, and a default per aspect', () => {
    for (const p of SAFE_ZONES) {
      expect(p.source.length).toBeGreaterThan(10);
      expect(p.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(['official', 'measured', 'unverified']).toContain(p.verified);
    }
    for (const id of Object.values(DEFAULT_SAFE_ZONE)) expect(SAFE_ZONES.some((p) => p.id === id)).toBe(true);
    // The cross-platform zone is the strictest edge of the three vertical platforms.
    const vertical = safeZone(1080, 1920, 'vertical');
    for (const id of ['tiktok', 'reels', 'shorts']) {
      const z = safeZone(1080, 1920, id);
      expect(vertical.x).toBeGreaterThanOrEqual(z.x - 1e-9);
      expect(vertical.y).toBeGreaterThanOrEqual(z.y - 1e-9);
      expect(vertical.x + vertical.width).toBeLessThanOrEqual(z.x + z.width + 1e-9);
      expect(vertical.y + vertical.height).toBeLessThanOrEqual(z.y + z.height + 1e-9);
    }
  });

  it('refuses unknown presets, presets of another aspect and rectangles off the canvas', () => {
    expect(() => safeZone(1080, 1920, 'tiktk')).toThrow(/did you mean "tiktok"/i);
    expect(() => safeZone(1920, 1080, 'reels')).toThrow(/for 9:16 frames/);
    expect(() => safeZone(100, 100, { x: 50, y: 0, width: 60, height: 10 })).toThrow(/leaves the canvas/);
  });
});

describe('safe nodes', () => {
  const zone = { x: 100, y: 100, width: 800, height: 600 };

  it('clamps a node into the safe zone and reports it', () => {
    const s = scene(
      [
        rect({
          id: 'n',
          width: 200,
          height: 100,
          fill: '#fff',
          layout: { safe: true, alignX: { to: 'frame', edge: 'left', strength: 'strong' } },
        }),
      ],
      { safeZone: zone },
    );
    const r = s.at();
    expect(r.boxes.n).toMatchObject({ x: 100, width: 200 });
    expect(r.clamped).toEqual([
      { node: 'n', from: { x: 0, y: 350, width: 200, height: 100 }, to: { x: 100, y: 350, width: 200, height: 100 } },
    ]);
    expect(r.issues.map((i) => i.code)).toEqual(['OMNI_LAYOUT_CLAMPED']);
  });

  it('shrinks a flexible node, and re-wraps text, to fit', () => {
    const long = 'A sentence long enough that it must wrap to stay inside the safe zone on this canvas, twice over.';
    const s = scene([text({ id: 't', text: long, size: 40, layout: { safe: true } })], { safeZone: zone });
    const r = s.at();
    const t = r.boxes.t as { x: number; y: number; width: number; height: number };
    expect(t.width).toBeCloseTo(800, 6);
    expect(t.height).toBeGreaterThan(90);
    expect(t.x).toBeGreaterThanOrEqual(100 - 1e-6);
    expect(r.outside).toEqual([]);
    expect(r.unstable).toBe(false);
  });

  it('reports a fixed node that cannot fit', () => {
    const s = scene([rect({ id: 'big', width: 900, height: 100, fill: '#fff', layout: { safe: true } })], {
      safeZone: zone,
    });
    const r = s.at();
    expect(r.outside.map((o) => o.node)).toEqual(['big']);
    expect(r.issues.map((i) => i.code)).toEqual(['OMNI_LAYOUT_UNSAFE']);
    // Still pulled in as far as it can go: centered over the zone.
    expect(r.boxes.big?.x).toBeCloseTo(50, 6);
  });

  it('never breaks a required relation to stay safe; the node is reported instead', () => {
    const s = scene(
      [
        rect({
          id: 'pinned',
          width: 100,
          height: 100,
          fill: '#fff',
          layout: { safe: true, alignX: { to: 'frame', edge: 'left' } },
        }),
      ],
      { safeZone: zone },
    );
    const r = s.at();
    expect(r.boxes.pinned?.x).toBe(0);
    expect(r.outside.map((o) => o.node)).toEqual(['pinned']);
  });
});
