# Live agent episode

A YouTube-style explainer made live by a coding agent over the Agent Client Protocol. Claude Haiku 5.5 gets the episode's knowledge before the first message, and on the word "Go" narrates and invents every visual while it speaks. Omni's engine voices each sentence with look-ahead and fires each cue on its word, in real time on the wall clock. A scripted viewer interrupts once with a spoken question; it is transcribed and handed to the agent, which answers with new visuals and carries on.

Three voices: the tutor is Luminous Expressive Female (a licensed house voice, middle-aged, warm), the viewer is Naomi (a younger voice), and the narrator of the showreel and the film is the owner's designed presenter voice (male). They were picked to differ in gender and age; the voice catalog has no accent data, so the accent was not checked except by the owner's ear.

| File | What it does |
|---|---|
| `knowledge.ts` | The agent's knowledge: role, tool protocol, the cue language built from the verbs the session runs, canvas layout, art direction, a worked section on another topic, and the episode's fact sheet and beats |
| `session.ts` | The live session: the engine on a `pushModel`, back-pressure that keeps the agent about 14 s ahead of the voice, the scripted viewer, and a control server on 127.0.0.1 with a bearer token |
| `mcp.ts` | The agent's tools (`speak`, `look`) as a stdio MCP server that relays to the control server |
| `run.ts` | Records a take: starts the ACP harness, hands it the tools and the knowledge, sends "Go", then writes `session.json`, `voice.wav`, `viewer.wav`, `words.json`, `events.jsonl` (every step with its session time) and `summary.json` |
| `film.ts` | The finished episode from a take: the session replayed frame-exact, a title card over the seconds before the first word, a LIVE strip with numbers read from the log, the viewer's question as transcribed, captions, music and an end card |
| `bench.ts` | How fast each model writes against the voice, through the same ACP path |

```sh
node examples/live-agent/run.ts --voice-provider module:<provider module> --effort low --out out/live-agent/take
node examples/live-agent/run.ts --voice-provider module:<provider module> --agent-cmd "opencode acp" --out out/live-agent/take
OMNI_LIVE_TAKE=$PWD/out/live-agent/take pnpm omni render examples/live-agent/film.ts -o out/live-agent/episode.mp4 --workers 2
node examples/live-agent/bench.ts --models claude-haiku-5.5,gpt-5.6-luna
```

`--agent-cmd` runs any ACP harness the plain way: the tools go to `session/new` as an MCP server and the knowledge is the session's first turn. Without it, the runner uses the harness it was recorded with, whose agent config carries the knowledge as a standing prompt (`writeKiroAgent` in `@omni/acp`). Only that default path has been run end to end; `--agent-cmd` has not been tried with another harness yet. `--voice` picks the tutor voice and `--voice-provider fake` runs a dry take with the fake voice (only the agent is a real call).

## The recorded take (2026-11-18, take 5)

- Agent ready 1.8 s after start; first `speak` 8.3 s and first word heard 10.1 s after "Go".
- 9 `speak` calls, 44 cues fired across 12 verbs (plot, flow, tween, text, rect, circle, arrow, ripple, camera, count, chart, clear), none dropped, cue lateness 3 ms at p95.
- The viewer's question was transcribed in 3.2 s, on a slow network (probes at the same hour took 0.4 to 0.6 s). The spoken answer started 10.4 s after the question ended, with a new section the agent made up for it. The showreel and the film cut 5.6 s of that wait, with a label; this episode keeps it.
- 162 s of session. Cost: 0.061 credits for the agent, USD 0.053 for speech and one transcription.

Takes 6 to 9 were dropped: one ended after the first reply, one stalled on parallel tool calls and dropped two cues, one ran 263 s and put off the viewer's question ("I will come back to it"), and one used fewer kinds of visuals. The knowledge now tells the agent to answer the question in its very next `speak`. Take 4, with the earlier tutor voice, is kept in `out/live-agent/take4`.

Earlier takes found what changed the result: a `listen` tool the agent called in parallel with `speak` held the harness's turn (removed from this episode), names reused after `{clear}` failed (names are now reusable), and a 44.1 kHz WAV took 1.3 s to transcribe against 0.6 s at 16 kHz.
