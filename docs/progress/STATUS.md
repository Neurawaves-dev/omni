# Status

Updated by the conductor after each wave. Build agents update their own task's row.

| Task | Routing | Status | Evidence |
|---|---|---|---|
| T0 Spec, steering, guide | conductor | done | `.kiro/specs/omni/`, `.kiro/steering/`, `AGENTS.md` |
| T1 Tooling and core time model | OPUS max | done | `pnpm install`, `pnpm -r typecheck` (TypeScript 7.0.2), `pnpm -r test` (18 files, 151 tests; P1, P2, P6 and P11 at 200+ runs each), `pnpm lint` and `pnpm check:licenses` (63 packages) all pass. `packages/core`, `docs/agents/core.md`, LOG entry T1 |
| T2 Node renderer and encoder | OPUS max | done | `pnpm -r typecheck`, `pnpm -r test` (core 151, render 103 including P1 at byte level with 200+ cases, examples 3, agent 9), `pnpm lint` and `pnpm check:licenses` (65 packages) pass. Reference scene `examples/spine/shapes.ts` rendered to MP4 with libx264 and with h264_nvenc (trial passed, no fallback needed; the fallback path is tested with a failing trial and with an unlisted encoder). Golden hashes for frames 0, 75, 150, 299 in `examples/test/golden/spine-shapes.json`, rendered twice byte-identically. `scripts/verify-chunks.ts` on the scene: 1-worker and 2-worker lossless renders decode to the renderer's 300 frames exactly, timestamps within 0.001 ms. `packages/render`, `packages/agent`, `docs/agents/render.md`, LOG entry T2 |
| T3 Text and fonts | OPUS max | done (conductor verified) | Merged `5994c53`. Typecheck, text 85 and examples 6 tests, lint and licenses pass on the conductor's run. Arabic matches headless Chromium (SSIM 0.9915 Naskh line, 0.9877 mixed line, 0.9834 scene crop); P12 at 240 cases per run plus 16,000 in stress runs. Conductor's own render of `examples/spine/type.ts`: 240 frames in 4.6 s (51.7 fps, 1 worker); Arabic joined, right-to-left, mixed line in correct order. Entry: `docs/progress/entries/T3.md` |
| T4 Layout | OPUS xhigh | done (see the row above) | |
| T5 Browser backend and player | OPUS xhigh | done (conductor verified) | Merged `d0fce06`, no conflicts. On the conductor's run in the T5 worktree: typecheck, render 113, player 19, parity 7, text 86 and core 153 tests, lint and licenses pass. SSIM against Node, worst of 60 frames per scene: WebGL 0.99921 to 0.99989 across NVIDIA, Intel and SwiftShader; browser CPU raster byte-identical. Browser MP4 export: 300 of 300 frames, H.264 High 1080p30, Opus audio (Chromium on Linux has no AAC encoder). Worklet bit-identical in a real browser. Entry: `docs/progress/entries/T5.md` |
| T6b Limiter overshoot and worklet test scope | OPUS xhigh | done (conductor verified) | Root cause: the limiter's running-minimum ring buffer held 32 slots for a 32-sample window and needed 33, so gain recovered early. One-line fix. Conductor's checks: the seed passes P9, audio 91 tests pass, 25 fresh-seed runs of the limiter tests pass, and the conductor made the long-rise sanity threshold seed-independent (the seed gave 44 of the 50 required). Reference mix re-recorded: -14.025 LUFS before, -14.026 after. Browser worklet re-run: 0 of 480,000 frames differ from Node. Entry: `docs/progress/entries/T6b.md` |
| T4 Layout | OPUS xhigh | done (conductor verified) | Merged into `build`. Conductor's checks: layout 38, core 159 and examples 25 tests, typecheck, lint and licenses; renders at 16:9 and 9:16 (180 frames each, about 54 fps with 1 worker) with nothing overlapping and the vertical cut clear of the bottom platform zone. A fresh layout solve takes 4.1 to 4.9 ms per frame; cached frames take 0.4 ms. Safe zones: Reels from official figures, TikTok and Shorts from third-party measurements, other rows unverified. Entry: `docs/progress/entries/T4.md` |
| T6 Audio engine | OPUS max | done (conductor verified) | Merged `4a01a46` (conflicts in biome.json, INDEX, errors and examples README resolved by keeping both sides). Full gates on merged `build`: typecheck, 449 tests (core 151, audio 85, render 103, agent 13, text 85, examples 12), lint, licenses. Conductor's own render of `examples/spine/sound.ts`: 48 kHz stereo AAC, 10.0 s; ffmpeg ebur128 measures -14.1 LUFS and -0.9 dBFS peak, against Omni's -14.0 LUFS and -1.0 dBTP. Mixing at about 10x realtime; worklet bit-identical to offline. Entry: `docs/progress/entries/T6.md` |
| T7 Speech, anchors and captions | OPUS max | done (conductor verified) | Merged `5abf652` (one conflict in `examples/package.json`, both sides kept). Full gates on merged `build`: typecheck, 598 tests (core 153, parity 7, audio 85, render 113, player 19, text 88, speech 100, examples 17, agent 16), lint, licenses, frozen install. Conductor's renders of `examples/spine/narration.ts`, English and Arabic: H.264 1080p30 plus AAC 48 kHz stereo, 12.0 s each, about 73 fps with 1 worker. In the frames, shapes appear on their cue words, the caption highlights the spoken word, and the Arabic version runs right to left (layout, timeline, labels and caption). Cue error against the fake provider: 0 ms. Entry: `docs/progress/entries/T7.md` |
| T7a Interim voice bridge and provider-module hook | OPUS xhigh | done (conductor verified; the real-voice check is blocked on the owner's key file) | Merged into `build`, no conflicts. Conductor's checks: typecheck; speech 110 tests (1 skipped without a module); agent 17; examples 25; lint. The contract suite against the bridge in mock mode (`OMNI_PROVIDER_CONTRACT_MODULE=module:<bridge>/src/index.ts`, `VOICE_BRIDGE_MOCK=1`) passes 5 of 5, and the bridge's own 21 tests pass. The vendor-name scan of the public repo is empty. The bridge is a local repo with no remote; its key comes from the environment or `~/.config/omni/voice-bridge.env` and is masked in errors. Entry: `docs/progress/entries/T7a.md` |
| T7b Real-voice verification | OPUS xhigh | waits on the owner's key file; then `node scripts/real-check.ts` in the bridge (about $0.003) | |
| T1b Static evaluation caching | OPUS xhigh | ready | |
| T18 Declarative scenes and expressions | OPUS max | done (conductor verified) | Merged into `build` with no conflicts. Full gates on merged `build`: typecheck, 721 tests across 11 packages, lint, licenses, vendor scan. JSON versions of the shapes and layout scenes match the TS golden hashes on every frame. On a scene I broke on purpose, `omni scene check` returned 2 problems at once, each with its JSON path, code and fix hint, including "Did you mean opacity?". Fuzzing caught one sandbox hole (`prop('constructor')`), since fixed. Entry: `docs/progress/entries/T18.md` |
| T9 Vector, effects, masks, raw draw node | started on SONNET xhigh, moving to OPUS xhigh (owner D8) | handover: the Sonnet run was stopped at a checkpoint; an Opus run assesses and finishes it in `omni-worktrees/t9-vector` | |
| T20 Model adapters | SONNET xhigh | done (conductor assessed) | Merged into `build`. Full gates on merged `build`: typecheck, 1,034 tests across 12 packages (7 skipped), lint, licenses, vendor scan. `@omni/llm` alone: 313 tests, 11 provider configurations through one 24-check contract suite against local mocks; no real calls (blocked on owner credentials). Conductor read the provider pipeline, Workers AI provider, redactor, chat-completions handler and translator, and checked prices and wire fields against the vendors' docs (see LOG). Entry: `docs/progress/entries/T20.md` |
| T21 Live runtime, Omni engine | OPUS xhigh (owner D8) | in progress (worktree `omni-worktrees/t21-live`) | |
| T7, T8, T10 to T27 | see tasks.md | T8 ready; the rest not started | |
| T28 Neurawaves developer keys | OPUS xhigh | done (conductor verified) | Neurawaves repo, branch `dev-keys`, commit `b821704`: `npm test` 760 of 760, `npm run check` ok, owner's untracked files untouched. ADR-0030, `docs/contracts/developer-api.md`. Not deployed. |
| T28b Bill early-closed speech streams | OPUS xhigh | done (conductor verified) | Commit `7741b88` on `dev-keys`: `npm test` 767 of 767, `npm run check` ok. A call the provider accepted is charged in full even if the client closes early (ADR-0031). Not deployed. |
| T29 to T35 | see tasks.md | not started | |

## Blocked on the owner
- Put the voice key where the interim bridge can read it, without anyone printing it: `~/.config/omni/voice-bridge.env` holding one line `VOICE_BRIDGE_KEY=...` with mode 600 (T7a, T7b).
- Review the default spoken-text guard word lists in `packages/speech` (English, French, Arabic); they are a floor, not a classifier.
- Review the safe-zone rows in `packages/layout` marked measured (TikTok, Shorts) or unverified (1:1, 4:5, 16:9 platform rows).
- Cloudflare AI Gateway credits for Ember.
- Approval to deploy the Neurawaves developer keys (T28) and the studio (T22, T23).
- X, LinkedIn and Bluesky apps with OAuth credentials; the Tavily key as a secret.
- TikTok and YouTube audits, and Reddit API access.
- Devpost registration, and the Kiro credit form (due Dec 1).

## Measurements
(Render speed, memory, parity SSIM, cue error and eval pass rates go here as they are measured.)
- T1 evaluate: a 201-node scene with expressions, springs and gradients takes 3.0 ms per frame after a 4.7 ms prepare (Node 26.8, i7-10750H, 164 draw ops per frame).
- T2 render of the reference scene `examples/spine/shapes.ts` (300 frames, 1920x1080, 30 fps; Node 26.8.1, CanvasKit 0.42.0 full, ffmpeg n9.0.1, i7-10750H), wall time including startup, encoding and joining, ranges over 2 to 3 runs:

  | encoder | workers | ms per frame | fps | draw p50 / p95 ms | peak RSS node | peak RSS ffmpeg (sum) |
  |---|---|---|---|---|---|---|
  | libx264 | 1 | 31.6 to 34.4 | 29.0 to 31.7 | 25.7 to 27.6 / 45 | 289 to 300 MB | 468 to 484 MB |
  | libx264 | 2 | 23.7 to 25.4 | 39.4 to 42.2 | 32.8 to 34.0 / 56 to 58 | 505 to 529 MB | 768 to 865 MB |
  | h264_nvenc | 1 | 32.9 | 30.4 | 25.3 / 28.4 | 316 MB | 361 MB |
  | h264_nvenc | 2 | 22.8 | 43.8 | 29.1 / 38.2 | 529 MB | 716 MB |

- T2 CanvasKit full build: 8,242,911-byte WASM, 38 ms to load in the main thread, about 55 ms per worker when two load at once.
- T2 per-frame cost at frame 200 of the scene: evaluate 5.9 to 7.1 ms (357 ops; 1.1 ms without the static 312-dot field), the resampled 560x560 image 20.7 ms; the backdrop (gradient 73 ms, glow 33 ms, dots) is drawn once and then copied from an opaque cached layer in 1.0 ms (a translucent 1080p blit takes 6.4 ms).
