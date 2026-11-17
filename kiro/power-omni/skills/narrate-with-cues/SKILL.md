---
name: narrate-with-cues
description: Add narration to an Omni scene so each visual lands on the spoken word, with cue scripts, a voice track and captions. Use when asked for voiceover, narration, captions or sync to speech.
---

# Narrate with cues

Narration is plain text with cues in braces. A cue fires at the word it sits before, so a visual appears on the word.

```text
Every shape starts from a {show dot}point.{pause 0.3} Three make a {show tri}triangle.
```

## Steps
1. Write the script. Put `{verb target}` where the visual should land: `{show tri}`, `{mark proof}`. `@end`, `+0.2s` and `~` adjust the time; `{pause 0.4}` is silence. Full syntax: `omni docs speech`.
2. Make the voice with the offline provider first: `omni voice script.txt -o assets/vo.wav --provider fake`. It is free and gives word timings, so cues can be tested.
3. In the scene, read the timings with `narrate(...)` or `loadNarration('assets/vo.json')` from `@omni/speech/node`, then anchor visuals to `cueAnchor(n, 'show', 'dot')` and add a `voiceClip`. Scenes never call a voice provider at render time.
4. Captions: `omni captions assets/vo.json -o assets/cc.srt` (from the voice step's timings), or the `captions` node in the scene.
5. Check with the `render-and-check` skill. A still at a cue's time should show its visual.

## The paid voice
`omni_voice` and `omni voice --provider neurawaves` call a paid API and read `NEURAWAVES_API_KEY` from the environment. Never print or copy the key. The tool needs `confirm: true` on every call (even with the fake provider): say what it will do and what it costs, wait for the person's yes, then confirm. `omni voice` prints an estimate and stops above USD 0.50 unless `--yes`.

## Rules
- Cues fire in script order, once each, inside the clip. A cue in the middle of a word counts as before it.
- Spoken text passes a content word-list guard; a refused script says which line.
- English, French and Arabic are normalized for alignment. Write numbers as you want them said.

Details: `omni docs speech`, `omni docs audio`, `omni docs pipeline`.
