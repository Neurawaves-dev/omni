# T6b, 2026-11-15 (Opus 5.5, xhigh): limiter overshoot and worklet test scope

Branch `task/t6b-limiter`, worktree `/home/hassenhamdi/.kiro/crew/workspace/omni-worktrees/t6b-limiter`.

## Root cause
`SlidingMin` in `packages/audio/src/dsp/limiter.ts` is a monotonic queue in a power-of-two ring. Its capacity was the smallest power of two at least `size`, which is exactly 32 for the two 32-sample smoothing minimums. A push appends before the expired front leaves, so the queue briefly holds `size + 1` values. While the input rises for 32 samples in a row, nothing leaves from the back. A release does exactly that, because the release recursion rises on every sample. The 33rd value then lands on the front slot, overwriting the oldest and smallest value. The queue then reports the newest value as the minimum, and its count runs past the capacity.

So during every release longer than 0.7 ms, both smoothing minimums lost their 31-sample memory. The gain recovered early and could not get back down in time for the next peak. That broke the limiter's central invariant: the gain applied to a sample must not exceed what any peak whose 32-tap interpolation window reads that sample requires. The hold queue (33 samples, capacity 64) was not affected.

In the counterexample, the first stage's output peaked at +0.260 dBTP, 0.28 dB above its aim. The second stage has the same queues, so its gain across that peak's window was -0.2602 dB where -0.2622 dB was needed. The output reached +0.00000008 dBTP. T6's original 0.018 dB overshoot, which led to the second stage being added, very likely came from the same bug.

## Fix
- The ring capacity is now the smallest power of two above `size`, so 64 for every queue. That is one line in `SlidingMin`'s constructor. Nothing else in the DSP changed: same two stages, margins (0.02 and 0.002 dB) and latency (188 samples).
- **Why this closes the gap.** With a correct queue, min then box mean is never above its input 31 samples back. Two of them in series are never above `released` 62 samples back, so the applied gain is at most the held requirement of every peak covering the sample. `limiter.test.ts` property-tests both claims.
- **The remaining error is modulation:** the gain moving inside a window. It is small and is absorbed twice:
  - The first stage's worst residual is 0.0064 dB over its aim, against a 0.02 dB margin.
  - The second stage removes residuals up to 1 dB, finishing at least 0.0017 dB under the ceiling.
  - When the first stage lands on its aim, the second stage's gain is exactly 1.
- I did not find a closed-form bound for the first stage's modulation error. The figures above are measured, from the cases below.

## Overshoot measurements
These come from probe scripts in this session's scratch directory, which were not committed. They replicate P9's generator with `fc.sample`, run each stage separately, and add an adversarial generator.
| set | before: first stage vs ceiling | before: output | after: first stage vs ceiling | after: output |
|---|---|---|---|---|
| counterexample | +0.260 dB | +0.00000008 dB | -0.0200 dB | -0.0200 dB |
| 1,000 P9 cases, seed 1703477594 | up to +0.885 dB | 2 over, worst +0.0197 dB | worst -0.01995 dB | 0 over |
| 20,000 P9 cases, seeds 11 to 55 | not run | not run | worst -0.0199 dB | 0 over, second stage never engaged |
| adversarial, 500 before and 20,000 after | up to +13.45 dB | 4 over, worst +0.0114 dB | worst -0.0136 dB | 0 over, worst -0.0136 dB |

The adversarial cases mix level steps, near-Nyquist tones, squares, impulse clusters, noise bursts and DC. Releases are 1, 2 or 5 ms or random up to 0.5 s, and ceilings are 0, -1 or random down to -24 dBTP.

**Second-stage capacity.** I aimed the first stage X dB *over* the ceiling, with 1,500 adversarial cases per value. For X = 0.01, 0.03, 0.1, 0.3 and 1 dB, the worst outputs were -0.001999, -0.001998, -0.001985, -0.001944 and -0.001764 dBTP, with none over.

## Reference scene and golden
Only `examples/spine/sound.ts` changed. The narration goldens are unchanged, because their limiter never engages (true peaks -1.519 and -2.886 dBTP).

| measure | before | after |
|---|---|---|
| ffmpeg `ebur128=peak=true` (frame metadata): I | -14.025 LUFS | -14.026 LUFS (+0.001 LU) |
| ffmpeg: LRA | 1.530 LU | 1.530 LU |
| ffmpeg: true peaks | 0.889 / 0.889 linear | 0.889 / 0.889 linear |
| our meter: integrated | -14.02002 LUFS | -14.02025 LUFS |
| our meter: true peak | -1.02000 dBTP | -1.02000 dBTP |
| master gain after normalization (2 passes) | -0.64392 dB | -0.64329 dB |
| limiter minimum gain | -1.6389 dB | -1.6395 dB |
| BLAKE3 | `c2ee67ce…` | `f5d40993722315669ea208431da32a4ddfd170a1087cfb917561279131390b99` |

- 959,467 of 960,000 samples differ, by at most -60.9 dBFS. Almost every sample changes because normalization re-measures after the limiter, which moved the master gain by 0.0006 dB.
- Frame hashes are unchanged: the meters draw from `master: false` sub-mixes.
- Re-recorded with `pnpm -F @omni/examples golden:sound`, only after the ffmpeg measurement.

**Bit identity.** Output is unchanged wherever no 32-sample queue filled with rising values: the limiter never engaged (gain exactly 1), or it never released for 32 samples straight. Everywhere else the old gain came from the corrupted queue. Those bits cannot be kept without keeping the bug.

## Worklet test scope
- `packages/audio/test/worklet-scope.ts` bundles the module with Vite: `test/worklet-entry.ts` imports `src/worklet/register.ts`, with `browser` conditions, one IIFE, in memory (`write: false`, `envDir: false`).
- It runs the bundle in a fresh `node:vm` context and deletes every global that is not an ECMAScript built-in. Those are ECMA-262 §19, Annex B.2.1, ECMA-402 `Intl`, and TC39 explicit resource management, which V8 ships. On Node 26.8, that deletion removed `WebAssembly` and `console`.
- It then defines what [Web Audio API 1.1](https://www.w3.org/TR/webaudio-1.1/) gives the scope: `registerProcessor`, `currentFrame`, `currentTime` and `sampleRate` (§1.32.3, The AudioWorkletGlobalScope Interface), and `AudioWorkletProcessor` with a recording port (§1.32.5, The AudioWorkletProcessor Interface).
- `processorOptions` and the quantum buffers are copied into the scope's realm, as structured cloning and the audio thread do.
- `processor.test.ts` now runs every processor test through that scope. The new first test asserts that no other global exists, and that `TextEncoder`, `TextDecoder`, `fetch`, the timers, `performance`, `crypto`, `console`, `structuredClone`, `URL`, `process` and `Buffer` are undefined. The bit-identity, end-and-seek and 44.1 kHz tests still pass.
- **Checked that it catches T5's bug.** With core's `utf8Bytes` temporarily switched back to an unconditional `new TextEncoder()`, the bit-identity and seek tests failed with `ReferenceError: TextEncoder is not defined`. Restored, they pass. The old fake scope ran in Node's own realm, where `TextEncoder` exists.

## Tests added or changed
- `src/dsp/limiter.test.ts`. All four tests fail on the old queue.
  - `SlidingMin` against a brute-force minimum, with sizes 1 to 70 and release-shaped inputs (checkProperty, 200 runs, with a guard that more than 50 cases rise for a full window).
  - The power-of-two rise regression.
  - The smoothing chain never above its input 62 samples back (200 runs).
  - The counterexample as a fixed case: at or under 0 dBTP, and within 0.001 dB of the first stage's aim.
- `src/mix/mix.prop.test.ts`:
  - The signal code moved into `limitHot()`, with the arbitraries unchanged, so seed 1703477594 still shrinks to the same case before the fix.
  - New property: the node's fastest releases and lowest ceilings (1 to 5 ms, -24 to 0 dBTP).
  - The vacuity guards ("most cases make sound, duck, limit") are skipped while `OMNI_FC_PATH` replays one case, as `checkProperty` skips its run count. Before, the printed replay command always failed on those guards.

## Done-when evidence
- `OMNI_FC_SEED=1703477594` with the full printed `OMNI_FC_PATH` passes, and so does the seed on its own. Before the fix, the seed fails with the same counterexample.
- P9 with fresh seeds from `/dev/urandom`, 200 runs per seed:
  - All four P9 properties, 10 seeds (2,000 runs each): 1018715424, -1946917959, -1872298036, 1050857322, -2110321735, 1375320372, -986028714, -252700136, -1297610378, 1280613648.
  - The true-peak property alone, 15 seeds: -608627188, 1004370745, 642557705, -602801573, -605995914, -1091463938, -1639511618, -958861864, -586402190, 580692893, 1496599013, -1712968684, 1881631038, -292553674, -2029943199.
  - Both true-peak properties, 10 seeds: 427008475, 2049989552, 581864833, 1869002400, -1776575117, -1685608444, 335074450, -522172668, -111899347, 1573180942.
  - Totals: 7,000 runs of the original true-peak property, 2,000 of the fast-release one, and 2,000 each of determinism, ducking and normalization. All passed.
- The worklet bit-identity test passes in the deny-by-default scope.

## Checks (final tree)
- `pnpm -r typecheck`: 9 packages pass.
- `pnpm -F @omni/audio test`: 91 passed in 13 files (52 s).
- `pnpm -F @omni/examples test`: 17 passed.
- `pnpm -F @omni/agent test`: 16 passed.
- `pnpm -F @omni/speech test`: 100 passed.
- `pnpm lint`: 366 files, no findings.

## Decisions
- The two-stage design, margins and latency are kept. The fix is the queue. The second stage stays as a backstop that costs no bits when the first stage lands on its aim. Unchanged latency keeps graph offsets and inner-limiter compensation the same.
- A second true-peak property was added rather than widening the first, so the T6b seed and path keep replaying the same case.
- `vite` 8.3.8 is now a devDependency of `@omni/audio`. It was already in the tree for the root and `@omni/parity`, so `THIRD_PARTY_LICENSES.md` is unchanged.
- The brief's list of scope members was followed:
  - `WebAssembly` and `console` are left out even though real scopes expose them (`[Exposed=*]`).
  - Web Audio 1.1's `renderQuantumSize` and global `port` are left out too; the processor uses neither.
  - Add any of these to the allow-list if the processor ever needs them.
- `SlidingMin`, `SlidingMean` and `SMOOTH` are exported from `limiter.ts` for tests, but not from the package index.

## Shared files changed
`pnpm-lock.yaml` (vite in the `packages/audio` importer) and `examples/test/golden/spine-sound.json` (mix hash only).

## Docs
`docs/agents/audio.md` (the limiter bullet with the T6b numbers, and the worklet test scope) and `packages/audio/README.md`.

## Follow-ups
- Browser parity (`pnpm -F @omni/examples parity:browser`) was not re-run. The worklet and the Node mix share the fixed limiter, so they should still match, but the browser has not been measured against the new hash.
- Design section 12 could record the two-stage limiter and the 188-sample latency (T6's follow-up, still open).
- `checkProperty` prints its seed only on failure. An `OMNI_FC_RUNS` override and a success log in `packages/core/test/property.ts` would replace the shell loop over `OMNI_FC_SEED` used here.
- A committed limiter stress harness (the adversarial generator plus per-stage residuals) would let a reviewer reproduce the overshoot table above.
- The seek message in the worklet test is handed to the scope's port uncloned. It is harmless today, but a clone would mirror `postMessage` exactly.
