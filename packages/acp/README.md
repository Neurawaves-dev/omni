# @omni/acp

Coding agents as Omni's model, over the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). Any harness that speaks ACP works: Kiro (`kiro-cli acp`), OpenCode (`opencode acp`), Claude Code through its ACP adapter (`@agentclientprotocol/claude-agent-acp`), and others. Node only.

- `AcpClient`: starts an agent process from any command line, runs `initialize` and `session/new` (with MCP servers for the session, the standard ACP way to hand an agent tools), streams `session/prompt` updates (message and thought chunks, tool calls), answers permission requests with a policy (`allowTools([...])`, default: refuse), and cancels with `session/cancel`.
- `acpProvider({ command, cwd, prime })`: an `@omni/llm` provider. One process and one session serve every request; `warm()` opens the session and sends `prime` (the knowledge the agent needs) before the first request, and each request sends only what the session has not seen. Tokens are not reported by ACP; a harness's own metering notifications (credits) are summed in `metering`.
- `serveOpenAi({ provider, model, port, token })`: any provider as `POST /v1/chat/completions` and `GET /v1/models`, bound to 127.0.0.1.
- `writeKiroAgent` and `kiroCommand`: helpers for Kiro, whose agent config file carries a standing prompt and an allow-list of tools. Other harnesses need none of it: pass the command line, and the knowledge as `prime`.

```sh
omni-acp serve --port 8790 -- kiro-cli acp
omni-acp serve --port 8790 -- opencode acp
OMNI_MODEL_PRESET=acp OMNI_MODEL=<model id> omni storyboard brief.json
```

Measured on 2026-11-18 through one harness with Claude Haiku 5.5: start, session and prime in 1.5 to 7 s, then the first text of a short answer in about 1.4 s. `examples/live-agent/bench.ts` has the full table.

Errors are `OMNI_ACP_*` ([docs/agents/errors.md](../../docs/agents/errors.md)). Tests run a scripted agent (`test/fake-agent.mjs`), with no network.
