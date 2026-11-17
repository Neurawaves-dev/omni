/** The files of `omni new sound`: A sound preset module. */
import { generated, type Names, type ScaffoldFiles, testHeader } from './names.ts';

export function soundFiles({ name, camel, title }: Names): ScaffoldFiles {
  return {
    'index.ts': `/**
 * ${name}: ${generated('sound')} A sound preset is a synth recipe: layers of
 * oscillators and noise with envelopes, rendered the same way every time.
 * This one is a short rising blip. Use it as \`synth({ id, recipe: ${camel}Sound })\`
 * or in a theme's sound palette.
 */
import { type SynthRecipe, validRecipe } from '@omni/audio';

export const ${camel}Sound: SynthRecipe = validRecipe({
  duration: 0.12,
  gain: -6,
  layers: [
    {
      source: {
        type: 'osc',
        wave: 'sine',
        freq: { points: [[0, 660], [0.12, 1320]], shape: 'exponential' },
      },
      env: { attack: 0.004, decay: 0.1, sustain: 0, release: 0.03 },
    },
  ],
});
`,
    'README.md': `# ${title} (sound preset)

${generated('sound')} Edit the recipe in \`index.ts\`: \`duration\` is how long the gate stays open, each layer has a \`source\` (osc, noise or fm), an optional \`filter\` and an \`env\`. \`validRecipe\` throws, with the path of every problem, if the recipe is malformed. See \`omni docs audio\`.

\`\`\`ts
import { audioGraph, bus, synth } from '@omni/audio';
import { ${camel}Sound } from './index.ts';

audioGraph({
  nodes: [synth({ id: 'blip', recipe: ${camel}Sound, start: 0.5 }), bus({ id: 'out', inputs: ['blip'] })],
  output: 'out',
});
\`\`\`

Listen: \`omni render scene.ts -o out/sound.wav\` on a scene that uses it. Test: \`npx vitest run index.test.ts\`.
`,
    'index.test.ts': `${testHeader("import { audioGraph, bus, mix, synth } from '@omni/audio';")}import { ${camel}Sound } from './index.ts';

const render = () =>
  mix(
    audioGraph({
      nodes: [synth({ id: 'blip', recipe: ${camel}Sound, start: 0.1 }), bus({ id: 'out', inputs: ['blip'] })],
      output: 'out',
    }),
    { duration: 0.5, master: false, measure: false },
  );

describe('${name}', () => {
  it('makes sound inside its gate, and silence before and after', () => {
    const left = render().audio.channels[0] as Float32Array;
    const peak = (from: number, to: number) => left.subarray(Math.round(from * 48000), Math.round(to * 48000)).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(0, 0.09)).toBe(0);
    expect(peak(0.1, 0.25)).toBeGreaterThan(0.05);
    expect(peak(0.4, 0.5)).toBeLessThan(0.001);
    expect(peak(0.1, 0.25)).toBeLessThanOrEqual(1);
  });

  it('renders the same bits every time', () => {
    expect(render().audio.channels[0]).toEqual(render().audio.channels[0]);
  });
});
`,
  };
}
