# @omni/studio

The hosted studio's server: a Cloudflare Worker with judge login, a budget ledger under a hard spend cap (USD 50 by default), the model proxy (Workers AI) and the voice proxy (Neurawaves), one Durable Object per live lesson with a WebSocket for cue events, and render storage on R2. The studio UI is T23; this Worker serves a minimal sign-in page.

```text
POST /api/auth/login                  { username, password } → session cookie + csrf
POST /api/llm/chat/completions        OpenAI-compatible, metered       (x-csrf-token, x-omni-live-session?)
POST /api/voice/speech | /transcribe  the @omni/live speech wire, metered
POST /api/live/sessions               → { id, websocket: /api/live/sessions/<id>/ws }   ({ engine: "hosted" } also mints the platform's call)
POST /api/engine/<id>/chat/completions the hosted platform's model endpoint: per-session key, metered, cues published to the session
POST /api/renders, PUT /api/renders/<id>/content, GET /api/renders/<id>/content
```

```sh
pnpm -F @omni/studio test                 # Vitest on Miniflare (workerd): D1, R2, Durable Objects, fakes for the model and voice
pnpm -F @omni/studio dev:fake             # the Worker on 127.0.0.1:8788 with the fakes and one seeded judge (--smoke: one login and chat call)
pnpm -F @omni/studio seed judge-a --out seed.sql   # judge accounts: SQL with hashes, passwords on stderr
pnpm check:bundle                         # bundle guard: no secret, secret name or vendor name in the bundles
pnpm check:secrets                        # repo-wide secret scan
```

- Source: `src/index.ts` (routes), `auth/` (PBKDF2, sessions, rate limits, CSRF), `budget/` (estimates, the ledger, the meter), `proxy/` (metered model and speech providers), `live/` (the `LiveSession` Durable Object), `engine/` (hosted-engine minting, the platform's chat route, cue publishing), `renders/`, `ui/`. The browser entry is `browser/main.ts` (`browser/hosted.ts` joins hosted lessons).
- Config and bindings: `wrangler.jsonc`. Schema: `migrations/`. Deploying is the owner's: [RUNBOOK.md](RUNBOOK.md).

Docs: [docs/agents/studio.md](../../docs/agents/studio.md), [errors](../../docs/agents/errors.md#studio-omnistudio).
