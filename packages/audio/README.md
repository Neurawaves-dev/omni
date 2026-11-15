# @omni/audio

Sound for Omni compositions. It defines the audio graph stored in `Composition.audio` (with a generated JSON Schema), and a pure TypeScript DSP at 48 kHz in 128-sample blocks that runs unchanged offline in Node and in an AudioWorklet: clip, voice and synth sources; gain, pan, biquad EQ, compressor, true-peak limiter, convolution reverb, delay, sidechain ducking and fades; polyBLEP and FM synthesis with seeded noise, twelve JSON presets and sound palettes; BS.1770-4 loudness and normalization to platform targets; onset, tempo and beat detection with beats as core anchors.

```ts
import { audioGraph, bus, duck, mix, sfx, synth, voice, detectBeats, beatAnchors, measureLoudness } from '@omni/audio';
import { mixToWav } from '@omni/audio/node';
import { at } from '@omni/core';

const audio = audioGraph({
  nodes: [
    synth({ id: 'kick', recipe: KICK, notes: [0, 0.5, 1, 1.5].map((at) => ({ at })) }),
    voice({ id: 'line', asset: 'line', start: 1 }),
    duck({ id: 'music', inputs: ['kick'], sidechain: 'line', amount: 9 }),
    sfx('appear', at('beat-2'), { id: 'pop' }),
    bus({ id: 'master', inputs: ['music', 'line', 'pop'] }),
  ],
  output: 'master',
  master: { normalize: { target: -14 } },
});
const beats = detectBeats(mix(audio, { duration: 4, output: 'kick', master: false }).audio);
const anchors = beatAnchors(beats);                    // { 'beat-0': { kind: 'beat', ref: '0', time }, ... }
const report = await mixToWav(ir, 'out/mix.wav');       // loads assets, mixes, writes; report.realtime
measureLoudness(report.audio).integrated;              // -14.0
```

Entry points:
- `@omni/audio` (pure, no Node built-ins): builders (`audioGraph`, `clip`, `voice`, `synth`, `sfx`, `bus`, `gain`, `pan`, `eq`, `compressor`, `limiter`, `reverb`, `feedbackDelay`, `duck`, `fade`), `mix`, `mixComposition`, `compileGraph`, `validateGraph`, `MixEngine`; `measureLoudness`, `LOUDNESS_TARGETS`; `detectBeats`, `beatAnchors`, `beatResolver`; `PRESETS`, `DEFAULT_PALETTE`, `paletteSound`; `encodeWav`, `decodeWav`, `resample`, `mixHash`; DSP classes (`Biquad`, `Svf`, `Convolver`, `TruePeakLimiter`, `Compressor`, `Ducker`, `Oscillator`, `Noise`, `Fft`).
- `@omni/audio/node`: `readWav`, `writeWav`, `loadAudioAssets`, `mixToWav`.
- `@omni/audio/worklet`: registers the `omni-mix` AudioWorkletProcessor; `workletOptions(ir, assets, report)` builds its options.
- `@omni/audio/schema/audio-graph.schema.json`: regenerate with `pnpm -F @omni/audio gen:schema` (a test fails when it is stale).

Biome forbids Node modules in `src/`, and a test checks it, so the same DSP loads in a worklet. The worklet tests bundle the module with Vite and run it in a deny-by-default AudioWorkletGlobalScope (`test/worklet-scope.ts`: ECMAScript built-ins plus the scope's own members, no `TextEncoder`, `fetch` or timers), so a browser-only failure shows up in `pnpm -F @omni/audio test`. `omni render` (in `@omni/agent`) mixes a composition's graph and muxes it through `@omni/render`'s WAV input.

Docs: [docs/agents/audio.md](../../docs/agents/audio.md) and [docs/agents/errors.md](../../docs/agents/errors.md#audio-omniaudio).
