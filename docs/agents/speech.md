# @omni/speech

Narration whose cues fire on spoken words: cue scripts, alignment of narration to the words a voice provider timed, cue anchors, the Neurawaves adapter, a fake provider and provider modules, re-voicing, captions and the spoken-text guard. Errors: [errors.md](errors.md#speech-omnispeech). Anchors: [core.md](core.md). Voice clips: [audio.md](audio.md). Captions draw with [text.md](text.md).

## Quick start
```ts
import { at, composition, ellipse, spring } from '@omni/core';
import { audioGraph, bus } from '@omni/audio';
import { captions, cueAnchor, fakeProvider, narrate, narrationAnchors, voiceClip } from '@omni/speech';
const n = await narrate('Every shape starts from a {show dot}point.', { provider: fakeProvider(), lang: 'en' });
export default composition({ id: 'x', width: 1920, height: 1080, fps: 30, duration: 4,
  anchors: narrationAnchors(n, { start: 0.5 }),                     // word-<i>, cue-<i>, markers by name
  audio: audioGraph({ nodes: [voiceClip(n, { id: 'vo', asset: 'vo', start: 0.5 }), bus({ id: 'out', inputs: ['vo'] })], output: 'out' }),
  assets: { vo: { kind: 'audio', src: 'vo.wav' } },                  // writeNarration(n, 'vo.wav') or `omni voice`
  children: [ellipse({ width: 40, height: 40, fill: '#fff', scale: spring(0, 1, { start: at(cueAnchor(n, 'show', 'dot')), duration: 0.4 }) }),
    captions({ id: 'cc', narration: n, x: 960, y: 1010 })] });
```
For real voices, run `omni voice script.txt -o assets/vo.wav` (Neurawaves, key in `NEURAWAVES_API_KEY`) and read the timings with `loadNarration('assets/vo.json')` from `@omni/speech/node`: scenes never call a provider at render time.

## Cue scripts
Narration is plain text. Everything else:

| syntax | meaning |
|---|---|
| `{verb target args...}` | a cue, for example `{show tri}`, `{write eq.area}`, `{label tri "Right angle"}` |
| `{... @end}` | fire at the end of the previous word instead of the start of the next |
| `{... +0.2s}`, `{... -150ms}` | an offset (a unit is required; `+0.2` is an error) |
| `{... ~}` | a span: the cue lasts until the next cue or marker (its anchor's `end`) |
| `{mark name}` | a marker anchor (kind `marker`), resolved like a cue; modifiers allowed |
| `{pause 0.4}` | silence: `0.4`, `0.4s` or `400ms`, from 0.001 to 60 s |
| `[whispers]` | a voice direction: sent inline to providers that support it (Neurawaves), stripped otherwise |
| `@host:` | a speaker turn, only at the start of a line; each speaker gets `voices[host]` |
| `\{ \} \[ \] \@ \\` | literal characters; inside quotes `\"` and `\\` |

- Items in a cue are separated by spaces; quote an argument with spaces, braces, a leading `@`, `~` or a sign (`"-20"`). `pause` and `mark` are reserved verbs. Cues, directions and quotes close on their line.
- Where a cue fires: at the start of the first word whose letters end after it. A cue inside a word counts as before it (`tri{x}angle`), one between a word and its punctuation as after it (`line{x @end}.` fires at the end of "line."). No word after a cue: the end of the audio. No word before an `@end` cue: 0.
- Times are clamped into the audio and never decrease in script order, so cues fire in order, once each, inside their clip (properties P3, P4). `firedBetween(cues, a, b)` gives the cues in `[a, b)`.

```text
@host: [warmly] Every shape starts from a {show dot}point.{pause 0.3}
Three make a {show tri ~}triangle, {glow tri @end +0.2s}then {mark proof}four make a square.
@guest: Price: \{free\}, mail me at hi@example.com.
```
- `parseScript(text)` returns the AST or throws the first error with all of them in `details.issues`; `tryParseScript` returns `{ ok, script, errors }`. Errors carry `path: script:<line>:<column>` and an excerpt with a caret. The parser never throws anything else (P15).
- `printScript(ast)` is canonical and lossless: `parseScript(printScript(ast))` equals the AST (P15). Cue items get single spaces and modifiers come last (`@end`, offset, `~`); offsets print in seconds. `stripLocs` drops source ranges before comparing.
- AST nodes: `text {value}`, `cue {verb, args, edge, offset, span}`, `pause {seconds}`, `mark {name, edge, offset, span}`, `direction {value}`, `turn {speaker}`, each with `loc` when parsed. `planScript(ast)` gives the words, the segments between pauses and turns, and each cue's next and previous word.

## Narration
`narrate(script, { provider, lang, voice, voices, speed, model, wordTiming, decoder, minMatch, guard, snapToOnsets })`:
1. Parse, plan and check every spoken text and direction with the guard; nothing is sent if one is blocked.
2. One request per segment (split under the provider's byte limit after a sentence, else a clause). Pauses become silence; each turn uses its speaker's voice. For Arabic (`lang: 'ar'`) the text sent has its numbers written as words (`spokenText`: "٤" is "أربعة", "٣٫٥٪" is "ثلاثة فاصلة خمسة بالمئة", "15/11/2026" is "خمسة عشر نوفمبر ألفان وستة وعشرون", "10:30" is "عشرة وثلاثون"; also Western and Eastern digits, thousands, signs and currency; "2x" and "3/4" stay as written); the narration's words, `script` and captions keep the written tokens, and alignment maps the spoken words back to them. The counting form is used (ثلاثة, not ثلاث): write a number as a word in the script where its noun needs the other gender. `requests[].text` is the text sent.
3. Word times come from the provider's `words` events, or from `transcribe` when it gave none (`wordTiming: false` asks for that): R14.3.
4. Alignment: narration words and provider words are normalized (NFKC, lower case, every combining mark removed, Arabic tatweel removed, alef variants, ى and ة folded, مائة = مئة, split at hyphens and apostrophes, numbers to spoken words in the script's language: "42" = "forty-two", "٤" = "أربعة", "71" = "soixante-et-onze", "٣٫٥٪" = "ثلاثة فاصلة خمسة بالمئة"), then aligned with Needleman-Wunsch: equal 0, near (1 edit, 2 for 7+ letters) 0.4, different 1, gap 0.7. A provider word timed with no duration ends where the next one starts. Unmatched words are interpolated. Under `minMatch` (0.5) matched words: `OMNI_SPEECH_ALIGN`.
   With `snapToOnsets: { maxShiftMs, toleranceMs }` (off by default), each request's audio is then searched for onsets (`speechEdges`) and a word that follows a pause (the first of a request, or one after sentence or clause punctuation) moves to its onset when the provider's start is more than `toleranceMs` (20) and at most `maxShiftMs` (1 to 5000) away. A word that moves earlier keeps its end and cuts back the words before it; one that moves later squeezes the words up to the next word that starts after the onset into the space from the onset. Other words stay. A narration that is already right (the fake voice) does not change. Real voices want `maxShiftMs: 2000`.
5. Result: `words` (text, start, end, speaker, source), `cues` and `marks` (id, verb, args, edge, offset, span, word, ref, start, end), `requests` (text, start, duration, timing, id, charged), `alignment`, `duration`, `audio` (mono). `narrationData(result)` is its JSON.

## Anchors and voice clips
- `narrationAnchors(n, { start, prefix })`: `word-<i>` (kind word, ref the word), `cue-<i>` (kind word, end = word end, or the span's end), markers by name. Composition time = `start` + narration time.
- `cueAnchor(n, 'show', 'tri', { occurrence })` gives the id (with a did-you-mean error). `voiceClip(n, { id, asset, start })` is an @omni/audio voice node with `words` and `meta.speech` (script, cues). `voiceAnchors(graph | composition)` turns any voice node's words (and cues) into anchors, ids `<node>.word-<i>`.

## Providers
- Interface: `stream(request)` yields `meta` (`timing: exact|none`, format, mime, sampleRate), `audio` (`seq`, bytes) and `words`, then `done`; `synthesize` collects it; `transcribe({ audio, mime, lang })` gives timed words; optional `voices({ lang, search, limit })` gives `{ id, name, languages, tags, default }`.
- `fakeProvider({ timing, sampleRate, audio, seed, wordText, voices })`: formant speech (@omni/audio oscillators, noise and filters), deterministic bytes, exact word times, numbers reported as spoken words. `timing: 'none'` streams audio only and `transcribe` finds words by energy (starts within 5 ms). `plan(request)` gives the times without audio; `voices()` lists `narrator` and the named voices. It refuses what the API refuses.
- `neurawaves({ apiKey, baseUrl, voice, model, format, speech, maxRetries })` from `@omni/speech/node`: `POST /api/tts` (event stream) and `POST /api/stt` (multipart, timestamps). Key from `NEURAWAVES_API_KEY`, base URL from `NEURAWAVES_BASE_URL` (default `https://neurawaves.dev`). It refuses to run in a browser (R14.6), sends no Origin or cookies, never logs the key, repairs streamed WAV headers, decodes MP3 and Opus with ffmpeg (`ffmpegDecoder`; use `narrateToFile` or pass it as `decoder`), and retries `rate_limited` after Retry-After. Refusals cost nothing; a stream closed early is charged in full by the API; an `error` event costs nothing.
- `ffmpegDecoder` drops an MP3's priming so that sample 0 is the provider's time 0 (`mp3Priming` and `trimMp3Priming` live in @omni/audio and are shared with the browser paths, @omni/player's `decodeAudioBytes` and @omni/live's `audioContextDecoder`): nothing when the first frame has a Xing, Info or VBRI tag (ffmpeg trims then), 1152 + 576 + 529 = 2257 samples behind an all-zero first frame (a tag frame reserved and never filled, as in streamed Neurawaves speech), and 576 + 529 = 1105 samples otherwise (LAME's encoder delay plus ffmpeg's decoder delay).

## Real voices (measured in T7b)
Recorded Neurawaves speech (standard model, MP3 44.1 kHz 64 kb/s) is replayed offline from `packages/speech/test/fixtures/recorded` by `node/recorded.test.ts`.
- Word times sit on an 80 ms grid, and the transcription's do too. The Neurawaves adapter relays `words` events as the API sends them, and the API's own stream decoder keeps the first value of each word, which the upstream alignment later revises (T7b: 15% of words, by up to 2 s; the bridge keeps each chunk's last snapshot instead). `snapToOnsets` corrects the words after a pause.
- Numbers and symbols come back as written, split at every character that is not a letter or digit, symbols dropped: "3.5%" is "3", "5"; "10:30" is "10", "30"; "$5.99" is "5", "99"; "-2°C" is "2", "C"; "&" and "#" vanish; "2x", "15th" and Arabic-Indic digits stay. Normalization makes both sides meet, so every narration word still matches. Spelled-out numbers such as "1999" often get no duration, hence the rule in step 4.
- Directions are never timed or spoken. `[laughing]` is performed; `[whispers]` does not whisper.
- Cue error against onsets in the decoded audio, for words after a pause: English n 40, p50 23, p95 53 ms, mean -15 ms (cues: n 16, p95 61 ms; before the MP3 priming was dropped, p95 110 ms). Arabic n 28, p50 29 ms, but 6 words off by 0.47 to 1.86 s, after a digit or a sentence end. With digits sent as written the Arabic timings were worse (6 of 28 words after a digit or a sentence end off by 0.47 to 1.86 s); sending numbers as words (T7c, re-recorded) leaves 4 of 41 off by 0.47 to 0.97 s, each after a sentence that holds a number (the provider's times drift around long spelled numbers too), which `snapToOnsets` fixes.
- `speechEdges(samples, sampleRate)` (browser-safe, from `@omni/speech` and `@omni/speech/core`) is the onset clock: pure PCM in, `{ onsets, offsets }` in seconds out. It sees only speech that starts after a silence of 100 ms or more; a word inside running speech has no edge. `pairEdges(expected, edges)` pairs expected times with edges, in order.
- With `snapToOnsets: { maxShiftMs: 2000 }` the same recordings give, against that clock: English words p95 16 ms (cues p95 19 ms), Arabic words p95 13 ms (cues p95 13 ms), no word off by more than 0.3 s. Against a second detector (other levels and window) the p95 is 17 and 36 ms for words, within 55 ms for cues. Words that follow no pause are not moved, and a transcription clock sees no change in them.

## Custom providers
- `loadProvider(spec, { voice, log, options, env })` from `@omni/speech/node` takes `fake`, `neurawaves` or `module:<absolute path>`. Without a spec it reads `OMNI_VOICE_PROVIDER`, else uses `neurawaves`. `omni voice` and `omni captions` take the same specs in `--provider`; there a relative module path resolves against the working directory.
- A module default-exports `createProvider(options)`, sync or async, which returns the provider interface above: `{ id, capabilities: { directions, maxTextBytes, speed: { min, max } }, stream, synthesize }`, plus `transcribe`, `listen` and `voices` if it has them. `options` holds `voice`, `log` (prints one status line; the CLI sends it to stderr) and whatever the caller passed as `options`. A TypeScript module runs through Node's type stripping, so it must use erasable syntax only. It does not need to import Omni.
- `listen({ sampleRate, terms, history, signal })` is realtime transcription, for a provider with a streaming model. It returns a `LiveTranscription`: `send(pcm)` takes 16-bit little-endian mono PCM as it is captured (20 to 40 ms per call), `on(listener)` gets `speech_start`, `draft`, `user_turn_taken`, `eager_end_of_turn`, `turn_resumed` and `committed`, `nextTurn()` resolves with the next committed user turn (`text`, `words`, `reason`, `audioStart`, `audioEnd`, in seconds of the audio sent), `finalize()` commits the open turn, `agentSpeaking(true | false)` says whether your agent is talking, and `close()` ends the session. The provider decides where a turn ends. `examples/live-agent` uses it for the viewer's question and falls back to one `transcribe` call without it.
- Omni checks the shape the module returns (`OMNI_SPEECH_BAD_PROVIDER`, with `details.problems`). It also converts the module's errors: an error with a known `code` such as `OMNI_SPEECH_REFUSED` keeps that code, its `hint` and its `details`; any other error becomes `OMNI_SPEECH_STREAM_FAILED` with `details.kind: 'module'`. A module runs with the full rights of the process, so load only code you trust.
- `runProviderContract(provider, { text, lang, voice, model, decoder, plain, transcribe, minMatch })` returns `{ ok, checks, failures }` and never throws for a provider's failure, so it fits any test runner. It checks the shape; the stream events (one `meta` first, audio `seq` from 0 without gaps, `words` only with exact timing, one `done` last); synthesis (the audio decodes); word timings (inside the audio, starts never decrease, at least 80% of the sentence matched); `wordTiming: false` (timing `none`, no words); `transcribe` and `voices` when present; and refusals of empty text, text over `maxTextBytes` and an out-of-range speed with `OMNI_SPEECH_REFUSED` or `OMNI_SPEECH_BAD_OPTIONS`, before any audio. Against a paid provider it makes three short speech requests and one transcription.
- `OMNI_PROVIDER_CONTRACT_MODULE=module:/path/to/index.ts pnpm -F @omni/speech test` also runs the contract on that module, in English, French and Arabic.

## Re-voicing
`revoice(script, { translator, from, to, provider, voice, speed })` translates, checks that every `{...}` token and turn survived in order (`OMNI_SPEECH_REVOICE_CUES` otherwise, before any request), then narrates again: cue ids, verbs, targets and modifiers stay; only times change (P5). Without a translator it re-voices with another voice or speed. `fakeTranslator(map)` maps words through a dictionary (exact token, then lower case; "" drops a word) for tests; `modelTranslator` from `@omni/llm/speech` asks a model, with one repair request, and is documented in [llm.md](llm.md#re-voicing-translator).

## Captions
- `buildCaptions(words, { format, maxChars, maxLines, minDuration, maxDuration, linger, lang })`: at most 2 lines of 42 graphemes (16:9) or 32 (9:16, 1:1, 4:5), split by dynamic programming (after sentences, then clauses, at long silences, balanced lines); shown 0.8 to 6 s, never overlapping (P8). Right-to-left from `lang` or the first letter.
- `toSrt`, `toVtt(c, { words })`, `toAss(c, { words, font, size, color, highlight })`: with `words`, VTT gets timestamp tags and ASS `\k` karaoke. Right-to-left lines start with U+200F.
- `captions({ narration, prefix, mode, font, size, fill, highlight, background, ... })` is a `captions` node drawn by @omni/text: `mode` plain, highlight (the current word) or karaoke; a rounded box behind; `caption` and `word` are keyframed on `word-<i>` anchors.

## The guard
`guardText(text, { extra, allow })` and `assertSpeakable` (`OMNI_SPEECH_BLOCKED_TEXT`): small English, French and Arabic lists of explicit sexual terms and slurs, always blocked, and sexual words blocked within 6 words of a word for a child. Whole-word matching after normalization, plus repeated letters, digits for letters and Arabic prefixes. It is a floor, not a classifier: it misses rephrased content and can block a harmless sentence.

## Files and the CLI
- `writeNarration(result, 'vo.wav')` writes the WAV (16-bit, seeded dither) and `vo.json` (the JSON with the WAV's SHA-256); `loadNarration('vo.json')`; `narrateToFile(script, 'vo.wav', options)`.
- `omni voice <script.txt> -o <file.wav> [--provider neurawaves|fake|module:<path>] [--voice] [--lang] [--speed] [--model] [--no-word-timing] [--json]`; `omni captions <script.txt|narration.json> -o <file.srt|.vtt|.ass> [--format] [--karaoke]`. `OMNI_VOICE_PROVIDER` sets the default provider.

## Measurements (i7-10750H, Node 26.8)
- Reference scene `examples/spine/narration.ts` (English, 11.1 s of narration): narrating both languages with the fake provider takes about 0.2 s; every cue's error against the fake's word starts is 0 ms; in the final mix each word's sound starts within 1 ms of its anchor.
- Rendering it to MP4 (libx264, 1 worker): 6.3 s for 360 frames (17.4 ms per frame), peak 268 MB node; the Arabic version 5.3 s.
- The fake voice synthesizes at about 125x realtime (24 kHz); a 1 MB cue script parses in about 70 ms; aligning a 400-word request takes 13 ms for natural text and about 120 ms when every word is distinct.

## Limits
- `@omni/speech` registers the `captions` node and loads `@omni/text`. `@omni/speech/core` is the browser-safe half without them: cue scripts, tokens, normalization, alignment, cue resolution, onsets and snapping, Arabic number spelling, the guard, the provider types and event-stream helpers, and the fake provider (live mode uses it).
- Words are split at whitespace: scripts without spaces (Chinese, Japanese, Thai) make one long word per run of text.
- A captions node fades its box and its text separately when its opacity is below 1.
