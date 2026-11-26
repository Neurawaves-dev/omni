# Showreel

About two minutes on Omni as one engine for offline and live motion. The reel is one Omni composition: the gallery pieces and the live episode ([examples/live-agent](../live-agent/README.md)) are nested scenes (`nest`), shifted to the moment shown, so every frame is drawn, not filmed. The live excerpts play the episode's own recorded voice and the viewer's question.

Running order: a cold open over flashes of the gallery; the title; offline (a scene's code typed out beside two gallery pieces, and what comes built in); a montage of five pieces; live (the ACP command and the agent's first tool call beside the episode); two excerpts of the episode, the second one connected story (the tutor explaining, the viewer cutting in, the question as it is transcribed, the display changing to the answer); what happened after, in numbers; how live is live, as a chart of how many times faster than speech each model writes; bring your own model; the close.

Every number is read from a file: the take's log through `FACTS` in `../live-agent/film.ts`, and the benchmark in `data/bench.json` (`../live-agent/bench.ts`, 2026-11-18, over ACP through one harness at the default effort). The viewer excerpt cuts the agent's re-planning wait when it is longer than 1.5 s (4.5 s in take 11), with a label on screen. Both excerpts start and end on sentence boundaries of the take (`FACTS.sentences`), and a chip in the corner says how far into the episode each one is.

```sh
SHOWREEL_VOICE_MODULE=module:<provider module> node examples/showreel/narrate.ts
pnpm omni render examples/showreel/showreel.ts -o out/showreel/omni-showreel.mp4 --workers 2
```

Narration: the owner's designed presenter voice on the expressive model (USD 0.03 for the eight lines). Each line's WAV and its word timings are committed in `data/narration/`, so the reel renders from the repository.
