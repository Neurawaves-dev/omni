# Live agent episode

A YouTube-style explainer made live by a coding agent. Claude Haiku 5.5 runs through Kiro over the Agent Client Protocol, gets the episode's knowledge in its standing prompt, and on the word "Go" narrates and invents every visual while it speaks. Omni's engine voices each sentence with look-ahead and fires each cue on its word, in real time on the wall clock. A scripted viewer interrupts once with a spoken question; it is transcribed and handed to the agent, which answers with new visuals and carries on.

| File | What it does |
|---|---|
| `knowledge.ts` | The agent's standing prompt: role, tool protocol, the cue language built from the verbs the session runs, canvas layout, art direction, a worked section on another topic, and the episode's fact sheet and beats |
| `session.ts` | The live session: the engine on a `pushModel`, back-pressure that keeps the agent about 14 s ahead of the voice, the scripted viewer, and a control server on 127.0.0.1 with a bearer token |
| `mcp.ts` | The agent's tools (`speak`, `look`) as a stdio MCP server that relays to the control server |
| `run.ts` | Records a take: writes the Kiro agent config, starts `kiro-cli acp`, sends "Go", then writes `session.json`, `voice.wav`, `viewer.wav`, `words.json`, `events.jsonl` (every step with its session time) and `summary.json` |
| `film.ts` | The finished episode from a take: the session replayed frame-exact, a title card over the seconds before the first word, a LIVE strip with numbers read from the log, the viewer's question as transcribed, captions, music and an end card |
| `bench.ts` | How fast each model writes against the voice, through the same ACP path |

```sh
node examples/live-agent/run.ts --voice-provider module:<provider module> --effort low --out out/live-agent/take
OMNI_LIVE_TAKE=$PWD/out/live-agent/take pnpm omni render examples/live-agent/film.ts -o out/live-agent/episode.mp4 --workers 2
node examples/live-agent/bench.ts --models claude-haiku-5.5,gpt-5.6-luna
```

`--voice-provider fake` runs a dry take with the fake voice (only the agent is a real call).

## The recorded take (2026-11-18, take 4)

- Agent ready 2.3 s after start; first `speak` 5.2 s and first word heard 6.0 s after "Go".
- 15 `speak` calls, 57 cues fired across 13 verbs (plot, flow, tween, text, rect, arrow, ripple, camera, count, tex, chart, pulse, clear), none dropped, cue lateness 4 ms at p95.
- The viewer's question was transcribed in 0.65 s; the spoken answer started 5.7 s after the question ended, with a new section the agent made up for it.
- 120 s of session. Cost: 0.076 Kiro credits for the agent, USD 0.050 for speech and one transcription (41 calls).

Earlier takes found what changed the result: a `listen` tool the agent called in parallel with `speak` held Kiro's turn (removed from this episode), names reused after `{clear}` failed (names are now reusable), and a 44.1 kHz WAV took 1.3 s to transcribe against 0.6 s at 16 kHz.
