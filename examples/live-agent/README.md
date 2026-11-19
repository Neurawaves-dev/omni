# Live agent episode

A YouTube-style explainer made live by a coding agent over the Agent Client Protocol. Claude Haiku 5.5 gets the episode's knowledge before the first message, and on the word "Go" narrates and invents every visual while it speaks. Omni's engine voices each sentence with look-ahead and fires each cue on its word, in real time on the wall clock. A scripted viewer interrupts once with a spoken question. It streams to the voice provider's realtime transcription model as it plays: the model's speech detection interrupts the engine, its drafts show the question as it is spoken, its turn detection decides when the question has ended, and the committed text is handed to the agent, which answers with new visuals and carries on.

Three voices: the tutor is "explainer" (`be01ea92181349ea8a9d9036208389fb`, a middle-aged male narration voice, the owner's pick), the viewer is Naomi (a younger female voice), and the narrator of the showreel and the film is the owner's designed presenter voice (male). The tutor and the narrator are both male; the voice catalog has no accent data, so the accent was checked only by ear. Take 5 used Luminous Expressive Female (`57bdc0132f1d4e658a3e0f418d4d939d`); pass it with `--voice` to get it back.

| File | What it does |
|---|---|
| `knowledge.ts` | The agent's knowledge: role, tool protocol, the cue language built from the verbs the session runs, canvas layout, art direction, a worked section on another topic, and the episode's fact sheet and beats |
| `session.ts` | The live session: the engine on a `pushModel`, back-pressure that keeps the agent about 14 s ahead of the voice, the scripted viewer streamed to realtime transcription (`listen`, with one file transcription as the fallback), and a control server on 127.0.0.1 with a bearer token |
| `mcp.ts` | The agent's tools (`speak`, `look`) as a stdio MCP server that relays to the control server |
| `run.ts` | Records a take: starts the ACP harness, hands it the tools and the knowledge, sends "Go", then writes `session.json`, `voice.wav`, `viewer.wav`, `words.json`, `events.jsonl` (every step with its session time) and `summary.json` |
| `film.ts` | The finished episode from a take: the session replayed frame-exact, a title card over the seconds before the first word, a LIVE strip with numbers read from the log, the viewer's question as transcribed, captions, music and an end card |
| `bench.ts` | How fast each model writes against the voice, through the same ACP path |

```sh
node examples/live-agent/run.ts --voice-provider module:<provider module> --effort low --out out/live-agent/take
node examples/live-agent/run.ts --voice-provider module:<provider module> --agent-cmd "opencode acp" --out out/live-agent/take
node examples/live-agent/run.ts --voice-provider module:<provider module> --asr file --out out/live-agent/take
pnpm omni render examples/live-agent/film.ts -o out/live-agent/episode.mp4 --workers 2   # the committed take; OMNI_LIVE_TAKE=<dir> renders another
node examples/live-agent/bench.ts --models claude-haiku-5.5,gpt-5.6-luna
```

`--agent-cmd` runs any ACP harness the plain way: the tools go to `session/new` as an MCP server and the knowledge is the session's first turn. Without it, the runner uses Kiro (`kiro-cli acp`), the harness the takes were recorded with, whose agent config carries the knowledge as a standing prompt (`writeKiroAgent` in `@omni/acp`). Only that default path has been run end to end; `--agent-cmd` has not been tried with OpenCode or Claude Code yet. `--voice` picks the tutor voice, `--asr file` replaces realtime transcription with one file transcription after the question, and `--voice-provider fake` runs a dry take with the fake voice (only the agent is a real call; the fake voice has no realtime model, so the file path runs).

## The recorded take (2026-11-18, take 11)

Committed in `take/`: the session log (`events.jsonl`), the scene (`session.json`, and `session.ir.json` as JSON IR), the word times, the agent's knowledge, the summary, and the tutor and viewer audio. The episode, the showreel and the film render from it.

- Agent ready 1.6 s after start; first `speak` 5.2 s and first word heard 6.2 s after "Go".
- 13 `speak` calls, 67 cues fired across 11 verbs (plot, flow, tween, text, rect, circle, arrow, ripple, count, chart, clear), none dropped, cue lateness 2 ms at p95.
- The viewer's question streamed to the realtime transcription model as it played. The model reported speech 0.83 s after the viewer started, which cut the agent off mid-sentence; its drafts followed the question word by word; it judged the question finished and committed the text 0.81 s after it ended. The spoken answer started 6.7 s after the question ended, with a new section the agent made up for it. The showreel and the film cut 4.5 s of that wait, with a label; this episode keeps it.
- 142 s of session. Cost: 0.059 credits for the agent, USD 0.047 for speech and the realtime transcription session (8 s open, USD 0.0008).

Take 10, the first with the new voice and streaming, was dropped: it dropped 4 cues (plot arguments in the wrong order) and repeated one section twice while the agent fixed them. Take 5 (Luminous Expressive Female, one file transcription after the question: 3.2 s on a slow network, answer 10.4 s after the question) is kept in `out/live-agent/take5`, and take 4 in `out/live-agent/take4`. Takes 6 to 9 were dropped: one ended after the first reply, one stalled on parallel tool calls and dropped two cues, one ran 263 s and put off the viewer's question ("I will come back to it"), and one used fewer kinds of visuals. The knowledge now tells the agent to answer the question in its very next `speak`.

Earlier takes found what changed the result: a `listen` tool the agent called in parallel with `speak` held the harness's turn (removed from this episode), names reused after `{clear}` failed (names are now reusable), and a 44.1 kHz WAV took 1.3 s to transcribe against 0.6 s at 16 kHz.
