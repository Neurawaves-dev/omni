# @omni/acp

Coding agents as Omni's model, over the [Agent Client Protocol](https://agentclientprotocol.com) (ACP). Node only.

- `AcpClient`: starts an agent process (`kiro-cli acp`, or any agent that speaks ACP), runs `initialize` and `session/new`, streams `session/prompt` updates (message and thought chunks, tool calls), answers permission requests with a policy (`allowTools([...])`, default: refuse), and cancels with `session/cancel`.
- `acpProvider({ command, cwd, prime })`: an `@omni/llm` provider. One process and one session serve every request; `warm()` opens the session and sends `prime` (the knowledge the agent needs) before the first request, and each request sends only what the session has not seen. Tokens are not reported by ACP; vendor metering (Kiro's credits) is summed in `metering`.
- `serveOpenAi({ provider, model, port, token })`: any provider as `POST /v1/chat/completions` and `GET /v1/models`, bound to 127.0.0.1.
- `writeKiroAgent(cwd, { name, prompt, mcpServers, tools })` and `kiroCommand({ agent, model })`: a local Kiro agent config with its standing prompt and only the tools you allow. It sets `includeMcpJson: false`, so the session does not load your global MCP servers and starts faster.

```sh
omni-acp serve --port 8790 -- kiro-cli acp --model claude-haiku-5.5
OMNI_MODEL_PRESET=acp OMNI_MODEL=claude-haiku-5.5 omni storyboard brief.json
```

Measured on 2026-11-18 with Kiro CLI 3.4.0 and Claude Haiku 5.5: start, session and prime in 1.8 to 7 s, then the first text of a short answer in about 1.4 s. `examples/live-agent/bench.ts` has the full table.

Errors are `OMNI_ACP_*` ([docs/agents/errors.md](../../docs/agents/errors.md)). Tests run a scripted agent (`test/fake-agent.mjs`), with no network.
