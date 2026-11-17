# T7c, 2026-11-17 (Sonnet 5.5, xhigh): cue timing that holds against real voices

Branch `task/t7c-cues`, worktree `/home/hassenhamdi/.kiro/crew/workspace/omni-worktrees/t7c-cues`. Four of the five deliverables are done. Deliverable 5 is BLOCKED (reason below).

## Outcome
Cue error against the onset clock on the recorded Neurawaves fixtures, for words after a pause (target: p95 at most 50 ms). "After" is `narrate(..., { snapToOnsets: { maxShiftMs: 2000 } })`:

| | before | after |
|---|---|---|
| English words (n 40) | p95 53 ms, max 61 | **p95 16 ms**, max 52 |
| English cues (n 16) | p95 61 ms | **p95 19 ms**, max 19 |
| Arabic words, T7b fixtures, digits sent as written (n 28) | p95 1,669 ms, max 1,859, 6 words over 0.3 s | not re-measured: these fixtures were replaced |
| Arabic cues, same fixtures (n 16) | p95 966 ms | not re-measured |
| Arabic words, re-recorded with numbers sent as words (n 41) | p95 617 ms, max 966, 4 words over 0.3 s | **p95 13 ms**, max 20, none over 0.3 s |
| Arabic cues, same (n 28) | p95 771 ms | **p95 18 ms**, max 20 |

- Sending numbers as words alone took Arabic from 6 gross errors in 28 words to 4 in 41 (p95 1,669 to 617 ms). The provider's times still drift around long spelled numbers (for example the word after "ألف وتسعمئة وتسعة وتسعون" starts 0.48 s early), so snapping is what meets the target.
- **The target is met against the clock `snapToOnsets` itself uses, so that figure is true partly by construction.** Cross-check with differently tuned detectors on the same snapped narrations:

  | clock | English words p95 (max) | Arabic words p95 (max) |
  |---|---|---|
  | default (edge 35 dB, window 5 ms) | 16 (52) | 13 (20) |
  | A: edge 30 dB, window 10 ms, speech 25 dB | 17 (53) | 21 (54) |
  | C: edge 25 dB, window 8 ms, speech 15 dB | 35 (55) | 45 (55) |
  | B: edge 40 dB, window 3 ms, gap 150 ms | 75 (160), n 27, same as before snapping | 18 (32) |

  Detectors disagree among themselves by up to about 55 ms on slow-rising word starts, and the strictest one (B) sees fewer onsets, so none of these is ground truth. The tests assert 50 ms on the default clock and 60 ms on A. A hand-labelled clock is the follow-up.
- Words that follow no pause have no onset to read. Against the transcription clock they are unchanged (English) or unchanged at p95 (Arabic, T7b fixtures), so snapping leaves them as the provider timed them. On the T7b fixtures 24 of 194 English words and 24 of 116 Arabic words moved (p50 30 ms and 44 ms; the largest Arabic move is 1,859 ms).
- Fake provider: with snapping on, the narration JSON is identical to the one without (test). The English reference narration is byte-identical. See "Golden hashes" for the one change in the Arabic scene.
- **Real spend: USD 0.029230** (8 calls: 4 speech, 4 transcriptions). `spend.jsonl` had 46 lines and USD 0.084880 before, 54 lines and USD 0.114110 after, against a USD 0.30 budget. Calls went only through the private bridge, only to record the Arabic fixtures below.

## Built
1. **Onset detector in the library** (commit `3593633`). `packages/speech/src/onsets/onsets.ts` (`speechEdges`, `pairEdges`): pure PCM in, times out, no Node module. Exported from `@omni/speech` and `@omni/speech/core`. Its tests moved with it (`onsets.test.ts`), and `test/recorded.ts` imports it from `src`.
2. **`snapToOnsets`** (commit `c267ba7`). `packages/speech/src/narrate/snap.ts`, option `snapToOnsets: { maxShiftMs, toleranceMs? }` on `narrate` (and so on `revoice`). Off by default. The reference narration scene turns it on (`NARRATION_SNAP` in `examples/spine/narration-script.ts`).
   - Per request, the candidates are the first word and the words after sentence or clause punctuation. They are paired with the audio's onsets in order (`pairEdges`, within `maxShiftMs`, skipping costs 1).
   - A paired word whose start differs from its onset by more than `toleranceMs` (default 20 ms, 1 to `maxShiftMs`) moves to the onset. The default sits above the detector's 10 ms agreement with the fake voice's exact times, so exact narration does not change.
   - The move is local, because in the fixtures only the start is wrong and the end is right. A word that moves earlier keeps its end and cuts back the words before it. A word that moves later squeezes the words between its old start and the next word that starts at or after the onset into the space from the onset to that word. Everything else stays.
   - It also snaps transcribed timings (R14.3).
3. **Arabic numbers sent as words** (commit `53e4b94`). `packages/speech/src/text/spoken-ar.ts`: `spokenText(text, lang)` and `spellArabicNumbers`. Integers and decimals in Western, Arabic-Indic and Eastern digits, thousands separators, signs, percent (with or without a space), currency, dates (`15/11/2026`, `2026-11-15`, read day-month-year) and times (`10:30`, read "عشرة وثلاثون"), after an optional one-letter prefix (و ف ب ل ك). Voice directions in brackets are untouched. Not handled and left as written: `2x`, `15th`, `3/4`, `mp3`, invalid dates and times.
   - `planChunks` counts the spoken text against the provider's byte limit, `NarrationRequest.text` is the text sent, and `normalizeToken` runs a token through the same function. A written token and the words spoken for it therefore normalize to the same parts, so alignment maps every spoken word back to its token: `words`, `script`, captions and cue refs keep "٤", "٣٫٥٪", "15/11/2026" (property test, plus narrate and caption tests).
   - Live: `speakUnit` sends `spokenText(unit.speech, lang)` too.
   - Counting forms are used (ثلاثة, not the feminine ثلاث). Write a number as a word in the script where its noun needs the other gender.
   - Fixtures re-recorded for this (`packages/speech/test/fixtures/recorded`): `narration-ar` and `numbers-ar` replaced, `numbers-cues-ar` added (12 sentences with numbers and 16 cues). The T7b digit recordings can no longer replay (the request text differs); their findings stay in T7b's entry. Audio was copied with `-map_metadata -1 -c:a copy -write_xing 0 -id3v2_version 0` and checked to decode identically. No metadata, voice id or vendor name.
4. **One pure MP3 priming function** (this commit). `mp3Priming` and `trimMp3Priming(audio, bytes)` in `packages/audio/src/mp3.ts` (the lowest layer that Node, the player and live may all import; browser code imports no Node module). `ffmpegDecoder` now calls it and still exports `mp3Priming`. `decodeAudioBytes` and `fetchAudioAssets` in `@omni/player` apply it to what `context.decodeAudioData` returns (option `trimPriming`, default true). `audioContextDecoder(context)` in `@omni/live` is the live loader (WAV and PCM in TypeScript, the rest through the context, priming dropped), and `examples/live/page.ts` uses it.
   - Unverified: no browser ran. The browser path assumes Chromium's decoder (ffmpeg) leaves the priming in, as the ffmpeg CLI does. If a browser already trims untagged MP3, pass `trimPriming: false`.
5. **BLOCKED: the bridge's final-timing fix in `packages/speech/node/neurawaves.ts`.**
   - Omni's adapter never sees the alignment snapshots. The bridge reads the vendor's cumulative snapshots (keyed by `chunk_seq`) and keeps each chunk's last one. Neurawaves' own API sends `words` events with the new words only, with no chunk id and no revision (the adapter and its mock agree). Nothing in them says which earlier words a later event revises, so any rule I wrote would be a guess at the wire protocol, and the obvious guess (match repeated words by overlap) fails on the main case, a first word first sent as 0 to 0.
   - The fix belongs in Neurawaves' own stream decoder (the owner's repo, `src/worker/providers/fish-sse.js`). The bridge's `TtsStreamDecoder` in `src/sse.ts` is the reference: keep the latest snapshot of the current chunk and emit its words once, when the next chunk starts or the stream ends. Its test replays three recorded streams.
   - The effect is small and `snapToOnsets` now covers it: in T7b the last snapshot was better for 6 of 114 words after a pause and worse for 2. `docs/agents/speech.md` says what the adapter relays.

## Golden hashes
- Only `spine-narration-ar`'s mix hash changed (`audio.blake3` cd83a7e8... to aeeb8a74..., true peak -2.886 to -2.877 dBTP). The fake voice seeds its noise with the request text, and the Arabic reference script's request now reads "أربعة" where it read "٤". Word times, cues and every frame hash are unchanged, and the English hashes are unchanged. `examples/spine/assets/narration-ar.json` and `.wav` were regenerated for the same reason (the request text and id differ, the words and cues are identical).

## Decisions
- `maxShiftMs` is the farthest an onset may be for a word to move. I read "disagree by more than a bound" as `toleranceMs` and added it as an optional second field. Real voices want `maxShiftMs: 2000`: the Arabic gross errors are 0.5 to 1.9 s.
- The local move beats a piecewise-linear warp through all anchors. The warp pushed correct words of the previous sentence off by up to 0.33 s in a synthetic test, and the fixtures show errors confined to the word after the pause.
- `numbers-ar`'s transcription comes back with digits again (the transcriber writes "1999", "3.5%"). Normalization spells both sides the same way, so the transcription fallback still matches.
- The priming function is in `@omni/audio`, not `@omni/speech/core`, so `@omni/player` need not depend on `speech` (a higher layer).
- `snapToOnsets` and `spokenText` are exported from `@omni/speech/core`, so live can use them.

## Shared files changed (for the merge)
`@omni/audio` index (new exports `mp3Priming`, `trimMp3Priming` and the delays), `@omni/live` index (`audioContextDecoder`) and `packages/live/src/engine/speak.ts`, `docs/agents/speech.md`, `player.md` and `live.md`, `examples/spine/narration-script.ts`, `examples/live/page.ts`, the narration-ar assets and `examples/test/golden/spine-narration.json`.

## Checks (worktree, exit status)
| command | exit | result |
|---|---|---|
| `pnpm -r typecheck` | 0 | all packages |
| `pnpm -F @omni/speech test` | 0 | 22 files, 150 passed, 1 skipped |
| `pnpm -F @omni/player test` | 0 | 3 files, 25 passed |
| `pnpm -F @omni/live test` | 0 | 12 files, 54 passed |
| `pnpm -F @omni/examples test` | 0 | 8 files, 41 passed |
| `pnpm -F @omni/audio test` | 0 | 14 files, 96 passed (run at step 4) |
| `pnpm lint` | 0 | 739 files, no findings |
| `git grep -n -i -E "fish ?audio\|api\.fish\|fish\.audio" -- . ':!pnpm-lock.yaml'` | 1 | no matches (git grep exits 1 when nothing matches) |

No new dependency. No wall clock or unseeded randomness in the new code.

## Follow-ups
- A hand-labelled onset clock, independent of the detector, to replace the cross-check above.
- `omni voice` and `omni captions` flags for `snapToOnsets` (the option exists on `narrate`, the CLI does not pass it yet).
- Port the last-snapshot rule into Neurawaves' own stream decoder (deliverable 5).
- Verify the browser MP3 path in Firefox and Safari, and with a real headless browser.
- Arabic numerals agree in gender with the counted noun (ثلاث نقاط). Needs a model-backed pass, T20's translator, or a hint in the script.
- Words inside running speech after a number still drift (provider times around long spelled numbers). A forced-alignment pass would fix them; the onset clock cannot see them.
