# Omni: Devpost write-up

Category: Frankenstein. Omni is open source under Apache-2.0, made by Hassen Hamdi (Neurawaves).

Omni is an engine and a kit for motion graphics, video and audio that coding agents drive from code. The same scene also runs as a live voice lesson, where each visual appears on the spoken word that names it.

## Inspiration

Agents write programs well because they can run a program and read what came out. Video does not work that way. The result is pixels, so an agent either guesses or waits for a person to watch the render.

I also run a voice product, Neurawaves, and I wanted a tutor that draws while it talks. That needs each drawing to fire on a specific word, and a renderer and a live agent are usually two separate programs. Omni puts both on one scene format, so the thing an agent checks as text is the thing the tutor performs.

## What it does

**Rendered mode, called ALIVE.** A scene is code or JSON. Every frame is a pure function of the scene and the time, so a render repeats byte for byte: the layout and vector scenes render to identical frame hashes on 1 and 3 workers. Omni draws the pixels itself and pipes them to an external encoder. It writes H.264, VP9 and AV1 video, GIF, and PNG sequences with alpha.

**Live mode, called SALT.** A voice agent teaches on a canvas. Visuals fire from the words it says, you can interrupt it, and a finished session can be rendered to a video.

**Motion invented live.** The model does not pick from pre-made visuals. Cue verbs let it draw plots whose values tween or keep flowing (a travelling wave), equations, any path, arrows, ripples, charts, counters, cards and labels, and move a camera, while it speaks. Any coding-agent harness that speaks the Agent Client Protocol can drive it: Kiro, OpenCode, Claude Code through its adapter, and others. In the live episode, Claude Haiku 5.5 over ACP has two tools, and on the word "Go" it made a two-and-a-half-minute explainer on noise-cancelling headphones: 67 visuals, none dropped, each within 2 ms of its word at p95. A synthetic viewer interrupted with a spoken question, which streamed to a realtime transcription model as it was spoken; the final text was ready 0.81 s after the question ended, and the answer, with new visuals, started 6.7 s after it; the video cuts 4.5 s of that wait and says so on screen. How live it feels depends on how fast the model writes. Measured the same way through one harness, Haiku writes 6.2 times faster than the voice speaks and Claude Sonnet 5.5 0.7 times, at the default effort.

**Bring your own model.** Rendering needs no model. Writing does, so Omni takes a paid key or a model on your machine: 16 presets (local servers, cloud keys, any OpenAI-compatible URL) and coding agents over ACP, which `@omni/acp` can also serve as an OpenAI-compatible endpoint.

**The agent surface.** `omni check` compiles a scene and reports problems with a fix for each one. `omni inspect` and `omni why` say what is on screen and why a node is hidden. `omni sheet` makes one picture of nine frames. There are 20 commands, and the same tools run over MCP (ten tools). A Kiro power and four hooks wrap them.

**Text, math and sound.** Text is shaped for English, French and Arabic, and Arabic reveals keep letters joined. TeX renders as outlines, and terms morph into each other by name. Sound is synthesized and mixed to -14 LUFS, with beats usable as anchors.

**The studio.** A Cloudflare Worker with judge sign-in and a spend ledger capped at USD 50 for the whole studio. It has a live lesson page in English and Arabic, a canvas with a timeline and inspector, browser MP4 export, and a library of renders. It has not been deployed. Judges get the address and sign-in in the testing instructions of this entry.

**Gallery.** Eight finished pieces in eight themes, from a narrated quadratic derivation to an Arabic geometry lesson and a sound logo. Nothing in them comes from outside the repo: no image, font, music or recording.

## How I built it, and how Kiro was used

The product is a Kiro spec: 29 numbered requirements, a design with 15 correctness properties, and a task list in which every task names its requirements and its "done when" lines. Four steering files tell each agent how to work (read only your task, write tests first, commit per step, never push) and what the hard rules are. Each task ran in its own git worktree and wrote a short entry about what it built and measured.

Kiro's other mechanisms are in the product too. Four hooks check a scene on every save, guard against keys and vendor names, remind the agent about golden hashes, and run the tests of changed packages when the agent stops. The MCP server and the power let Kiro render and look at scenes from the chat. Each property of a package that exists has a test that runs at least 200 random cases; the two for packages not built yet (the publisher and the desktop recorder) wait for them. `docs/kiro.md` lists every mechanism with the files that implement it: [how Omni uses Kiro](../kiro.md).

## Challenges

**Cues drifted in Arabic.** With real voices, six of 28 Arabic words, those after a digit or a sentence end, were 0.47 to 1.86 s off the audio, so p95 cue error was 1,669 ms against a target of 50. Speaking numbers as words and snapping cues to speech onsets brought it to 13 ms. That figure is partly by construction, since the same detector snaps and measures. A separate check against an independent silence detector gave a median of 1 to 18 ms.

**The first live engine did not match its platform.** The hosted voice-agent platform expected different tool-call and interrupt shapes than Omni's defaults. A protocol report from the adapter found it, and the fix went in with tests.

**Browser and Node must agree.** The browser's CPU raster is byte-identical to Node on 11 of 11 and 12 of 12 sampled frames, and the GPU path scores a structural similarity of at least 0.9988.

**Some pieces render slowly.** Grain and scanline textures cost about 0.9 s a frame at 1080p on the CPU. The 8-second sound logo takes 13 min 45 s. I list it as a miss.

## Accomplishments

- 16 packages, an `omni` command line, an MCP server, a Kiro power, and an ACP bridge that makes a coding agent the model.
- Ten built-in themes that all pass WCAG AA contrast, with a generator for new ones.
- In the last full run: 193 tests in the agent package, 180 in the studio, 116 in the examples (130 with the demo footage on disk), 89 in live, and every other package passing.
- One real Arabic lesson on the hosted engine fired 5 visuals from the tutor's own words. The delay after the phrase was 122 ms at the median and 263 ms at p95, over 52.5 s and USD 0.030.
- The studio's first page loads 14.8 KB gzipped, and a browser check ran 164 checks with no accessibility issue reported.

## What is next

Planned and not built: benchmarks against Remotion and HyperFrames (there is no speed comparison yet, so I make no claim), agent evals across models, a web layer that can capture any page and read HyperFrames compositions, packs for code, data, diagrams, 3D and social formats, a desktop recorder with auto-zoom, and social tools. Remotion has a large ecosystem that Omni does not.

## Category: Frankenstein

An offline renderer must be a pure function of time. A live voice agent is a stream that a person can interrupt at any moment. Those two designs do not fit together, and Omni sews them with anchors: a cue is pinned to a word, a beat or a marker, and both modes read the same anchors. The result is one scene that renders to a file and also plays live.

## Disclosure of pre-existing work

- **Neurawaves** is my voice product and existed before the hackathon. Its voices and models are not part of this submission.
- **Omni's code is new.** The repository's first commit is dated 2026-11-15, and everything under `packages/`, `apps/`, `examples/`, `kiro/` and `scripts/` was written for this entry.
- **Voice reaches Omni through the Neurawaves API**, called from a server with a developer key. The developer-key feature (tasks T28 and T28b) was built in the Neurawaves repository during the hackathon, on its own branch, and is not deployed. Until it is, my real-voice measurements went through a private adapter outside this repository that plugs into Omni's provider hook. The repository ships only the Neurawaves adapter and a fake voice made by formant synthesis.
- **Recorded speech in tests** is a small set of Neurawaves house-voice clips with their metadata removed, used to replay timing tests offline.
- **The video's narration** is synthetic speech in a voice designed on the owner's own voice account, made through the same private adapter. The live episode in it is a recorded session: Claude Haiku 5.5 through Kiro wrote the narration and every visual live, a Neurawaves voice spoke it, and the viewer's question is a second synthetic voice, labelled as such. The episode is shown as a frame-exact replay of the session log, with its recorded audio. The studio and hosted-lesson parts are drawn over footage captured from the local studio and two real hosted calls.
- **The hosted voice-agent platform** runs the live lessons' model and call. It is a third-party service. Its per-minute price is metered in the studio's spend ledger.
- **Open-source dependencies** are listed with their licenses in `THIRD_PARTY_LICENSES.md`. Fonts are under the SIL Open Font License. The engine code itself is original.
- **Not included:** no third-party logo, trademarked name, footage or music appears in the gallery examples.

## Try it

The studio address and a judge sign-in are in the testing instructions of this entry. To run everything locally, follow the quick start in the [README](../../README.md). It needs Node, pnpm and ffmpeg. The demo video is `examples/film/` (one Omni composition cut from the showreel, the earlier demo's footage scenes and the live episode), and the live episode it shows is `examples/live-agent/`. Inside the viewer excerpt, 5.6 s of the agent re-planning are cut; a label says so on screen.
