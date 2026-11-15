# T7b, 2026-11-15 (Opus 5.5, xhigh): real-voice verification through the interim bridge

Branch `task/t7b-voice`, worktree `/home/hassenhamdi/.kiro/crew/workspace/omni-worktrees/t7b-voice`. Real calls went only through the private bridge (`/home/hassenhamdi/.kiro/crew/workspace/omni-voice-bridge`, branch `main`), loaded as `module:<bridge>/src/index.ts` with `loadProvider`, the same path as `--provider module:`. Neurawaves voices: the English and Arabic house voices, standard model, MP3 44.1 kHz at 64 kb/s (the default).

## Outcome
- Cue error against an onset clock on the decoded audio (third clock), words after a pause, through `narrate` on the recorded fixtures:
  - **English: p95 53 ms over 40 words, p95 61 ms over 16 cues.** Before the MP3 fix below, these were 110 and 111 ms. The 50 ms target is missed by 3 to 11 ms. The rest of the error comes from the provider's 80 ms timing grid.
  - **Arabic: p50 29 ms over 28 words, but p95 1669 ms.** 6 words are off by 0.47 to 1.86 s, and each comes after a digit or a sentence end. The other 22 words have p50 25 ms and p95 55 ms. Over the 16 cues, p50 is 27 ms and p95 is 966 ms, with one gross error.
- Spend: **$0.082070** from 42 logged calls: 21 standard speech, 1 expressive speech and 20 transcriptions. The whole cost log, including the conductor's T7a check ($0.00281), totals $0.084880, against a $0.50 budget.

## What the real output does (findings)
- **Word timings sit on an 80 ms grid** inside each upstream chunk. The transcription uses the same grid.
- **Alignment snapshots revise earlier words.** A later snapshot of the same chunk changed 79 of 517 words (15%), by up to 2.0 s, and first words often arrive as 0 to 0. The bridge emitted each word's first value. It now emits each chunk's last snapshot once the chunk is complete. Against onsets, the last snapshot was better for 6 of 114 words after a pause and worse for 2.
- **MP3 decoder delay: 2257 samples (51.2 ms at 44.1 kHz).** It is made of three parts:
  - Every recorded MP3 begins with an all-zero frame: a gapless tag frame that the encoder reserved and never filled in, so there is no Xing or Info tag.
  - The rest is a LAME 3.100 stream at 64 kb/s CBR (version string in the frame padding).
  - ffmpeg decodes that as 1152 (the empty frame) + 576 (LAME's encoder delay) + 529 (ffmpeg's decoder delay) samples late.
- **Evidence for the decoder delay:**
  - A local LAME round trip of the recorded PCM measures 1105 samples by cross-correlation.
  - For the same sample count, the recorded stream has exactly one frame more than a local LAME encode.
  - All 18 recorded MP3s decode to 2304 to 3411 samples more than the alignment's `audio_duration`, so always at least 2257.
  - Paired against the PCM recordings of the same corpus, MP3 word starts read 50 ms (English) and 75 ms (Arabic) earlier against onsets. These figures are noisy because generations differ and the grid is 80 ms.
- **The conductor's 80 ms in English** came from that delay. The transcription heard the untrimmed WAV 51 ms late, and both clocks round to 80 ms, so the difference showed up as one grid step (mean signed -60 ms).
- **The conductor's 320 ms Arabic outlier is most likely the transcription.**
  - In Arabic, transcription word starts are off by more than 300 ms for 8 of 31 words against onsets, while the provider is within 100 ms at most of the same words.
  - At "نقطة،" the T7a WAV shows continuous speech from "من" up to 1.27 s, a closure dip at 1.33 to 1.39 s, and the last syllable at 1.41 to 1.53 s. A start at 1.44 s (the provider's 1.12 plus 4 grid steps) would sit on that last syllable.
  - Unverified: the T7a report kept only absolute values, so the side the transcription chose is not known.
- **Numbers and symbols** come back as the written text, split at every character that is not a letter or digit, with symbols dropped:

  | Written | Timed as |
  |---|---|
  | `3.5%` | `3`, `5` |
  | `50 %` | `50` |
  | `10:30` | `10`, `30` |
  | `15/11/2026` | `15`, `11`, `2026` |
  | `$5.99` | `5`, `99` |
  | `1,250` | `1`, `250` |
  | `3/4` | `3`, `4` |
  | `-2°C` | `2`, `C` |
  | `7-3` | `7`, `3` |
  | `2.0 &` | `2`, `0` |
  | `#4` | `4` |
  | `100+` | `100` |
  | `2x`, `15th`, `1st`, `1999` | kept whole |
  | `١٩٩٩` | kept, in Arabic-Indic digits |
  | `٣٫٥٪` | `٣`, `٥` |

  - The voice speaks the spoken forms. The transcription heard "the 15th of November 2026", "three quarters", "minus two degrees Celsius", "seven to three" and "number four". In Arabic it heard "ثلاثة من أربعة".
  - Number tokens often get no duration ("1999" at 0.24 to 0.24, with the next word at 1.12). In Arabic, 23 of 42 words in the number test had no duration.
  - **Arabic digits break later timings.** With "٤" in the scene's Arabic line, "الهندسة" was timed 0.64 s early. A second take was 1.7 s early. With "أربعة" spelled out, the same word was 15 ms off, although "أربعة" itself started 0.48 s early: its start took in the pause before it.
- **Directions** are never timed or spoken: the timings and the transcription show no "[warmly]" or "[whispers]".
  - `[laughing]` is performed, and the transcription hears a laugh there.
  - `[whispers]` and `[whisper]` do not whisper, on the standard model or the expressive one: 50 to 58% of frames stay voiced, the same as plain speech.
  - `[warmly]` had no effect that can be measured.

## Built (public repo)
- `packages/speech/node/ffmpeg-decode.ts`:
  - `mp3Priming(bytes)` reads the first frame, skipping an ID3v2 tag:
    - a Xing, Info or VBRI tag means 0 samples (ffmpeg trims by itself);
    - an all-zero frame means a reserved tag frame, so frame + 576 + 529 samples;
    - anything else is headerless, so 576 + 529 samples.
  - `ffmpegDecoder` drops that many samples, scaled to the output rate, so sample 0 is the provider's time 0. This also fixes the Neurawaves adapter.
- `packages/speech/src/align/align.ts`: in `sanitizeTimes`, a provider word with no duration ends where the next word starts. This keeps `@end` cues, spans and captions off the start of "1999".
- `packages/speech/src/text/numbers.ts`: `asciiDigits` maps the Arabic percent sign ٪ to %, so "٣٫٥٪" reads "ثلاثة فاصلة خمسة بالمئة".
- `packages/speech/test/onsets.ts`: the third clock.
  - `speechEdges` uses a 5 ms level envelope every 1 ms. Frames more than 35 dB under the 98th-percentile level are quiet. Dips under 50 ms are bridged, regions that never reach peak - 20 dB (clicks, breaths) are dropped, and regions closer than 100 ms are merged. It returns sample-accurate onsets and offsets.
  - `pairEdges` pairs expected times with edges one to one and in order, by dynamic programming.
- `packages/speech/test/recorded.ts`:
  - `replayProvider(fixture)` replays the recorded requests, refusing a request whose text differs. With `wordTiming: false` it gives no words and answers `transcribe` with the recorded transcription.
  - `onsetClock` and `cueClock` measure narration words after a pause (or the cues on them) against onsets, and `errorStats` summarizes the errors.
- Fixtures in `packages/speech/test/fixtures/recorded/`: 10 JSON files and 12 MP3s, 1.2 MB in all:
  - the narration scene in English and in the Arabic re-voicing, at speed 1.2;
  - corpora of 16 sentences per language, with a cue on each sentence start;
  - numbers in English and Arabic;
  - four direction takes.
  The audio was copied with `ffmpeg -map_metadata -1 -c:a copy -write_xing 0 -id3v2_version 0` (byte-identical, since there were no tags) and checked to decode identically. Each JSON holds only the request text, format, rate, duration, words and transcription: no voice id, request id, key or vendor field.
- Tests:
  - `node/ffmpeg-decode.test.ts`: headerless, tagged and reserved-frame encodes decode with a lag of at most 1 sample; the priming is right at 24 kHz and through an ID3 tag; the recorded speech starts with the empty frame.
  - `node/recorded.test.ts`: all replays match their requests with an alignment ratio of 1. The English bounds are p95 ≤ 60 ms for words and ≤ 65 ms for cues, with a mean within ±25 ms. Arabic needs p50 ≤ 40 ms and at most 6 gross errors. The test also covers number spelling, the end of "1999", directions, and the transcription fallback (R14.3).
  - `test/onsets.test.ts`: synthetic bursts with a click; pairing; agreement with the fake voice's exact times within 10 ms.
  - Added cases in `align.test.ts` and `normalize.test.ts`.
- Docs: `docs/agents/speech.md` (alignment step 4, the decoder, and a new "Real voices" section) and `packages/speech/README.md`.

## Built (bridge, commits `46aefc3` and `0739cb4`)
- `src/sse.ts`: words come from each chunk's last snapshot. The test replays three recorded streams.
- `scripts/t7b-record.ts`: records each phase through Omni's `narrate` and `loadProvider('module:...')`. It stops sending past $0.45 of T7b spend.
- `scripts/t7b-export.ts`: compacts the raw recordings and writes Omni's fixtures.
- `scripts/t7b-analyze.ts`: compares the three clocks, including PCM, the first-seen times and `--untrimmed`.
- `fixtures/real/`: raw payloads and audio, 7.0 MB. They stay in the bridge.
- README section "Real-voice verification (T7b)".

## Scene check
- `out/t7b/make-real.ts` replays the two narration fixtures and writes the WAV and JSON. `out/t7b/scene.ts` passes them to `narrationScene` from `examples/spine/narration.ts`. Neither file is committed.
- Renders (1 worker):
  - `out/t7b/narration-real.mp4`: 4.87 s to render;
  - `out/t7b/narration-real-ar.mp4`: 4.83 s to render.
  ffprobe shows h264 and aac, 12.000 s each.
- Frame sheets at one frame per second (`out/t7b/narration-real-sheet.png` and `-ar-sheet.png`):
  - In English, the dot, line, triangle and square appear on "point", "line", "triangle" and "square", the captions highlight the spoken word, and the title appears 0.2 s after "square." ends.
  - In Arabic, the shapes and captions run right to left. Because of the digit, the provider timed "الهندسة" 0.64 s early, so its caption highlight leads the voice.
- The real narrations are 6.4 s (English) and 8.0 s (Arabic) long, so the 12 s scene holds its last frame for about 5 s.

## Decisions
- The third clock sees only words after a silence of at least 100 ms. Candidates come from the text: the first word of a request, or a word after sentence or clause punctuation. Candidates are paired to onsets in order, within 2 s, at a cost of 1 for each one left unpaired, so gross errors are counted rather than dropped. Words inside running speech have no clock.
- I did not add correction from the audio, such as snapping word starts that fall in a silence onto the onset. Measured with the same onset clock, it would meet the target by construction. It would also change design section 14, so it is a follow-up.
- Arabic digits are not spelled out automatically. Omni's counting forms (ثلاثة) would be ungrammatical before feminine nouns (ثلاث نقاط), so the docs advise writing numbers as words in Arabic instead.
- The last-snapshot rule delays a chunk's words until the chunk ends. That is harmless for `narrate`, and live mode does not use the bridge.
- The LAME version string stays inside the MP3 frame padding. It is the encoder's name, not the vendor's, and it is not metadata, so `-map_metadata -1` does not touch it.

## Checks (worktree)
- `pnpm -r typecheck`: passes (exit 0).
- `pnpm -r test`: every package passes.
  - `@omni/speech` includes the new replay, decoder and onset tests.
  - `@omni/studio` logs a workerd "code had hung" message but exits 0. That code is not touched here.
- `pnpm lint`: 689 files, no findings.
- `pnpm check:licenses`: 115 packages, all allowed. No new dependency.
- `pnpm check:secrets`: no findings.
- `git grep -n -i <vendor>`: no matches.
- Bridge:
  - `node --test test/*.test.ts`: 45 of 45 pass, including Omni's contract suite against the worktree.
  - `sh scripts/typecheck.sh`: passes.

## Follow-ups
- Audio-informed timing: anchor words after a pause to the onset that follows the matching silence. This would remove the Arabic gross errors at sentence starts and the early half of the grid. It needs a design change and a clock that is independent of the onset detector (for example, hand-labelled onsets).
- Neurawaves' own stream decoder, which the bridge's was ported from, still emits each word's first snapshot value. Port the last-snapshot rule there.
- The browser decode path (live mode, WebCodecs or Mediabunny) should drop the same MP3 priming.
- Arabic numbers: the model-backed translator (T20) and the reference scene's fake translator (which maps 4 to ٤) should write numbers as words in Arabic.
- `docs/agents/speech.md` uses `[whispers]` as its example direction, which these voices ignore. Consider `[laughing]`.
- The bridge's `scripts/real-check.ts` could use the onset clock in place of the transcription.
