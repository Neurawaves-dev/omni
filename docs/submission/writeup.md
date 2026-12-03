# Omni: Devpost write-up

Category: Frankenstein. Omni is open source under Apache-2.0, made by Hassen Hamdi (Neurawaves).

## In 30 seconds

**What it is.** Omni is an open-source engine where a coding agent writes a video as code, reads back what it drew as text, fixes it and renders it. The same scene runs live: a model narrates and draws an explainer while it speaks, and a viewer can interrupt with a spoken question.

**The problem.** Coding agents cannot see video, so they guess or wait for a person to watch the render. Omni gives them eyes in text: `omni check`, `omni inspect` and one sheet of nine frames.

**Who it is for.** Developers who ask agents for video. Teachers and creators who want a visual to land on the word it belongs to. Anyone who wants a motion tool on their own machine, with their own model.

**Why it needed Kiro.** A Kiro spec gave agents a plan and a way to check their work: 29 requirements and 54 tasks, each ending in "done when" lines. Kiro Crew ran one sub-agent per task (262 commits in five days). Then `kiro-cli` became the live model inside the product.

**Try it.** Clone the repository: no key and no account, and a 16-second film renders in about 10 seconds.

## Kiro features used, and where to find each

| Kiro feature | What it did here | Where |
|---|---|---|
| Specs | 29 requirements, a design with 15 correctness properties, 54 tasks with "done when" lines | [`.kiro/specs/omni/`](https://github.com/Neurawaves-dev/omni/tree/build/.kiro/specs/omni) |
| Steering | Four always-included files: how an agent works here, the stack and hard rules, the package map, the product | [`.kiro/steering/`](https://github.com/Neurawaves-dev/omni/tree/build/.kiro/steering) |
| Hooks | Four: check a scene on save, guard against keys and vendor names, golden-hash reminder, tests of changed packages on stop | [`.kiro/hooks/`](https://github.com/Neurawaves-dev/omni/tree/build/.kiro/hooks) |
| Kiro Crew | A conductor and one sub-agent per task, each with a model tier, in its own git worktree, each writing a progress entry (30 of them) | [`docs/progress/`](https://github.com/Neurawaves-dev/omni/tree/build/docs/progress) |
| Kiro CLI and custom agent | `kiro-cli acp` is the live model: `writeKiroAgent` makes an agent whose standing prompt is the episode's knowledge and whose only tools are `speak` and `look` | [`packages/acp/`](https://github.com/Neurawaves-dev/omni/tree/build/packages/acp), [`examples/live-agent/`](https://github.com/Neurawaves-dev/omni/tree/build/examples/live-agent) |
| MCP | `omni mcp` serves ten tools, so an agent writes, checks and renders without leaving the chat; the live agent gets its tools from a session MCP server | [`packages/agent/`](https://github.com/Neurawaves-dev/omni/tree/build/packages/agent) |
| Power | `kiro/power-omni`: the MCP server plus four skills, in the format Kiro documents | [`kiro/power-omni/`](https://github.com/Neurawaves-dev/omni/tree/build/kiro/power-omni) |
| Property-based testing | 13 of the 15 properties have tests of at least 200 random cases each (the other two belong to packages not built yet); one found a limiter bug that unit tests missed | [`docs/kiro.md`](https://github.com/Neurawaves-dev/omni/blob/build/docs/kiro.md) |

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

Kiro shows up twice in Omni: it built the product, and it runs inside it as the live model. `docs/kiro.md` lists every mechanism with the files that implement it: [how Omni uses Kiro](https://github.com/Neurawaves-dev/omni/blob/build/docs/kiro.md).

**Kiro Crew built it.** One conductor session (Claude Opus 5.5) wrote the research notes, then the spec, then split the work into 54 tasks. Each task names a model tier: Opus at max or xhigh effort for the engine core, audio and the studio server, Sonnet at xhigh or high for UI, gallery and docs. For each task the conductor spawned a sub-agent with a brief, in its own git worktree, and the sub-agent wrote a short entry of what it built and measured (30 entries in `docs/progress/entries/`). The conductor checked each entry against the task's "done when" lines, ran the checks itself, and merged. 37 tasks are done; the rest (publisher, desktop recorder, extra packs) are out of scope for this entry. A review task with fresh context audited the result, and its findings (F01 to F14) became the next fix task. Crew's memory and session history carried decisions across days, and the owner steered running work with live messages.

**Kiro CLI runs inside the product.** `kiro-cli acp` is how Omni's live episode gets its model: `@omni/acp` starts the agent, hands it Omni's tools as an MCP server and streams its replies over the Agent Client Protocol. Claude Haiku 5.5 through Kiro made the whole live episode in the demo for 0.06 credits a take. The same path ran the benchmark of seven models (3.99 credits). Crew suits a long build with many agents, worktrees and memory; the CLI suits an agent used as a component, started by a program, with no window.

**Custom agents.** `writeKiroAgent` writes a Kiro agent config for the live episode: its standing prompt is the episode's knowledge (the cue language, the canvas, the facts), and its allow-list holds only Omni's `speak` and `look` tools, so the agent can act on its first message and cannot touch anything else. In Crew, each sub-agent's brief plays the same role: its task, the requirement IDs to read, and the checks that prove it done.

**Spec-driven development.** The spec in `.kiro/specs/omni/` has 29 numbered requirements with testable acceptance criteria, a design whose section 22 lists 15 correctness properties, and the task list. A sub-agent reads only the requirements and design sections its task cites, so its context stays small and its work can be checked line by line. The difference showed when the owner asked for new work in the last week. The live generative motion and the demo film were steered turn by turn, closer to vibe coding: fast to change direction, but the live episode took eleven recorded takes to get right, and each take was judged by eye rather than against a written line. The engine under it, built from the spec, changed in one place: a nesting bug the showreel exposed, fixed with a test.

**Steering.** Four steering files are always included: how to work here (`agent-loop.md`: read only your task, tests first, commit per deliverable, never push), the stack and hard rules (`tech.md`), the package map (`structure.md`) and the product (`product.md`). The rules that mattered most were the ones a model cannot infer: never name the voice vendor (write "Neurawaves"), no wall clock or unseeded randomness in frame code (so renders repeat byte for byte), and the machine's limits (11 GB of RAM: one browser, one encode and two test workers at a time, so parallel agents did not exhaust it).

**Hooks.** Four project hooks turn rules into checks:
- a scene saved in the editor is checked with `omni check`;
- every saved file is scanned for the vendor's name and for key formats;
- an edit to the core or the renderer reminds the agent to run the golden hashes and the browser parity check;
- when the agent stops, the tests of every changed package run, after the person agrees.

The vendor rule is also scanned over the whole git history before the repository goes public.

**MCP.** Omni ships its own MCP server (`omni mcp`, ten tools), so an agent can write a scene, read it back as text, look at a sheet of frames and render without leaving the chat. In the product, MCP is how a coding agent over ACP gets Omni's tools: the session's MCP server relays `speak` and `look` to the running engine.

**Property-based testing.** Every property that has a package has a fast-check test of at least 200 random cases, with the seed logged. One caught a bug that unit tests missed. The mixing property (P9) found that the true-peak limiter could overshoot its ceiling: a ring buffer was sized for 32 values but briefly held 33 during a release, so the limiter forgot its last peaks. In the failing case the first stage peaked at +0.26 dBTP, 0.28 dB above its aim, and the output went over 0 dBTP. An earlier 0.018 dB overshoot, which had been patched with a second limiter stage, very likely came from the same bug. The Arabic reveal property (P12) fails if the step that keeps joined letters together is removed. The budget property (P10) races concurrent reservations against D1 in the Workers runtime and shows the spend cap holds.

**Kiro powers.** Omni ships one: `kiro/power-omni`, the MCP server plus four skills (write a scene, render and check, narrate with cues, pick a theme), in the format Kiro documents, with a test for every required field. Tests check the power and the hooks against Kiro's documented formats. Neither was loaded into a real Kiro install during the build, because the agents were not allowed to change the machine's Kiro settings. The build itself used no third-party powers.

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

## Built to outlast the hackathon

- **Open and offline.** Apache-2.0. Rendering needs no key, no account and no network, so a classroom, a laptop on a train or a CI job can run it.
- **Agents can pick it up cold.** `omni docs` is a one-page index written for an agent, there is an MCP server and a Kiro power, and errors carry a code, a hint and a link to their doc. All 16 packages have a README and a generated API page.
- **Any model, any voice.** Sixteen model presets, from Ollama and LM Studio on your own machine to cloud keys, plus any coding agent over the Agent Client Protocol. Voices plug in through one small provider interface, and the repository ships a fake voice so nothing needs an account to start.
- **For learners.** Live lessons run in English and Arabic, right to left, with every visual landing on the phrase that names it. All ten themes pass WCAG AA contrast.
- **Spend-safe by design.** The studio server keeps a spend ledger with a hard cap per user and for the whole studio, and a property test races concurrent calls against it.

## What is next

Planned and not built: benchmarks against Remotion and HyperFrames (there is no speed comparison yet, so I make no claim), agent evals across models, a web layer that can capture any page and read HyperFrames compositions, packs for code, data, diagrams, 3D and social formats, a desktop recorder with auto-zoom, and social tools. Remotion has a large ecosystem that Omni does not.

## Category: Frankenstein

An offline renderer must be a pure function of time. A live voice agent is a stream that a person can interrupt at any moment. Those two designs do not fit together, and Omni sews them with anchors: a cue is pinned to a word, a beat or a marker, and both modes read the same anchors. The result is one scene that renders to a file and also plays live. Around that seam are more parts that were not made to meet: a renderer that matches the browser frame for frame, coding agents over ACP as the live model, realtime speech recognition that decides when a viewer has finished speaking, TeX math, Arabic shaping, and a Cloudflare Worker studio with a spend ledger.

## Disclosure of pre-existing work

- **Neurawaves** is my voice product and existed before the hackathon. Its voices and models are not part of this submission.
- **Omni's code is new.** The repository's first commit is dated 2026-11-15, and everything under `packages/`, `apps/`, `examples/`, `kiro/` and `scripts/` was written for this entry.
- **Voice reaches Omni through the Neurawaves API**, called from a server with a developer key. The developer-key feature (tasks T28 and T28b) was built in the Neurawaves repository during the hackathon, on its own branch, and is not deployed. Until it is, my real-voice measurements went through a private adapter outside this repository that plugs into Omni's provider hook. The repository ships only the Neurawaves adapter and a fake voice made by formant synthesis.
- **Recorded speech in tests** is a small set of Neurawaves house-voice clips with their metadata removed, used to replay timing tests offline.
- **The video's narration** is synthetic speech in a voice designed on the owner's own voice account, made through the same private adapter. The live episode in it is a recorded session: Claude Haiku 5.5 through Kiro wrote the narration and every visual live, a Neurawaves voice spoke it, and the viewer's question is a second synthetic voice, labelled as such. The episode is shown as a frame-exact replay of the session log, with its recorded audio. The studio and hosted-lesson parts are drawn over footage captured from the local studio and two real hosted calls.
- **The hosted voice-agent platform** runs the live lessons' model and call. It is a third-party service. Its per-minute price is metered in the studio's spend ledger.
- **Open-source dependencies** are listed with their licenses in `THIRD_PARTY_LICENSES.md`. Fonts are under the SIL Open Font License. The engine code itself is original.
- **Not included:** no third-party logo, footage or music appears in the gallery examples or the video. The music is composed by Omni's own audio engine. The video names models and tools as plain text only where it reports what was measured or what Omni supports (the benchmark table and the list of model presets).

## Try it

Everything below runs from the public repository with no key and no account (Linux or macOS, Node 22.18 or newer, pnpm and ffmpeg).

1. `pnpm install`, then `pnpm omni doctor` to check Node, ffmpeg, the encoders and the fonts.
2. `pnpm omni render examples/gallery/kinetic-title/scene.ts -o out/kinetic-title.mp4 --workers 1`: a 16-second 1080p film with sound, in about 10 seconds.
3. `pnpm omni check`, `pnpm omni sheet` and `pnpm omni inspect --at 2` on the same scene: what an agent reads before it renders.
4. `pnpm -F @omni/studio dev:fake`: the studio on 127.0.0.1 with a fake model and a fake voice, signed in with the account it prints.
5. `pnpm omni:link`, then `omni mcp`, or the Kiro power in `kiro/power-omni`, to drive Omni from an agent.
6. `node examples/live-agent/run.ts --voice-provider fake` with `kiro-cli` signed in (or `--agent-cmd` for another ACP harness): a live episode with the fake voice, so only the agent's own credits are spent (about 0.06 credits).

Real voices need a Neurawaves developer key, and writing needs a model (a local one works: Ollama, LM Studio, llama.cpp or vLLM). If the hosted studio is live, its address and a judge sign-in are in the testing instructions of this entry.

The live episode and the showreel in the video render from the repository as they are (`pnpm omni render examples/showreel/showreel.ts -o out/showreel.mp4 --workers 2`, about 6 minutes), from the committed take and narration. The demo video is `examples/film/`: one Omni composition cut from the showreel, the earlier demo's footage scenes and the live episode. The live episode it shows is `examples/live-agent/` (take 11). Inside the viewer excerpt, 4.5 s of the agent re-planning are cut, and a label says so on screen.
