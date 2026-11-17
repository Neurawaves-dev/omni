/**
 * Golden tests for the second batch of gallery examples (T34b): data-story,
 * terminal-explainer, blueprint-system and sound-logo. Each has three golden
 * frame hashes in test/golden/gallery-<name>.json (rendered twice, the second
 * time in reverse order on a fresh renderer, so they cannot depend on the
 * order frames are drawn in), and a few checks of what the example promises.
 *
 * Re-record after looking at the frames: OMNI_UPDATE_GALLERY_B=1 pnpm -F @omni/examples test -- gallery-b
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mixComposition, mixHash } from '@omni/audio';
import { type Composition, serialize } from '@omni/core';
import { loadScene } from '@omni/scene/node';
import { textReady } from '@omni/text';
import { parseCube } from '@omni/vector';
import { beforeAll, describe, expect, it } from 'vitest';
import blueprint, {
  ARROWS,
  BOX_H,
  BOX_W,
  COLS,
  HOPS,
  ROUTE,
  ROWS,
  SERVICES,
  TOTAL_MS,
} from '../gallery/blueprint-system/scene.ts';
import dataStory, { DATA, GROWTH, SHARE_DROP } from '../gallery/data-story/scene.ts';
import sound, { beatAnalysis, noirGradeCube, anchors as soundAnchors, THUMPS } from '../gallery/sound-logo/scene.ts';
import terminal, {
  BEATS,
  COMMANDS,
  FINAL_LINE,
  SCROLL_LINES,
  SESSION_END,
  VISIBLE,
} from '../gallery/terminal-explainer/scene.ts';
import { environment, type Golden, goldenPath, hashFrames, readGolden, writeGolden } from './golden.ts';

const UPDATE = process.env.OMNI_UPDATE_GALLERY_B === '1';
const dir = (name: string): string => fileURLToPath(new URL(`../gallery/${name}/`, import.meta.url));

beforeAll(async () => {
  await textReady();
});

/** Three frames per example, picked where something is moving. */
const FRAMES: Record<string, readonly number[]> = {
  'data-story': [120, 255, 396],
  'terminal-explainer': [100, 447, 700],
  'blueprint-system': [150, 345, 480],
  'sound-logo': [78, 92, 150],
};

/** Hash the frames twice, the second time in reverse on a fresh renderer, and compare with the committed golden. */
async function expectGolden(name: string, scene: Composition): Promise<void> {
  const frames = FRAMES[name] as readonly number[];
  const first = await hashFrames(scene, frames, dir(name));
  const second = await hashFrames(scene, [...frames].reverse(), dir(name));
  expect(second).toEqual(first);
  if (UPDATE) {
    writeGolden(`gallery-${name}`, first);
    return;
  }
  const golden = readGolden(`gallery-${name}`);
  const recorded = JSON.stringify(golden.recordedWith);
  for (const frame of frames) {
    expect(
      first[String(frame)],
      `${name} frame ${frame} (recorded with ${recorded}, now ${JSON.stringify(environment())})`,
    ).toBe(golden.frames[String(frame)]);
  }
}

/** The JSON scene next to scene.ts compiles to the same IR as the TS scene. */
async function expectJsonMatches(name: string, scene: Composition): Promise<void> {
  const result = await loadScene(`${dir(name)}scene.json`);
  if (!result.ok) throw new Error(result.errors.map((e) => `${e.code} at ${e.path}: ${e.message}`).join('\n'));
  expect(JSON.parse(serialize(result.ir))).toEqual(JSON.parse(serialize(scene)));
}

describe('gallery/data-story', () => {
  it('is 22 s at 1080p30 in the newsroom theme', () => {
    expect(dataStory).toMatchObject({ width: 1920, height: 1080, fps: { num: 30, den: 1 }, durationFrames: 660 });
    expect(dataStory.theme).toEqual({ id: 'newsroom' });
  });

  it('reads trips.csv: eight years, bike trips 4.4 times up, the car share 16 points down', () => {
    expect(DATA).toHaveLength(8);
    expect(DATA.map((r) => r.year)).toEqual([2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]);
    expect(GROWTH.toFixed(1)).toBe('4.4');
    expect(SHARE_DROP).toBe(16);
  });

  it('prints as JSON that compiles to the same IR', async () => {
    await expectJsonMatches('data-story', dataStory);
  });

  it('matches the golden frame hashes', async () => {
    await expectGolden('data-story', dataStory);
  });
});

describe('gallery/terminal-explainer', () => {
  it('is 26 s at 1080p30 in the terminal theme, with the frame counter as its only expression', () => {
    expect(terminal).toMatchObject({
      width: 1920,
      height: 1080,
      fps: { num: 30, den: 1 },
      durationFrames: SESSION_END * 30,
    });
    expect(terminal.theme).toEqual({ id: 'terminal' });
    const exprs = Object.values(terminal.nodes).flatMap((n) =>
      Object.entries(n.props)
        .filter(([, v]) => typeof v === 'object' && v !== null && (v as { kind?: string }).kind === 'expr')
        .map(([k, v]) => `${n.id}.${k}=${(v as { src: string }).src}`),
    );
    expect(exprs).toEqual(['grain.phase=frame']);
  });

  it('types four commands whose lines fit the window, in order, with the keys strictly increasing', () => {
    expect(COMMANDS.map((c) => c.step)).toEqual([0, 1, 2, 3]);
    for (const cmd of COMMANDS) {
      expect(cmd.text.length + 2).toBeLessThanOrEqual(57);
      for (const line of cmd.output) expect(line.reduce((n, s) => n + s.text.length, 0)).toBeLessThanOrEqual(57);
    }
    for (const beat of BEATS) {
      expect(beat.keys.every((t, i) => i === 0 || t > (beat.keys[i - 1] as number))).toBe(true);
      expect(beat.enterAt).toBeGreaterThan(beat.keys[beat.keys.length - 1] as number);
    }
    expect(BEATS.map((b) => b.promptAt)).toEqual([...BEATS.map((b) => b.promptAt)].sort((a, b) => a - b));
  });

  it('scrolls once, and the last prompt then sits inside the visible lines', () => {
    expect(BEATS.filter((b) => b.scrollAt !== null)).toHaveLength(1);
    expect(FINAL_LINE - 1 - SCROLL_LINES).toBeLessThan(VISIBLE);
  });

  it('prints as JSON that compiles to the same IR', async () => {
    await expectJsonMatches('terminal-explainer', terminal);
  });

  it('matches the golden frame hashes', async () => {
    await expectGolden('terminal-explainer', terminal);
  });
});

describe('gallery/blueprint-system', () => {
  it('is 20 s at 1080p30 in the blueprint theme, with a mask for the traced path and no expressions', () => {
    expect(blueprint).toMatchObject({ width: 1920, height: 1080, fps: { num: 30, den: 1 }, durationFrames: 600 });
    expect(blueprint.theme).toEqual({ id: 'blueprint' });
    const nodes = Object.values(blueprint.nodes);
    const masks = nodes.filter((n) => n.type === 'mask');
    expect(masks).toHaveLength(1);
    expect(masks[0]?.children).toHaveLength(2);
    const exprs = nodes
      .flatMap((n) => Object.values(n.props))
      .filter((v) => typeof v === 'object' && v !== null && (v as { kind?: string }).kind === 'expr');
    expect(exprs).toEqual([]);
  });

  it('puts nine services and eight arrows on a 20 px grid, every arrow running from one box edge to another', () => {
    expect(SERVICES).toHaveLength(9);
    expect(ARROWS).toHaveLength(8);
    for (const v of [...COLS, ...ROWS, BOX_W / 2, BOX_H / 2]) expect(v % 20).toBe(0);
    const onEdge = ([x, y]: [number, number]): boolean =>
      SERVICES.some((s) => {
        const cx = COLS[s.col] as number;
        const cy = ROWS[s.row] as number;
        const inside = Math.abs(x - cx) <= BOX_W / 2 && Math.abs(y - cy) <= BOX_H / 2;
        const edge = Math.abs(x - cx) === BOX_W / 2 || Math.abs(y - cy) === BOX_H / 2;
        return inside && edge;
      });
    for (const a of ARROWS) {
      for (const p of a.points) expect([p[0] % 20, p[1] % 20]).toEqual([0, 0]);
      expect(onEdge(a.points[0] as [number, number]), `${a.id} start`).toBe(true);
      expect(onEdge(a.points[a.points.length - 1] as [number, number]), `${a.id} end`).toBe(true);
    }
  });

  it('traces a connected route whose hop times add up to the total the note shows', () => {
    expect(ROUTE).toHaveLength(HOPS.length + 1);
    expect(TOTAL_MS).toBe(118);
    for (const [i, hop] of HOPS.entries()) {
      const arrow = ARROWS.find((a) => a.id === hop.arrow);
      expect(arrow?.id, `hop ${i}`).toBe(`${ROUTE[i]}-${ROUTE[i + 1]}`);
    }
    const note = blueprint.nodes['note-total'];
    expect(note?.props.text).toBe(`${TOTAL_MS} ms`);
  });

  it('prints as JSON that compiles to the same IR', async () => {
    await expectJsonMatches('blueprint-system', blueprint);
  });

  it('matches the golden frame hashes', async () => {
    await expectGolden('blueprint-system', blueprint);
  });
});

type SoundGolden = Golden & {
  audio: { blake3: string; frames: number; sampleRate: number; channels: number; integrated: number; truePeak: number };
};

describe('gallery/sound-logo', () => {
  it('is 8 s at 1080p30 in the noir theme, with an audio graph and one expression, the grain frame counter', () => {
    expect(sound).toMatchObject({ width: 1920, height: 1080, fps: { num: 30, den: 1 }, durationFrames: 240 });
    expect(sound.theme).toEqual({ id: 'noir' });
    expect(Object.keys(sound.audio.nodes as object).length).toBeGreaterThan(10);
    const exprs = Object.values(sound.nodes).flatMap((n) =>
      Object.entries(n.props)
        .filter(([, v]) => typeof v === 'object' && v !== null && (v as { kind?: string }).kind === 'expr')
        .map(([k, v]) => `${n.id}.${k}=${(v as { src: string }).src}`),
    );
    expect(exprs).toEqual(['grain.phase=frame']);
  });

  it('finds the heartbeat at 120 BPM with a beat every half second, and exposes each as an anchor', () => {
    expect(Math.abs(beatAnalysis.tempo - 120)).toBeLessThan(1);
    expect(beatAnalysis.beats).toHaveLength(THUMPS);
    beatAnalysis.beats.forEach((t, i) => {
      expect(Math.abs(t - (0.5 + i * 0.5)), `beat ${i}`).toBeLessThan(0.015);
      expect(soundAnchors[`beat-${i}`]?.kind).toBe('beat');
    });
  });

  it('puts the sound effects and the picture changes on beat anchors', () => {
    const anchorsOf = (value: unknown): string[] => {
      const found: string[] = [];
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v !== null && typeof v === 'object') {
          const o = v as Record<string, unknown>;
          if (typeof o.anchor === 'string') found.push(o.anchor);
          Object.values(o).forEach(walk);
        }
      };
      walk(value);
      return found;
    };
    const nodes = sound.audio.nodes as Record<string, { start?: unknown; meta?: { sfx?: string } }>;
    const sfx = Object.entries(nodes).filter(([, n]) => n.meta?.sfx !== undefined);
    expect(sfx.map(([id]) => id).sort()).toEqual(['chime', 'impact', 'riser', 'swoosh', 'thud', 'whoosh']);
    for (const [id, n] of sfx) expect(anchorsOf(n.start).length, `${id} start`).toBeGreaterThan(0);
    for (const id of ['name', 'tagline', 'half-ink', 'flash', 'blackout', 'line-up']) {
      expect(anchorsOf(sound.nodes[id]?.props).length, `${id} follows an anchor`).toBeGreaterThan(0);
    }
  });

  it('writes a 9-point grade LUT in code', () => {
    expect(parseCube(noirGradeCube()).size).toBe(9);
    expect(sound.assets.grade?.kind).toBe('lut');
  });

  it('prints as JSON that compiles to the same IR', async () => {
    await expectJsonMatches('sound-logo', sound);
  });

  it('matches the golden frame hashes', async () => {
    await expectGolden('sound-logo', sound);
  });

  it('mixes to the golden BLAKE3 twice, at -14 LUFS under the -1 dBTP ceiling', () => {
    const first = mixComposition(sound, { assets: {} });
    const second = mixComposition(sound, { assets: {} });
    expect(mixHash(second.audio)).toBe(mixHash(first.audio));
    expect(Math.abs((first.loudness?.integrated ?? 0) + 14)).toBeLessThanOrEqual(0.5);
    expect(first.loudness?.truePeak).toBeLessThanOrEqual(-1);
    expect(first.normalization).toMatchObject({ platform: 'youtube', target: -14, reached: true });
    expect(first.frames).toBe(8 * 48_000);
    const audio = {
      blake3: mixHash(first.audio),
      frames: first.frames,
      sampleRate: first.sampleRate,
      channels: first.audio.channels.length,
      integrated: Math.round((first.loudness?.integrated ?? 0) * 1000) / 1000,
      truePeak: Math.round((first.loudness?.truePeak ?? 0) * 1000) / 1000,
    };
    if (UPDATE) {
      const file = goldenPath('gallery-sound-logo');
      const golden = JSON.parse(readFileSync(file, 'utf8')) as SoundGolden;
      writeFileSync(file, `${JSON.stringify({ ...golden, audio }, null, 2)}\n`);
      return;
    }
    const golden = readGolden('gallery-sound-logo') as SoundGolden;
    expect(
      audio,
      `mix (recorded with ${JSON.stringify(golden.recordedWith)}, now ${JSON.stringify(environment())})`,
    ).toEqual(golden.audio);
  });
});
