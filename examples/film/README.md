# Demo film

The three-minute demo (2:55). One Omni composition cut from other Omni compositions, so every frame is drawn by Omni and nothing is a video file:

- the showreel ([examples/showreel](../showreel/README.md)), nested once and played through a time-remap curve, so the parts this film uses play in this film's order;
- four scenes of the earlier demo ([examples/demo](../demo/README.md)), drawn over footage captured from the real studio, the agent's terminal loop and two real hosted lessons, each with its own narration;
- one more excerpt of the live episode ([examples/live-agent](../live-agent/README.md)), where the agent draws a chain of arrows and pushes the camera in.

Running order: the cold open and title; the problem; offline (code in, frames out); a montage; the agent's check, fix and look loop; the studio and its themes; live (the agent's first tool call); three excerpts of the live episode, the third with the viewer's interruption; what happened after; hosted lessons in English and Arabic side by side; how live is live; bring your own model; the close.

One cut is not in real time: inside the viewer excerpt, 4.5 s of the agent re-planning are removed (take 11) (the showreel makes the cut, and this film plays it as is). A label says so on screen, and the episode has the gap in full. The on-screen numbers come from the take's log and the benchmark, as in the showreel.

```sh
FILM_VOICE_MODULE=module:<provider module> node examples/film/narrate.ts   # the one new line
pnpm omni render examples/film/film.ts -o out/film/omni-demo.mp4 --workers 2
node examples/film/captions.ts -o out/film/omni-demo.srt
```

Narration: the owner's designed presenter voice on the expressive model, the same voice as the earlier demo and the showreel. Its narration WAVs are committed beside their timings (`data/narration/` here, in `../showreel/` and in `../demo/`), and so is the live take it excerpts (`../live-agent/take/`). The earlier demo's footage frames (`out/demo/footage/`) are not committed, so the four footage scenes need a capture first (`examples/demo/capture`).
