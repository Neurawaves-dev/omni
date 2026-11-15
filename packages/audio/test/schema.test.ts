import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { generateAudioSchema, SCHEMA_FILE, schemaText } from '../scripts/schema.ts';
import { PRESETS } from '../src/synth/presets.ts';
import { arbGraph } from './arbitraries.ts';
import { synthTrackGraph } from './signals.ts';

const committed = readFileSync(SCHEMA_FILE, 'utf8');
const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(committed));

describe('audio graph JSON Schema', () => {
  it('is up to date with src/graph/types.ts (run pnpm -F @omni/audio gen:schema)', () => {
    expect(schemaText(generateAudioSchema())).toBe(committed);
  });

  it('accepts the empty object, built graphs, random graphs and every preset as an inline recipe', () => {
    const accept = (value: unknown) => {
      const ok = validate(JSON.parse(JSON.stringify(value)));
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    };
    accept({});
    accept(synthTrackGraph(4));
    for (const { graph } of fc.sample(arbGraph(), { numRuns: 60, seed: 3 })) accept(graph);
    for (const recipe of Object.values(PRESETS)) {
      accept({ version: 1, nodes: { s: { id: 's', kind: 'synth', recipe } }, output: 's' });
    }
  });

  it('rejects malformed graphs', () => {
    const graph = JSON.parse(JSON.stringify(synthTrackGraph(2)));
    expect(validate({ ...graph, version: 2 })).toBe(false);
    expect(validate({ ...graph, extra: true })).toBe(false);
    expect(validate({ ...graph, nodes: { x: { id: 'x', kind: 'shimmer', inputs: [] } } })).toBe(false);
    expect(validate({ version: 1, nodes: { g: { id: 'g', kind: 'gain', inputs: ['a'] } }, output: 'g' })).toBe(false);
  });
});
