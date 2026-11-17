# @omni/speech

Narration whose cues fire on spoken words. Write a cue script, synthesize it with a voice provider, and every `{cue}` becomes a core anchor on the word it sits before, whatever the voice, language or speed. Captions follow the same words.

- Cue scripts: a hand-written parser (positioned `OMNI_SPEECH_*` errors, never a crash), a canonical printer (print then parse gives the same AST), and plans (words, segments between pauses and turns, cues placed between words).
- Alignment: English, French and Arabic normalization (case, punctuation, accents, harakat, tatweel, alef variants, numbers as spoken words in either direction) and Needleman-Wunsch at fixed costs from narration words to the provider's timed words.
- Providers: `stream` (meta, audio and words events), `synthesize`, `transcribe`, and an optional voice list. The Neurawaves adapter (server and CLI only) and a deterministic fake that speaks with formant synthesis and knows every word's exact time, or gives none so transcription has to find them. `loadProvider` picks one by name, or loads a provider module from `module:<absolute path>`, and `runProviderContract` checks any provider against the interface.
- Cue timing against real voices (T7c): `narrate(..., { snapToOnsets: { maxShiftMs } })` moves the start of each word that follows a pause to the sound's onset in the decoded audio (off by default; the fake voice's exact times do not change), and Arabic narration is sent with its numbers written as words (`spokenText`), while words and captions keep the written tokens.
- Re-voicing through an injectable translator, with a validator that refuses any change to the cue tokens.
- Captions: balanced lines (2 at most, 42 characters for 16:9, 32 for 9:16), 0.8 to 6 s each, right to left when the language is; SRT, VTT and ASS files (with karaoke timing), and a `captions` node drawn by `@omni/text` with a word-by-word highlight.
- A spoken-text guard (`OMNI_SPEECH_BLOCKED_TEXT`): small word lists in English, French and Arabic. It is a floor, not a classifier.
- Recorded real speech (`test/fixtures/recorded`, T7b and T7c): Neurawaves requests with their MP3 audio, word timings and transcriptions, replayed with no network in `node/recorded.test.ts`, and an onset clock (`speechEdges` in `src/onsets`, exported from the main entry and from `@omni/speech/core`: pure PCM in, onset and offset times out, browser-safe) that finds where speech starts after a silence in the decoded audio, as a clock independent of the provider and of transcription.

```ts
import { at, composition, ellipse, spring } from '@omni/core';
import { audioGraph, bus } from '@omni/audio';
import { captions, cueAnchor, fakeProvider, narrate, narrationAnchors, voiceClip } from '@omni/speech';
import { narrateToFile, neurawaves } from '@omni/speech/node';

const script = 'Every shape starts from a {show dot}point. {pause 0.3}Two dots draw a {show line}line.';
const n = await narrate(script, { provider: fakeProvider(), lang: 'en' });   // offline and exact
// In Node with a key (NEURAWAVES_API_KEY): writes voice.wav and voice.json.
// await narrateToFile(script, 'assets/voice.wav', { provider: neurawaves({ voice: '<voice id>' }) });

export default composition({
  id: 'explainer', width: 1920, height: 1080, fps: 30, duration: Math.ceil(n.duration + 1),
  anchors: narrationAnchors(n, { start: 0.5 }),                    // word-<i>, cue-<i>, markers
  audio: audioGraph({ nodes: [voiceClip(n, { id: 'vo', asset: 'vo', start: 0.5 }), bus({ id: 'out', inputs: ['vo'] })], output: 'out' }),
  assets: { vo: { kind: 'audio', src: 'assets/voice.wav' } },
  children: [
    ellipse({ id: 'dot', x: 960, y: 500, width: 40, height: 40, fill: '#fff',
      scale: spring(0, 1, { start: at(cueAnchor(n, 'show', 'dot')), duration: 0.4 }) }),
    captions({ id: 'cc', narration: n, x: 960, y: 1010 }),
  ],
});
```

Entry points: `@omni/speech` (browser-safe modules; importing it registers the `captions` node and, through `@omni/text`, the text node, and adds both packages to `@omni/render`'s worker modules for parallel renders) and `@omni/speech/node` (`neurawaves`, `loadProvider`, `runProviderContract`, `ffmpegDecoder`, `narrateToFile`, `writeNarration`, `loadNarration`), and `@omni/speech/neurawaves` (only the `neurawaves` adapter, with no Node module, for Cloudflare Workers; pass `apiKey` and `baseUrl`). CLI: `omni voice <script> -o <wav> [--provider fake|neurawaves|module:<path>]` (default from `OMNI_VOICE_PROVIDER`) and `omni captions <script|json> -o <srt|vtt|ass>`.

Themes: under a theme the `captions` node takes its mode, font, size, weight, colors, box, padding and radius from the theme's caption style, and its type tokens from the theme ([docs/agents/themes.md](../../docs/agents/themes.md)).

Docs: [docs/agents/speech.md](../../docs/agents/speech.md) and [docs/agents/errors.md](../../docs/agents/errors.md#speech-omnispeech).
