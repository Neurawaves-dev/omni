# Studio runbook (owner only)

These steps create Cloudflare resources and deploy the studio. Only the owner runs them, after review. Every command runs in `apps/studio` (`cd apps/studio`), with wrangler from the workspace (`pnpm exec wrangler ...`).

## 0. Check the build first
1. `pnpm install`, then from the repo root `pnpm -r typecheck`, `pnpm -r test`, `pnpm lint`, `pnpm check:licenses`, `pnpm check:secrets` and `pnpm check:bundle`. All must pass.
2. `pnpm -F @omni/studio dev:fake -- --smoke` signs in and makes one chat call against the fakes, locally.

## 1. Sign in to Cloudflare
1. `pnpm exec wrangler login` (opens a browser), then `pnpm exec wrangler whoami` to check the account.
2. Make sure the account has Workers Paid (Durable Objects with SQLite, D1 and R2 are used). Live lessons run on the hosted platform's own model, whose tokens are in its per-minute price, so no AI Gateway credits are needed unless you set `STUDIO_MODELS` for Omni's own engine (D3).

## 2. Create the resources
1. D1: `pnpm exec wrangler d1 create omni-studio`. Copy the printed `database_id` into `wrangler.jsonc` (it holds `00000000-...` until then).
2. R2: `pnpm exec wrangler r2 bucket create omni-studio-renders`.
3. AI Gateway, only if you set `STUDIO_MODELS` (step 4) for Omni's own engine: in the dashboard (AI → AI Gateway) create a gateway named `omni`, or set `AI_GATEWAY_ID` in `wrangler.jsonc` to yours. Turn on its logging and rate limiting too, as a second guard behind the studio's ledger. With the default empty `STUDIO_MODELS`, skip this step: the model proxy is off and live lessons use the hosted platform's own model.
4. Schema: `pnpm exec wrangler d1 migrations apply omni-studio --remote`.

The Durable Object (`LiveSession`) is created by the first deploy, from the `migrations` block in `wrangler.jsonc`.

## 3. Set the secrets
Each command asks for the value; it never goes in a file.
1. `pnpm exec wrangler secret put NEURAWAVES_API_KEY`: a Neurawaves developer key with the `tts` and `stt` scopes and its own spend cap (T28).
2. For the hosted agent engine, which is the only live-lesson engine while `STUDIO_MODELS` is empty:
   1. Host the private adapter first (T21c, T21d). It lives outside this repo and holds the platform's key in its own environment. The studio Worker calls it from Cloudflare's network, so it must answer at a public `https://` address: deploy it as its own Worker, or run it behind an HTTPS tunnel. A `127.0.0.1` address works only for `dev:hosted` on your machine, never for the deployed studio. Check it before going on: `curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<adapter>/v1/sessions` answers `401` (it wants the key), not a connection error.
   2. `pnpm exec wrangler secret put AGENT_ENGINE_URL` (that `https://` base URL, without `/v1/sessions`) and `pnpm exec wrangler secret put AGENT_ENGINE_KEY` (the adapter's key).
   3. Set `STUDIO_ENGINE_CONNECT_SRC` (step 4) to the room server's origins the adapter returns, as a dashboard variable rather than in the repo. Without it the page's CSP blocks the call room.
3. Check: `pnpm exec wrangler secret list` shows the names (never the values).

## 4. Review the config
In `wrangler.jsonc` `vars`:
- `STUDIO_CAP_USD` (50, D7), `STUDIO_USER_CAP_USD` (10), `STUDIO_SESSION_CAP_USD` (2).
- `STUDIO_VOICE`: add the default Neurawaves voice id.
- `STUDIO_ORIGIN`: the studio's public origin, for example `https://omni-studio.<subdomain>.workers.dev`. The hosted engine's chat route is `<STUDIO_ORIGIN>/api/engine/<session>/chat/completions`, so the platform must reach it.
- `STUDIO_HOSTED_USD_PER_MINUTE`: the hosted call's price per minute, for the ledger. Leave it unset to use the platform's price of the day ($0.035 through 2026-12-31, $0.07 from 2027-01-01); set it if the price changes. A call holds its longest duration at this price (up to the per-session cap) and gives back what it did not use.
- `STUDIO_MODELS`: empty by default. Set it to a model with a price row only to turn on Omni's own engine and `/api/llm`.
- `STUDIO_HOSTED_MODEL`: `platform` (default) lets the hosted platform's own model answer, with its tokens in the per-minute price and model fallback off; `custom` has the platform call this studio's chat route, which needs a model in `STUDIO_MODELS` and the AI binding.
- `STUDIO_ENGINE_EFFORT` (`minimal`, custom mode only) and `STUDIO_ENGINE_CONNECT_SRC` (the hosted engine's room origins, `wss://…` and `https://…`, for the page's CSP).
- Speech rates (`STUDIO_SPEECH_USD_PER_MBYTE_*`, `STUDIO_TRANSCRIBE_USD_PER_SECOND`): set them to the Neurawaves API's own prices once known. Keep them at or above the real price, since the ledger trusts them.

## 5. Deploy
1. `pnpm exec wrangler deploy`. It runs `node scripts/build.ts` first (the `build` block), which builds the Worker and the browser app, and uploads `dist/worker.js` and the static files in `dist/public` (the `assets` block of `wrangler.jsonc`: the page, its scripts and styles, the fonts and CanvasKit's wasm; about 25 MB, no single file over 9 MB).
2. Smoke test: `curl https://<origin>/api/health` gives `{"ok":true}`. Then seed yourself or a judge (step 6), open `/`, sign in, and open `https://<origin>/api/config` in the same browser. With the defaults it must show `"engines": { "omni": false, "hosted": true }`; `"hosted": false` means `AGENT_ENGINE_URL` or `AGENT_ENGINE_KEY` is missing. Start one short English lesson on the hosted agent. If it fails with `OMNI_STUDIO_ENGINE`, the Worker reached no adapter: check step 3.2.1. If the room never connects, check `STUDIO_ENGINE_CONNECT_SRC`.

## 6. Seed the judges
1. `pnpm -F @omni/studio seed judge-a judge-b --owner <you> --out seed.sql`. The passwords print once, to stderr; the file holds only hashes. Add `--cap-usd <n>` to give these users their own cap.
2. `pnpm exec wrangler d1 execute omni-studio --remote --file seed.sql`, then delete `seed.sql`.
3. Hand each judge their password over a private channel. Running the script again for a username resets its password and ends its sessions.

## 7. Watch the spend
- Studio total: `pnpm exec wrangler d1 execute omni-studio --remote --command "SELECT SUM(charge_micros)/1e6 AS usd FROM budget_ledger"`.
- Per user: `... --command "SELECT u.username, SUM(l.charge_micros)/1e6 AS usd FROM budget_ledger l JOIN users u ON u.id = l.user_id GROUP BY u.username"`.
- Overruns (a provider billed more than the estimate): `... --command "SELECT * FROM budget_ledger WHERE overrun = 1"`.
- Stale reservations (a call that never settled) keep counting against the caps. To release one you have checked: `... --command "UPDATE budget_ledger SET status='settled', actual_micros=<micros>, charge_micros=<micros> WHERE id='<id>' AND status='reserved'"`.
- Logs: `pnpm exec wrangler tail`.

## 8. Stop the studio
- Disable one account: `... --command "UPDATE users SET disabled = 1 WHERE username = '<name>'"` (its sessions end on the next request).
- Stop all paid calls: set `STUDIO_CAP_USD` to the current total and deploy, or `pnpm exec wrangler secret delete NEURAWAVES_API_KEY` for voice.
