# @omni/audio

The audio graph in `Composition.audio`, and a pure TypeScript DSP (Float32, 48 kHz, 128-sample blocks) that runs unchanged offline in Node and in an AudioWorklet: synthesis, clips, mixing, ducking, loudness and beats. Errors: [errors.md](errors.md#audio-omniaudio). Anchors and props: [core.md](core.md). Muxing: [render.md](render.md).

## Quick start
```ts
import { audioGraph, bus, clip, duck, sfx, synth, voice, reverb, gain, detectBeats, beatAnchors, mix } from '@omni/audio';
import { at, composition, tween } from '@omni/core';
const audio = audioGraph({
  nodes: [
    clip({ id: 'bed', asset: 'music', loop: true, gain: tween(-40, -6, { duration: 2 }) }),
    voice({ id: 'line', asset: 'line', start: 3, words: [{ text: 'hello', start: 0, end: 0.4 }] }),
    duck({ id: 'bed-ducked', inputs: ['bed'], sidechain: 'line', amount: 9 }),
    sfx('appear', at('beat-4'), { id: 'pop' }),
    gain({ id: 'send', inputs: ['pop', 'line'], gain: -12 }),
    reverb({ id: 'room', inputs: ['send'], mix: 1 }),
    bus({ id: 'master', inputs: ['bed-ducked', 'line', 'pop', 'room'] }),
  ],
  output: 'master',
  master: { normalize: { platform: 'youtube' } },   // -14 LUFS; the limiter (-1 dBTP) is on by default
});
const ir = composition({ /* ... */ audio, assets: { music: { kind: 'audio', src: 'bed.wav' }, line: { kind: 'audio', src: 'line.wav' } } });
```
`omni render scene.ts -o out.mp4` mixes the graph and muxes it; `-o out.wav` renders the mix alone; `--loudness -16|spotify|ebu-r128` overrides the target; `--no-audio` skips it; `--audio file.wav` muxes a file instead.

## Graph (`src/graph/types.ts`, schema in `packages/audio/schema/audio-graph.schema.json`)
- `{ version: 1, nodes: { [id]: node }, output, master? }`; `{}` means no audio. Every node has `id` (equal to its key) and `kind`; processors list `inputs` (summed). Every signal is stereo; mono sources play in both channels.
- `audioGraph()` checks structure and throws every problem at once (`details.issues`); times, anchors and assets are checked when mixing. `validateGraph(graph, options)` returns the problems instead.
- A node that does not reach `output` (through inputs or sidechains) is an error; `mix(graph, { output: 'music' })` renders part of a graph on purpose.

| kind | fields (defaults) |
|---|---|
| clip | `asset`, `start` (0), `offset` (0), `duration` (to the end), `loop`, `fadeIn`/`fadeOut` (0 s, linear), `gain` (0 dB), `pan` (0) |
| voice | as clip without loop, plus `text`, `speaker`, `words: [{ text, start, end }]` (seconds from the clip start; `voiceAnchors` in @omni/speech turns them into word anchors, see [speech.md](speech.md)) |
| synth | `recipe` (preset name or recipe), `start` (0) or `notes: [{ at, note?, duration?, velocity? }]`, `pitch` (semitones), `seed`, `gain`, `pan` |
| bus, gain, pan | `gain` dB, `pan` -1..1; pan is constant power with 0 dB at the center (balance on stereo) |
| eq | `bands: [{ type, frequency, q?, gain? }]`, RBJ biquads: lowpass, highpass, bandpass, notch, peaking, lowshelf, highshelf |
| compressor | `threshold` (-18 dBFS), `ratio` (4), `attack` (0.01 s), `release` (0.15 s), `knee` (6 dB), `makeup` (0), `sidechain?` |
| limiter | `ceiling` (-1 dBTP), `release` (0.1 s); adds 188 samples of latency, compensated |
| reverb | `decay` (RT60 1.6 s), `preDelay` (0.012), `damping` (0.5), `mix` (0.3 wet), `seed`: convolution with a seeded generated response |
| delay | `time` (s, up to 4, automatable), `feedback` (0.35), `mix` (0.3), `damping` (8000 Hz), `pingPong` |
| duck | `sidechain`, `amount` (10 dB), `threshold` (-40 dBFS), `attack` (0.08), `release` (0.4), `hold` (0.15) |
| fade | `in` and/or `out`: `{ start, duration, curve }`, curves `linear`, `equal-power` (default), `exponential`, `s-curve` |

Builders share the kind names, except `feedbackDelay()` (core already exports `delay`).

## Parameters and time
- A parameter is a number or core's `keyframes`, `tween`, `spring` or `driver` with number values (`mix(graph, { drivers })` feeds drivers). Automation is evaluated at block edges (every 2.7 ms) and ramped linearly in between. Values out of range are errors as constants and clamped when animation overshoots. TS expressions and functions are refused: they could not reach a worklet.
- Times (`start`, `at`, fade starts, keyframe times) are seconds or anchor refs (`at('beat-4', { offset: -2 })`) in composition time. Anchors with a `scope` are refused.

## Synth
- A recipe: `{ duration (gate s), gain?, note? (MIDI base, 69), layers: [...], repeat?: { count, interval, jitter?, decay?, pitchJitter? } }`.
- A layer: `source` is `{ type: 'osc', wave: sine|triangle|saw|square|pulse, freq, width?, detune?, phase? }` (polyBLEP and polyBLAMP), `{ type: 'noise', color: white|pink|brown }` (seeded) or `{ type: 'fm', freq, ratio, index }`; optional `filter: { type: lowpass|highpass|bandpass|notch, cutoff, q?, keytrack? }` (a TPT state variable filter), `env: { attack, decay, sustain, release, curve: exponential|linear }`, `gain`, `pan`, `delay`.
- `freq`, `cutoff` and `index` are numbers or curves `{ points: [[s, v], ...], shape: 'linear'|'exponential' }` from the trigger. Envelopes and curves are closed form on an 8-sample grid, so a voice renders the same in any block split.
- Presets (`PRESET_NAMES`, each peaking near -6 dBFS): whoosh, swoosh, pop, click, tick, riser, impact, chime, typing, success, error, notification.
- Palettes map roles (`SOUND_ROLES`: transition, swipe, appear, click, tick, build, hit, highlight, typing, success, error, notify) to `{ sound: preset | recipe, gain?, pitch? }`; roles a palette leaves out come from `DEFAULT_PALETTE`. `sfx(role, at, { id, palette })` makes the node. Themes (T15) ship palettes.
- Noise comes from core's `rng(seed, 'audio/<node>', key)`: the composition seed, the node and the play.

## Mixing and the master stage
- `mix(graph, { duration, anchors, assets, seed })` and `mixComposition(ir, { assets })` return `{ audio, frames, loudness, normalization, limiter, masterGainDb, latency, warnings }`. Pure: no clock, no unseeded randomness; the same inputs give the same bits.
- Branches with different latency (limiters look ahead) are delayed to line up, and the output is shifted back, so a sound at t = 2 s is at sample 96000.
- Master: `gain` (dB), then `normalize` (`{ target: LUFS }` or `{ platform }`), then the true-peak limiter (`limiter: false` turns it off). Normalization measures the mix, applies the difference, and re-measures after the limiter until within 0.05 LU (at most 8 passes; `normalization.reached` says if it got within 0.5).
- The limiter detects peaks on the 4x oversampled signal, holds each peak's gain across the interpolator's window, and smooths with running minimums and box filters, so its gain never exceeds what a peak needs anywhere in that peak's window. The first stage aims 0.02 dB under the ceiling; where its gain moves inside a window the output can land slightly above that aim (at most 0.0065 dB in 20,000 adversarial cases with releases down to 1 ms). A second stage aims 0.002 dB under the ceiling and trims any residual past its aim; fed residuals up to 1 dB over the ceiling, it stayed 0.0017 dB under. When nothing crosses its aim, its gain is exactly 1. No output sample exceeds the ceiling after 4x oversampling (property P9, also at the node's 1 ms minimum release). Before T6b, the running minimum's ring buffer overflowed once 32 rising values filled it (every release longer than 0.7 ms), so the gain recovered early: the first stage let peaks through by up to 13 dB on adversarial signals, and the output could exceed the ceiling by up to 0.02 dB.
- Ducking gain stays between -amount dB and 0 dB, so music never rises above its base (P9).

## Loudness
`measureLoudness(audio)` gives `integrated` (BS.1770-4 gating: -70 LUFS absolute, -10 LU relative), `momentaryMax`, `shortTermMax`, `range` (EBU Tech 3342), `truePeak` (dBTP) and `samplePeak`, plus the momentary and short-term series at 10 Hz. 48 kHz only. The 4x interpolator is the Kaiser windowed sinc (32 taps, beta 9) that ffmpeg's `ebur128` filter gets from libswresample, so both read the same true peaks. On a 1 kHz sine, seeded pink noise and a synth track it agrees with ffmpeg within 0.01 LU and 0.01 dB. `LOUDNESS_TARGETS` lists platforms; each row cites a source or is marked unverified.

## Beats
`detectBeats(audio)` returns `{ tempo, period, beats, onsets, envelope }`: spectral flux over sixth-octave log bands of a Hann STFT (2048/512), an adaptive threshold for onsets, tempo from the autocorrelation with a log-normal prior at 120 BPM, and dynamic-programming beat tracking (Ellis 2007). Times are within about 3 ms on click tracks. `beatAnchors(analysis, { prefix, every, offset })` declares anchors of kind `beat` (`beat-0`, `beat-1`, ...); `beatResolver(analysis)` fills declared ones in through core's `resolveAnchors` (`ref` `"12"` or `"onset:3"`). Analyze the music alone: `mix(graph, { output: 'music', master: false })`.

## Files, the worklet and hashes
- `@omni/audio/node`: `readWav`, `writeWav` (s16 with seeded TPDF dither, s24, f32), `loadAudioAssets(ir, { baseDir })` (checks `sha256`; WAV only, resampled to 48 kHz by a windowed sinc), `mixToWav(ir, path, { baseDir, format })` (reports `mixMs` and `realtime`).
- `@omni/audio/worklet` registers the `omni-mix` processor. Build its `processorOptions` with `workletOptions(ir, assets, mixReport)` so normalization matches the offline mix; the context must run at 48 kHz. The Node tests bundle the module with Vite into one script and run it in a deny-by-default AudioWorkletGlobalScope (`packages/audio/test/worklet-scope.ts`, a `node:vm` context): only the ECMAScript built-ins plus `registerProcessor`, `currentFrame`, `currentTime`, `sampleRate` and `AudioWorkletProcessor` (Web Audio API 1.1, §1.32.3 and §1.32.5). There, 128-frame quanta give the offline mix bit for bit; `{ type: 'seek', frame }` rebuilds and runs to the block. In a real browser (T5's harness, `pnpm -F @omni/examples parity:browser`) the processor renders the reference scene in an OfflineAudioContext to the Node mix bit for bit (480,000 frames, 0 differing samples, same BLAKE3) at 10x realtime, and `mixComposition` run in the page matches Node too. Bundle the module into one file: worklet scopes cannot resolve package names, and they have no `TextEncoder`, `performance` or `crypto` (core encodes UTF-8 itself there; the deny-by-default test scope fails with `ReferenceError` if a code path needs one).
- `mixHash(audio)` is BLAKE3 of the interleaved float32 samples; `examples/test/golden/spine-sound.json` holds the reference scene's.

## Measurements (i7-10750H, Node 26.8)
The 10 s reference scene (`examples/spine/sound.ts`: 24 nodes with 16 synths, a voice, a reverb, ducking and normalization) mixes in about 1.0 s offline (10x realtime with two master passes and measurement); the graph streams at 13x realtime: 0.15 ms per 2.67 ms quantum at the median, 1.0 ms at p99.
