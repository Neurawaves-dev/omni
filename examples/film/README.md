# Demo film

The three-minute demo (under 3:00). One Omni composition cut from other Omni compositions, so every frame is drawn by Omni and nothing is a video file:

- the showreel ([examples/showreel](../showreel/README.md)), nested once and played through a time-remap curve, so the parts this film uses play in this film's order;
- scenes of the earlier demo ([examples/demo](../demo/README.md)), drawn over footage captured from the real studio, the agent's terminal loop and two real hosted lessons, each with its own narration;
- a short scene of how Kiro was used (`kiroScene` in [examples/demo/scenes/s7-kiro.ts](../demo/scenes/s7-kiro.ts)): the spec, steering, hook and power files are read from the repository when the scene loads, so what is on screen is what is in `.kiro/` and `kiro/power-omni/`, and its hook strip prints the real output of `omni check`.

Running order: the cold open and title; the problem; offline (code in, frames out); the agent's check, fix and look loop; how Kiro was used; the studio and its themes; live (the agent's first tool call); then the live episode as one connected story: the tutor explains (episode 0:06), a narrator line bridges a minute ahead (1:05), the tutor is heard explaining the hardware, a viewer cuts in and stops it mid-word, the question appears as it is transcribed, and the display changes to the answer (1:20); what happened after, in numbers; hosted lessons in English and Arabic side by side; how live is live; bring your own model; the close. A chip in the corner names the episode time of every excerpt, so each jump is stated. Each excerpt starts and ends on a sentence boundary of the take (`FACTS.sentences`).

One cut is not in real time: inside the viewer excerpt, 4.5 s of the agent re-planning (take 11) are removed (the showreel makes the cut, and this film plays the whole excerpt as is). A label says so on screen, and the episode has the gap in full. The on-screen numbers come from the take's log and the benchmark, as in the showreel.

```sh
FILM_VOICE_MODULE=module:<provider module> node examples/film/narrate.ts   # the film's own lines (hosted lessons, Kiro)
pnpm omni render examples/film/film.ts -o out/film/omni-demo.mp4 --workers 2
node examples/film/captions.ts -o out/film/omni-demo.srt
```

Narration: the owner's designed presenter voice on the expressive model, the same voice as the earlier demo and the showreel. Its narration WAVs are committed beside their timings (`data/narration/` here, in `../showreel/` and in `../demo/`), and so is the live take it excerpts (`../live-agent/take/`). The earlier demo's footage frames (`out/demo/footage/`) are not committed, so the four footage scenes need a capture first (`examples/demo/capture`).
