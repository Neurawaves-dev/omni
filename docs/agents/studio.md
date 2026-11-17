# Studio server (@omni/studio)

The hosted studio is a Cloudflare Worker (`apps/studio`): judges sign in, every paid call goes through a budget ledger under a hard cap (R22.2, D7), the model and the voice are proxied with keys that never leave the Worker (R22.3, R26.1), live lessons get a Durable Object with a WebSocket, and renders live in R2. The UI is a Preact app the Worker serves as static assets ([studio-ui.md](studio-ui.md)). Errors: [errors.md](errors.md#studio-omnistudio). Deploying: [`apps/studio/RUNBOOK.md`](../../apps/studio/RUNBOOK.md).

## Routes
| route | auth | body and answer |
|---|---|---|
| `GET /`, `/live`, `/studio`, `/library`, `/themes` | none | the app shell (`index.html`); strict CSP (`script-src 'self' 'wasm-unsafe-eval'`, no inline code) |
| `GET /assets/*`, `/fonts/*`, `/canvaskit/*`, `/ptt-tap.js`, `/favicon.svg` | none | the browser app's files, from `dist/public` through the `ASSETS` binding; any other path outside `/api` is 404 |
| `GET /api/health` | none | `{ ok: true }` |
| `POST /api/auth/login` | origin check | `{ username, password }` → `{ user: { id, username, role }, csrf, expiresAt }` and the session cookie |
| `POST /api/auth/logout` | session, CSRF | clears the cookie and deletes the session |
| `GET /api/auth/me` | session | `{ user, csrf, expiresAt }` |
| `GET /api/config` | session | `{ model, hostedModel, languages, engines: { omni, hosted }, limits: { lessonMinutes, lessonCapUsd } }` for the live page: which engines are set up here (booleans only) and who writes a hosted lesson's replies (`platform` or `custom`) |
| `GET /api/budget[?session=<id>]` | session | `{ studio, user, session? }`, each `{ spentUsd, capUsd, remainingUsd }` |
| `POST /api/llm/chat/completions` | session, CSRF, ledger | OpenAI Chat Completions (stream or JSON), see [llm.md](llm.md#the-chat-completions-handler) |
| `POST /api/voice/speech`, `POST /api/voice/transcribe?lang=`, `GET /api/voice/voices` | session, CSRF, ledger | the speech wire of [live.md](live.md#speech-endpoint); `/transcribe` is size-capped and rate-limited |
| `POST /api/live/sessions` | session, CSRF | `{ title?, engine?: omni \| hosted, language?, voice?, instructions? }` → 201 `{ id, engine, websocket, header, expiresAt, budget, connection? }` (`connection` `{ url, token, expiresAt }` for hosted) |
| `GET /api/live/sessions/:id` | session | `{ id, title, expiresAt, seq, budget, sockets }` |
| `GET /api/live/sessions/:id/ws[?after=<seq>]` | session, studio Origin | WebSocket to the session's Durable Object |
| `POST /api/engine/:id/chat/completions` | per-session key, ledger | the hosted platform's model endpoint (below) |
| `POST /api/renders` | session, CSRF | `{ title, contentType, bytes, width?, height?, fps?, duration? }` → 201 with `upload` |
| `PUT /api/renders/:id/content` | session, CSRF | exactly `bytes` of `contentType` → `status: ready` |
| `GET /api/renders[?mine=1]`, `GET /api/renders/:id`, `GET /api/renders/:id/content[?download=1]` | session | list, metadata, the file (single `Range` → 206; `?download=1` sends it as an attachment named from its title). The owner role lists everyone's renders, or only their own with `?mine=1` (the library page asks for that) |
| `DELETE /api/renders/:id` | session, CSRF | the user's own render only: its file in R2 first, then its row. Another user's render, the owner role's included, and an id that does not exist all answer the same 404. The budget ledger is not touched |

A page calls the proxies with its own clients: `openaiCompatible({ baseUrl: '/api/llm', prices: 'free', fetch })` and `speechClient({ endpoint: '/api/voice', headers })` from [live.md](live.md), where `fetch` and `headers` add `x-csrf-token` (and `x-omni-live-session` for a lesson). Render types: `video/mp4`, `video/webm`, `audio/wav`, `audio/mpeg`, `image/png`, `image/jpeg`, `application/json`.

## Auth (design 21)
- The owner seeds accounts (`pnpm -F @omni/studio seed`, below). Passwords are PBKDF2-HMAC-SHA-256, 100,000 iterations (the most Workers allow), 16-byte salt, stored as `pbkdf2-sha256$<iter>$<salt>$<hash>`.
- Login sets `__Host-omni_session=<32 random bytes>; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=<12 h>`. D1 keeps only the token's SHA-256. Sessions expire (`STUDIO_SESSION_HOURS`); logout deletes them; a disabled user or a re-seeded password ends them.
- Unknown users get the same answer and the same PBKDF2 work as a wrong password.
- Rate limiting: each attempt is written as a failure before the password is checked, in one conditional INSERT, so parallel guesses cannot overrun it. Limits: 5 failures per username since its last success, and 20 per address (`cf-connecting-ip`), in 15 minutes. Then 429 with `Retry-After`.
- CSRF: state-changing requests need `x-csrf-token` equal to the session's token, and are refused when `Origin` is not the studio's or `Sec-Fetch-Site` is cross-site. Login has no token yet: it needs the origin check and a JSON body, which a cross-site form cannot send. WebSocket upgrades must carry the studio's `Origin`. `STUDIO_ORIGIN` fixes the origin; default: the request's own.

## The budget ledger (P10)
Every paid call is priced, reserved, then settled, in D1 table `budget_ledger`, in integer micro-dollars:
1. **Estimate (an upper bound).** Models: input tokens as UTF-8 bytes + 16 per message + 64, 4,096 per image, at the dearest input rate of the price row in `@omni/llm` (`cloudflare` family); output at the output tokens the call is clamped to (`max_tokens`, default `STUDIO_DEFAULT_OUTPUT_TOKENS` 1024, at most `STUDIO_MAX_OUTPUT_TOKENS` 2048). Audio and video parts are refused (no bound). Speech: text bytes × the voice model's rate (`standard` $15, `expressive` $65 per million bytes; unknown models at the dearest). Transcription: started seconds × $0.0001, the length read from the WAV header, else bounded at 1,000 bytes a second.
2. **Reserve.** One `INSERT ... SELECT ... WHERE` adds the row only if the studio total, the user's total and the live session's total all stay at or under their caps (`STUDIO_CAP_USD` 50, `STUDIO_USER_CAP_USD` 10 or the user's own `cap_micros`, `STUDIO_SESSION_CAP_USD` 2). D1 runs statements one at a time, so racing calls cannot both take the last of the budget. Otherwise 402 `OMNI_STUDIO_BUDGET`, and nothing reaches the provider.
3. **Settle.** The charge becomes the actual cost: the model's reported usage priced by the table; speech at its byte price when the stream finished; transcription from the reported duration. A refusal before anything was generated (bad request, 401, 429, a voice refusal or error event) costs 0. An unknown cost (the client left, the stream broke, a 5xx) keeps the reservation.
- Spend only passes a cap if a provider bills more than the estimate. That is recorded as `overrun = 1` at its real cost and refuses the next call.
- A live session's spend is pushed to its Durable Object, which sends `budget` events to the page.
- `Meter` (`src/budget/meter.ts`), `meteredLlm` and `meteredSpeech` wrap any provider; the hosted engine's chat route builds a `Meter` for the session's user the same way.

## Live sessions (design 15b)
`POST /api/live/sessions` writes `live_sessions` and initialises the `LiveSession` Durable Object (one per id, SQLite-backed, hibernatable WebSockets). Calls for the lesson send `x-omni-live-session: <id>`: the session must be the caller's and open (else 404 or 410), and its limit applies.
- Server to page: `hello` `{ session, seq, expiresAt, budget }`, published events `{ seq, type, ... }` (the hosted engine's `say`, `cue`, `blocked`, `reply-end`), `budget`, `pong`, `error`, `ended` (at expiry, then the socket closes).
- Page to server: `ping`, `summary` `{ summary }` (the scene summary, at most 64 KB, kept for the model's context), `snapshot` `{ id: snap-<n>, mime, data }` (base64 PNG, JPEG or WebP, at most 120 KB; the last 4 are kept).
- RPC on the stub (`env.LIVE.get(env.LIVE.idFromName(id))`): `publish(events)` numbers events, keeps the last 256 for replay (`?after=<seq>`) and broadcasts them; `summary()`; `snapshot(id)`; `meter({ spentMicros, capMicros })`; `info()`; `init(meta)`.

## Hosted engine (design 15b)
The platform runs the call; the studio mints the session. Who writes the replies is `STUDIO_HOSTED_MODEL`: `platform` (default) leaves it to the platform's own model (tokens in its per-minute price, model fallback off, no studio route involved), `custom` has the platform call the studio's chat route and the model of `STUDIO_MODELS`. The wire is [docs/contracts/hosted-engine.md](../contracts/hosted-engine.md); the browser engine is in [live.md](live.md#hosted-engine-r157-to-r159).
- **Minting** (`src/engine/mint.ts`): `POST /api/live/sessions` with `engine: "hosted"` sends `POST {AGENT_ENGINE_URL}/v1/sessions` with the bearer `AGENT_ENGINE_KEY`, a 10 s timeout and redirects refused. In `platform` mode the body is `{ tools: [goto_step], language, voice, instructions, maxDurationSeconds }`: no `llm`, no key, and `maxDurationSeconds` is the session limit in whole minutes (`STUDIO_LIVE_MINUTES`, 60 s to 3,600 s) so the platform ends the call there. In `custom` mode it also carries `llm: { baseUrl: <origin>/api/engine/<id>, apiKey, extraBody: { omni_session, omni_effort, omni_lang } }` after drawing a random per-session key (32 bytes, base64url), and all four tools. The answer `{ id, url, token, expiresAt }` is checked; the page gets `connection` only. D1 (`migrations/0002`) keeps `engine`, the key's SHA-256 (null in platform mode) and the platform's id. A refusal or a broken answer is 502 `OMNI_STUDIO_ENGINE` and stores nothing; missing secrets are 503.
- **The chat route** (custom mode, `src/engine/chat.ts`): the platform sends the per-session key as its bearer; the digest is compared in constant time (else 401), the session must be hosted with a key and open (404, 410), and the user enabled. The call is metered like the model proxy (`meteredLlm` with a `Meter` for the session's user and session, the session's Durable Object told the spend): 402 once a cap would be crossed, before the model is called. `beforeCall` puts the cue card (`promptCard` with the summary from the Durable Object, and the tool rule) ahead of the platform's messages, sets the effort (`omni_effort`, else `STUDIO_ENGINE_EFFORT`, default `minimal`), drops `stop` and `seed`, and attaches the snapshot a `snapshot` tool result names. The platform's `model` is ignored: the first of `STUDIO_MODELS` runs. A platform-mode session has no key, so this route answers 404 for it.
- **Cue cutting and publishing** (`src/engine/publish.ts`): `filterText` is a `CueStripper` per reply (a random reply id); the platform gets speakable text only, and `say`, `cue`, `blocked` and `reply-end` events go to the Durable Object through `EventPublisher`: one `publish` RPC in flight, later events batched (adjacent `say` merged), order kept, each RPC under `waitUntil`, so the stream never waits for it.
- **The page** (`browser/live/hosted-session.ts`, loaded only when the hosted engine is chosen): `joinHosted` creates the session, wraps the WebSocket as the channel (`socketChannel`, reconnecting with `?after=<seq>` and telling the page when it is down), and starts `hostedEngine` on `livekitRoom()` with the microphone muted until push to talk. The live lesson page ([studio-ui.md](studio-ui.md)) draws it.

## Config
`wrangler.jsonc` binds `DB` (D1 `omni-studio`, `migrations/`), `RENDERS` (R2 `omni-studio-renders`), `LIVE` (Durable Object `LiveSession`) and `AI` (Workers AI, gateway `AI_GATEWAY_ID`, default `omni`). Secrets, set with `wrangler secret put`: `NEURAWAVES_API_KEY`, and `AGENT_ENGINE_URL` and `AGENT_ENGINE_KEY` for the hosted agent engine. Vars: the caps and limits above, `STUDIO_MODELS` (comma list, first is the default; each needs a price row), `NEURAWAVES_BASE_URL`, `STUDIO_VOICE` (default voice id), `STUDIO_SPEECH_FORMAT` (`wav`, which `omniEngine` decodes without help), `STUDIO_LIVE_MINUTES`, `STUDIO_TRANSCRIBE_MAX_BYTES`, `STUDIO_TRANSCRIBE_PER_MINUTE`, `STUDIO_RENDER_MAX_MB`, `STUDIO_ORIGIN`, `STUDIO_HOSTED_MODEL` (`platform` default, or `custom`: who writes a hosted lesson's replies), `STUDIO_ENGINE_EFFORT` (custom mode: the model effort, default `minimal`), `STUDIO_ENGINE_CONNECT_SRC` (`wss://` or `https://` origins of the hosted engine's rooms, added to the page's CSP `connect-src`; default none, set by the owner, not in the repo).

The voice proxy loads `neurawaves` from `@omni/speech/neurawaves`, an entry with no Node module. Workers refuse `redirect: 'error'`, so the proxy's fetch sends `manual` and refuses any redirect.

## Guards (R22.3, R26.1)
- `pnpm check:bundle` (`apps/studio/scripts/bundle-guard.ts`) builds the browser app (every chunk, the page and the styles) and the Worker with esbuild and fails on a key format, a secret-looking assignment, a forbidden vendor name or a Worker secret's name in any browser file, and on a key or vendor name in the Worker bundle. It also fails when the entry plus what it loads at once passes 250 KB gzipped (now about 14 KB; the live page's engines are a lazy chunk, and livekit-client another). `OMNI_FORBIDDEN_NAMES` (comma-separated) adds names. The Worker no longer holds the browser app (274 KB).
- `pnpm check:secrets` (`scripts/secret-scan.ts`) scans every tracked or trackable file. Values that say they are fake (`fake`, `test`, `example`, two or more plain words) are skipped.
- Both print matches masked and exit 1 on any finding.

## Local runtime and owner scripts
- `pnpm -F @omni/studio test`: Vitest on Miniflare 5 (workerd, MIT and Apache-2.0). Each file starts the Worker with real D1, R2, the Durable Object and WebSockets, a scripted fake Workers AI binding (`test/fixtures/fake-ai.ts`), and behind the Worker's outbound fetch a fake voice API and a mock hosted platform (`FakeEngine`, the minting contract) at `https://engine.test`.
- `pnpm -F @omni/studio dev:fake [-- --smoke] [-- --password <p>]`: the same on 127.0.0.1:8788 with two seeded accounts (`judge`, and `low` with a limit of USD 0.0002), a fake voice as slow as its words, and a fake model that teaches a scripted lesson for each topic in English and Arabic; `--smoke` signs in and makes one chat call over HTTP. `scripts/ui-check.ts` drives it with a headless browser ([studio-ui.md](studio-ui.md#checking-it)). `wrangler dev --local` also runs, but its `AI` binding always calls Cloudflare, so use `dev:fake` offline.
- `pnpm -F @omni/studio seed judge-a judge-b [--owner name] [--cap-usd 5] [--out seed.sql | --local]`: random passwords, printed once to stderr; the SQL holds hashes only. `--local` applies migrations and the SQL to wrangler's local D1.
- `pnpm -F @omni/studio build`: `dist/worker.js`, which wrangler deploys (`no_bundle`), and `dist/public`, the browser app wrangler uploads as static assets.

## Limits
- The cost estimate for images and the per-message allowance are not checked against Ember's tokenizer; a provider that bills more than the estimate shows as an overrun.
- Speech rates are config defaults from the rates known on 2026-11-15; the Neurawaves API's own prices replace them when its developer keys are live.
- Stale reservations (a Worker that died mid-call) keep counting against the caps; the owner can settle them by hand (RUNBOOK).
- The hosted platform's per-minute price is not metered: it is unknown until measured with the owner's key. Only its model calls go through the ledger.
