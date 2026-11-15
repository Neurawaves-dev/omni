# T7a, 2026-11-15 (Opus 5.5, xhigh): the provider-module hook and the interim voice bridge

Branch `task/t7a-bridge`, worktree `/home/hassenhamdi/.kiro/crew/workspace/omni-worktrees/t7a-bridge`. Private bridge: `/home/hassenhamdi/.kiro/crew/workspace/omni-voice-bridge` (its own git repo, branch `main`, no remote, never pushed).

## Built (public repo, provider-neutral)
- `@omni/speech/node`:
  - `loadProvider(spec, { voice, log, options, env })` (`node/provider-module.ts`) takes `fake`, `neurawaves` or `module:<absolute path>`. Without a spec it reads `OMNI_VOICE_PROVIDER`, else uses `neurawaves`. Also `parseProviderSpec`, `absoluteProviderSpec`, `providerProblems` and `moduleError`.
  - A module default-exports `createProvider(options)`, sync or async. Omni imports it with a dynamic `import()` (Node type stripping for `.ts`), passes `voice`, `log` and the caller's `options`, checks the returned shape and freezes its capabilities. Module errors that carry a known `OMNI_SPEECH_*` `code` become OmniErrors with that code and the module's hint and details; any other error becomes `OMNI_SPEECH_STREAM_FAILED` with `details.kind: 'module'`. Aborts pass through unchanged.
  - `runProviderContract(provider, options)` (`node/contract.ts`) runs eight checks and returns `{ ok, checks, failures }` without throwing, so it works under Vitest, node:test or a script: shape, stream events, synthesize, word timings, no word timing, transcribe, voices, errors.
- The provider interface gains an optional `voices(query)` (`VoiceInfo`, `VoiceQuery` in `src/provider/types.ts`). The fake implements it.
- New error code `OMNI_SPEECH_BAD_PROVIDER`, documented in `docs/agents/errors.md`.
- `omni voice` and `omni captions` (`packages/agent/src/speech-commands.ts`) take `--provider module:<path>`. A relative path resolves against the working directory. `OMNI_VOICE_PROVIDER` sets the default, and an invalid value exits 1 with a message that names the variable. A module's `log` lines go to stderr.
- Tests:
  - `node/provider-module.test.ts`, with fixture modules in `packages/speech/test/provider-modules/`: a standalone provider that imports nothing from Omni, a broken one and one that exports something other than a function.
  - `node/contract.test.ts`, run against the fake (en, fr, ar, and with timing `none`), the standalone module, deliberate mutants, and any module named by `OMNI_PROVIDER_CONTRACT_MODULE`.
  - In `packages/agent`: a CLI test that uses `test/fixtures/voice-module.ts`.
- Docs: a "Custom providers" section in `docs/agents/speech.md`, plus updates to `packages/speech/README.md` and `packages/agent/README.md`.

## Built (private bridge)
- `src/index.ts` default-exports `createProvider(options)`:
  - Speech streams over the vendor's timestamps route, with word timings from cumulative alignment snapshots, or over the plain route with `wordTiming: false`.
  - Transcription returns word times, using the ported transcript normalization.
  - The voice list defaults to the Neurawaves featured catalog. `voiceList: 'library'` uses the vendor's free list instead, which the bridge filters.
- Ported from the Neurawaves files the brief named: the request bodies and headers, the stream decoder, retries (429 and 5xx once, before any byte arrives), failure classes, transcript normalization and audio sniffing.
- Pinned headers: `standard` uses `s2.1-pro`, `expressive` uses `drama-3` and transcription uses `transcribe-1-pro`. Each header is asserted when the request is built and again right before every fetch. An unknown product model is refused, with no fallback.
- Requests are checked before anything is sent: text size, speed, model, voice id format and the real-person blocklist (copied from Neurawaves), format and sample rate.
- Key:
  - Read from `VOICE_BRIDGE_KEY`, else loaded from `~/.config/omni/voice-bridge.env` with `process.loadEnvFile`.
  - A key loaded from the file is removed from `process.env` again, so child processes such as ffmpeg do not inherit it.
  - Every error message and detail is masked.
- Cost log: each upstream call appends a line to `spend.jsonl` with the timestamp, reason, call, model, header, route, input bytes or seconds, estimated USD and outcome. A running total for the command prints to stderr after each call. There is no cap.
- Mock mode (`VOICE_BRIDGE_MOCK=1`) is an in-process mock of the vendor routes:
  - It replays `fixtures/streams/*.json` (contract sentences in en, fr and ar) and otherwise generates a stream in the same wire format.
  - It transcribes audio it produced and answers the voice list from a fixture.
  - It refuses unpinned headers, unknown fields and a wrong key.
- `scripts/real-check.ts` runs the real check. `--mock` gives a free dry run.
- 23 node:test tests. They include Omni's contract suite and a real `omni voice --provider module:` child process.

## Decisions
- `createProvider(options)` receives `log` from Omni (the CLI passes stderr), so a module can print costs without writing to `process.stdout`. The bridge is quiet in mock mode unless it gets a log.
- Omni converts module errors instead of requiring modules to import `@omni/core`, so a module can run against any checkout. The bridge copies the provider interface structurally.
- Contract word matching uses `alignWords` at 80% for timed words and 50% for transcribed words. The errors check requires `OMNI_SPEECH_REFUSED` or `OMNI_SPEECH_BAD_OPTIONS` before any audio.
- Default voices are Neurawaves house voices. In the Neurawaves code these are licensed featured voices, which `featured.js` calls "curated". English is "Gentle Reflective Voice", French "Voix Calme et Réfléchie" and Arabic "ليان Layan". All are licensed and none is on the blocklist; a test checks both.
- Prices are dated steps:
  - Standard: $15 per million bytes.
  - Expressive during the promotion: $10 per million bytes plain and $25 with word timings. The $25 is Neurawaves' measurement.
  - From 2026-12-01 08:00 UTC, expressive is $50 per million bytes, the vendor's list price (pricing page read 2026-11-15). With word timings it is an unverified estimate of $65.
  - Transcription costs $0.0001 per started second.
- Reading outside the named files, all read-only:
  - Lines 125 to 150 of `src/worker/featured.js` and lines 185 to 200 of `src/studio/tts.js`, plus a `git grep` for "house voice" over tracked files only, to learn what Neurawaves calls house voices.
  - I did not read `.dev.vars` or `billing.config.mjs`.

## Done when
- Contract suite:
  - Passes for the fake in en, fr and ar, and with timing `none`.
  - Passes for the bridge in mock mode in en, fr and ar, with all eight checks run and none skipped, both from the bridge (`node --test test/contract.test.ts`) and from Omni (`OMNI_PROVIDER_CONTRACT_MODULE=module:.../omni-voice-bridge/src/index.ts VOICE_BRIDGE_MOCK=1`: 5 of 5 tests pass).
- Real check: **BLOCKED**. `test -f ~/.config/omni/voice-bridge.env` is false and `VOICE_BRIDGE_KEY` is unset, so nothing was sent and $0 was spent. With a key, `OMNI_DIR=<omni checkout> node scripts/real-check.ts` in the bridge narrates one en and one ar cue line through `omni voice --provider module:`. It then transcribes each WAV as an independent clock and writes the cue error and cost to `out/real-check/report.json`. The estimate is about $0.003.
- The vendor-name `git grep` from the brief has no matches at all, binary files included. No tracked file in this branch contains the vendor's name in any spelling.
- `pnpm -r typecheck`: passes for 10 projects. `pnpm -F @omni/speech test`: 110 passed and 1 skipped, the env-gated module run. `pnpm -F @omni/agent test`: 17 passed. `pnpm lint`: 407 files, no findings.

## Measurements (i7-10750H, Node 26.8)
- Contract on the fake: 0.33 s for en. On the bridge mock: 0.30 s for all three languages. `omni voice` through the bridge mock as a child process: 0.39 s.
- Mock dry run of the real check: cue error against the speech route's word timings is 0 ms in en and ar. The real run would cost about $0.003: 60 B of English ($0.0009), 74 B of Arabic ($0.0011) and about 9 s of transcription ($0.0009).

## Follow-ups
- T7b: run `scripts/real-check.ts` once the key file exists, then record real streams as bridge fixtures and Omni fixtures with no secrets.
- Add `omni voices` (list a provider's voices), and `voices()` in the Neurawaves adapter once `GET /api/voices` is in its contract.
- Cross-check the bridge's expressive word-timing price after 2026-12-01 against a measured wallet delta.
