# Studio server (@omni/studio)

The hosted studio is a Cloudflare Worker (`apps/studio`): judges sign in, every paid call goes through a budget ledger under a hard cap (R22.2, D7), the model and the voice are proxied with keys that never leave the Worker (R22.3, R26.1), live lessons get a Durable Object with a WebSocket, and renders live in R2. The UI is T23; the Worker serves a minimal sign-in page. Errors: [errors.md](errors.md#studio-omnistudio). Deploying: [`apps/studio/RUNBOOK.md`](../../apps/studio/RUNBOOK.md).

## Routes
| route | auth | body and answer |
|---|---|---|
| `GET /`, `/app.js`, `/app.css` | none | the sign-in page; strict CSP (`script-src 'self'`, no inline code) |
| `GET /api/health` | none | `{ ok: true }` |
| `POST /api/auth/login` | origin check | `{ username, password }` → `{ user: { id, username, role }, csrf, expiresAt }` and the session cookie |
| `POST /api/auth/logout` | session, CSRF | clears the cookie and deletes the session |
| `GET /api/auth/me` | session | `{ user, csrf, expiresAt }` |
| `GET /api/budget[?session=<id>]` | session | `{ studio, user, session? }`, each `{ spentUsd, capUsd, remainingUsd }` |
| `POST /api/llm/chat/completions` | session, CSRF, ledger | OpenAI Chat Completions (stream or JSON), see [llm.md](llm.md#the-chat-completions-handler) |
| `POST /api/voice/speech`, `POST /api/voice/transcribe?lang=`, `GET /api/voice/voices` | session, CSRF, ledger | the speech wire of [live.md](live.md#speech-endpoint); `/transcribe` is size-capped and rate-limited |
| `POST /api/live/sessions` | session, CSRF | `{ title? }` → 201 `{ id, websocket, header, expiresAt, budget }` |
| `GET /api/live/sessions/:id` | session | `{ id, title, expiresAt, seq, budget, sockets }` |
| `GET /api/live/sessions/:id/ws[?after=<seq>]` | session, studio Origin | WebSocket to the session's Durable Object |
| `POST /api/renders` | session, CSRF | `{ title, contentType, bytes, width?, height?, fps?, duration? }` → 201 with `upload` |
| `PUT /api/renders/:id/content` | session, CSRF | exactly `bytes` of `contentType` → `status: ready` |
| `GET /api/renders`, `GET /api/renders/:id`, `GET /api/renders/:id/content` | session | list, metadata, the file (single `Range` → 206) |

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
- `Meter` (`src/budget/meter.ts`), `meteredLlm` and `meteredSpeech` wrap any provider; T21b's hosted-engine route builds a `Meter` for the platform's calls the same way.

## Live sessions (design 15b)
`POST /api/live/sessions` writes `live_sessions` and initialises the `LiveSession` Durable Object (one per id, SQLite-backed, hibernatable WebSockets). Calls for the lesson send `x-omni-live-session: <id>`: the session must be the caller's and open (else 404 or 410), and its limit applies.
- Server to page: `hello` `{ session, seq, expiresAt, budget }`, published events `{ seq, type, ... }` (cues from T21b), `budget`, `pong`, `error`, `ended` (at expiry, then the socket closes).
- Page to server: `ping`, `summary` `{ summary }` (the scene summary, at most 64 KB, kept for the model's context).
- RPC on the stub (`env.LIVE.get(env.LIVE.idFromName(id))`): `publish(events)` numbers events, keeps the last 256 for replay (`?after=<seq>`) and broadcasts them; `summary()`; `meter({ spentMicros, capMicros })`; `info()`; `init(meta)`.

## Config
`wrangler.jsonc` binds `DB` (D1 `omni-studio`, `migrations/`), `RENDERS` (R2 `omni-studio-renders`), `LIVE` (Durable Object `LiveSession`) and `AI` (Workers AI, gateway `AI_GATEWAY_ID`, default `omni`). Secrets, set with `wrangler secret put`: `NEURAWAVES_API_KEY`, and `AGENT_ENGINE_URL` and `AGENT_ENGINE_KEY` for the hosted agent engine (T21b). Vars: the caps and limits above, `STUDIO_MODELS` (comma list, first is the default; each needs a price row), `NEURAWAVES_BASE_URL`, `STUDIO_VOICE` (default voice id), `STUDIO_SPEECH_FORMAT` (`wav`, which `omniEngine` decodes without help), `STUDIO_LIVE_MINUTES`, `STUDIO_TRANSCRIBE_MAX_BYTES`, `STUDIO_TRANSCRIBE_PER_MINUTE`, `STUDIO_RENDER_MAX_MB`, `STUDIO_ORIGIN`.

The voice proxy loads `neurawaves` from `@omni/speech/neurawaves`, an entry with no Node module. Workers refuse `redirect: 'error'`, so the proxy's fetch sends `manual` and refuses any redirect.

## Guards (R22.3, R26.1)
- `pnpm check:bundle` (`apps/studio/scripts/bundle-guard.ts`) builds the browser entry and the Worker with esbuild and fails on a key format, a secret-looking assignment, a forbidden vendor name or a Worker secret's name in the browser bundle or the page, and on a key or vendor name in the Worker bundle. `OMNI_FORBIDDEN_NAMES` (comma-separated) adds names.
- `pnpm check:secrets` (`scripts/secret-scan.ts`) scans every tracked or trackable file. Values that say they are fake (`fake`, `test`, `example`, two or more plain words) are skipped.
- Both print matches masked and exit 1 on any finding.

## Local runtime and owner scripts
- `pnpm -F @omni/studio test`: Vitest on Miniflare 5 (workerd, MIT and Apache-2.0). Each file starts the Worker with real D1, R2, the Durable Object and WebSockets, a scripted fake Workers AI binding (`test/fixtures/fake-ai.ts`) and a fake voice API behind the Worker's outbound fetch.
- `pnpm -F @omni/studio dev:fake [-- --smoke]`: the same on 127.0.0.1:8788 with one seeded judge; `--smoke` signs in and makes one chat call over HTTP. `wrangler dev --local` also runs, but its `AI` binding always calls Cloudflare, so use `dev:fake` offline.
- `pnpm -F @omni/studio seed judge-a judge-b [--owner name] [--cap-usd 5] [--out seed.sql | --local]`: random passwords, printed once to stderr; the SQL holds hashes only. `--local` applies migrations and the SQL to wrangler's local D1.
- `pnpm -F @omni/studio build`: `dist/worker.js`, which wrangler deploys (`no_bundle`).

## Limits
- The cost estimate for images and the per-message allowance are not checked against Ember's tokenizer; a provider that bills more than the estimate shows as an overrun.
- Speech rates are config defaults from the rates known on 2026-11-15; the Neurawaves API's own prices replace them when its developer keys are live.
- Stale reservations (a Worker that died mid-call) keep counting against the caps; the owner can settle them by hand (RUNBOOK).
