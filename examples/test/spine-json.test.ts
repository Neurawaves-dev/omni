/**
 * The JSON scenes in examples/json/ are the TS reference scenes written as
 * JSON (T18). They compile to the same IR as spine/shapes.ts and
 * spine/layout.ts (both formats), apart from what JSON cannot hold: the TS
 * expression on each bubble's y is the same formula in the Omni expression
 * language, and the tile's path is relative to examples/json/. Their frames
 * hash to the TS scenes' committed golden values, so they render byte for
 * byte the same.
 */
import { fileURLToPath } from 'node:url';
import { type Composition, type Node, serialize } from '@omni/core';
import { loadScene } from '@omni/scene/node';
import { textReady } from '@omni/text';
import { beforeAll, describe, expect, it } from 'vitest';
import landscape, { vertical } from '../spine/layout.ts';
import shapes from '../spine/shapes.ts';
import { environment, GOLDEN_FRAMES, hashFrames, LAYOUT_FRAMES, readGolden } from './golden.ts';

const JSON_DIR = fileURLToPath(new URL('../json/', import.meta.url));

beforeAll(async () => {
  await textReady();
});

async function compiled(name: string): Promise<Composition> {
  const result = await loadScene(`${JSON_DIR}${name}`);
  if (!result.ok) throw new Error(result.errors.map((e) => `${e.code} at ${e.path}: ${e.message}`).join('\n'));
  return result.ir;
}

/** The TS scene with the parts JSON writes differently replaced, so the two IRs can be compared byte for byte. */
function asJson(ir: Composition): unknown {
  const plain = JSON.parse(serialize(ir)) as Composition;
  for (const [id, node] of Object.entries(plain.nodes) as [string, Node][]) {
    const m = /^bubble-(\d)$/.exec(id);
    if (m !== null) node.props.y = { kind: 'expr', lang: 'omni', src: `320 + sin(time * 2.2 + ${m[1]} * 0.6) * 10` };
  }
  if (plain.assets.tile !== undefined) plain.assets.tile.src = '../spine/assets/tile.png';
  return plain;
}

const scenes: [string, string, () => Composition, string, readonly number[]][] = [
  ['shapes.json', 'spine/shapes.ts', () => shapes, 'spine-shapes', GOLDEN_FRAMES],
  ['layout.json', 'spine/layout.ts (16:9)', () => landscape, 'spine-layout', LAYOUT_FRAMES],
  ['layout-vertical.json', 'spine/layout.ts (9:16)', () => vertical, 'spine-layout-vertical', LAYOUT_FRAMES],
];

describe.each(scenes)('JSON scene %s', (file, _ts, ts, golden, frames) => {
  it(`compiles to the IR of ${_ts}`, async () => {
    const ir = await compiled(file);
    expect(JSON.parse(serialize(ir))).toEqual(asJson(ts()));
  });

  it('renders the golden frames of the TS scene, byte for byte', async () => {
    const ir = await compiled(file);
    const recorded = readGolden(golden);
    const hashes = await hashFrames(ir, frames, JSON_DIR);
    const env = JSON.stringify(environment());
    for (const frame of frames) {
      expect(
        hashes[String(frame)],
        `frame ${frame} (recorded with ${JSON.stringify(recorded.recordedWith)}, now ${env})`,
      ).toBe(recorded.frames[String(frame)]);
    }
  });
});
