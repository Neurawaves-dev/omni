# @omni/studio

The hosted studio's server: a Cloudflare Worker with judge login, a budget ledger under a hard spend cap (USD 50 by default), the model proxy (Workers AI) and the voice proxy (Neurawaves), one Durable Object per live lesson with a WebSocket for cue events, and render storage on R2. The studio UI (Preact, in `browser/`) is built to static files that the Worker serves with a strict CSP: sign-in, an app shell, the live lesson page the studio canvas (a scene in a player with a timeline, a theme switch and an inspector, and MP4 export) the render library and the theme gallery.

```text
GET  /, /live, /studio, /library, /themes   the app shell (any other page-like path, such as /nope, gets it with a 404 status); /assets/*, /fonts/*, /canvaskit/*, /scenes/*, /gallery/* the files it loads
GET  /api/config                      which engines are set up, the model, the limits
POST /api/auth/login                  { username, password } → session cookie + csrf
POST /api/llm/chat/completions        OpenAI-compatible, metered       (x-csrf-token, x-omni-live-session?)
POST /api/voice/speech | /transcribe  the @omni/live speech wire, metered
POST /api/live/sessions               → { id, websocket: /api/live/sessions/<id>/ws }   ({ engine: "hosted" } also mints the platform's call)
POST /api/live/sessions/<id>/end        the page ends a hosted call: metered by time, settled by its real duration
POST /api/engine/<id>/chat/completions the hosted platform's model endpoint (custom mode): per-session key, metered, cues published to the session
POST /api/renders, PUT /api/renders/<id>/content, GET /api/renders/<id>/content, DELETE /api/renders/<id>
```

```sh
pnpm -F @omni/studio test                 # Vitest on Miniflare (workerd): D1, R2, Durable Objects, fakes for the model and voice
pnpm -F @omni/studio dev:fake             # the Worker on 127.0.0.1:8788 with the fakes and two seeded accounts, Omni's own tutor only (--smoke: one login and chat call; --mock-hosted: also the hosted agent, which cannot connect)
node apps/studio/scripts/ui-check.ts --password <p>   # one headless browser over dev:fake: screenshots to out/t23/ (--out out/t23b), axe-core, Tab walk
pnpm -F @omni/studio seed judge-a --out seed.sql   # judge accounts: SQL with hashes, passwords on stderr
pnpm check:bundle                         # bundle guard: no secret, secret name or vendor name in the bundles
pnpm check:secrets                        # repo-wide secret scan
```

- Source: `src/index.ts` (routes), `auth/` (PBKDF2, sessions, rate limits, CSRF), `budget/` (estimates, the ledger, the meter), `proxy/` (metered model and speech providers), `live/` (the `LiveSession` Durable Object), `engine/` (hosted-engine minting, the platform's chat route, cue publishing), `renders/`, `ui/` (the CSP and the static delivery rules). The browser app is `browser/` (`main.tsx`, `shell.tsx`, `pages/`, `live/`, `styles/`); `scripts/build.ts` builds it to `dist/public`.
- Config and bindings: `wrangler.jsonc`. Schema: `migrations/`. Deploying is the owner's: [RUNBOOK.md](RUNBOOK.md).

Docs: [docs/agents/studio.md](../../docs/agents/studio.md), [docs/agents/studio-ui.md](../../docs/agents/studio-ui.md), [errors](../../docs/agents/errors.md#studio-omnistudio).

`pnpm dev:hosted` runs the studio with the hosted engine real (an adapter on 127.0.0.1) and Omni's own engine faked; `scripts/hosted-run.ts` drives a lesson in it. See [docs/agents/studio.md](../../docs/agents/studio.md#local-runtime-and-owner-scripts).
