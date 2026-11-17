# Studio UI (apps/studio/browser)

The studio's web page: sign-in, an app shell, and the live lesson page (T23). Studio canvas, render library and theme gallery are T23b; the navigation lists them as "Soon" and their pages say so, with no sample data. The server side is [studio.md](studio.md).

## Build and delivery
- Preact 11 (MIT), TSX, built by `apps/studio/scripts/build.ts` with esbuild into `dist/public`: hashed `assets/*.js` and `.css`, `index.html`, the fonts of `@omni/text` (`/fonts/`, with their OFL files), CanvasKit's wasm (`/canvaskit/`) and the push-to-talk worklet (`/ptt-tap.js`).
- The Worker serves `dist/public` through its `ASSETS` binding (`wrangler.jsonc` `assets`, `run_worker_first`), so every file carries the page's CSP and cache rules. Page routes `/`, `/live`, `/studio`, `/library` and `/themes` answer with `index.html`; every other path that is not a file is 404, and `/api/*` never falls through to files.
- CSP: `default-src 'none'`; scripts, styles, fonts, images, media and workers from `'self'`; `'wasm-unsafe-eval'` for CanvasKit; no inline script or style, no `blob:` in `script-src` (the worklet is a file); `connect-src` adds `STUDIO_ENGINE_CONNECT_SRC`. Hashed files are `immutable`; everything else revalidates.
- Code splitting: the sign-in page and shell are the entry (about 14 KB gzipped with its shared chunks, 6 KB of CSS). The live page is a chunk of its own (7 KB). Starting a lesson loads the engines (about 350 KB gzipped, plus CanvasKit's wasm, 3.3 MB gzipped, and about 10 MB of fonts, once). Choosing the hosted agent loads the LiveKit client (154 KB gzipped) as a separate chunk, only then.
- `pnpm check:bundle` builds the browser app and the Worker and fails on a secret, a Worker secret's name, a forbidden vendor name (in any chunk, the page or the styles), or when the entry plus what it loads at once passes 250 KB gzipped.

## Design system
- Tokens come from `@omni/themes`: `scripts/ui-themes.ts` turns every built-in theme, and Clay Night (a dark Clay made with `defineTheme`, checked against WCAG AA), into CSS variables with `toCssVariables`, at build time. `:root` is Clay; with no `data-theme` the page follows the system (Clay, or Clay Night after dark); `data-theme="<id>"` picks one. The browser only switches the attribute (`theme.ts`, saved in localStorage; `boot.ts` applies it before the first paint).
- `styles/base.css` names the roles (surface, ink, muted, accent, `--accent-strong` for small text, because themes check the accent as large text only), a 4 px spacing scale, a 1.2 type scale, and strong ease-out curves. Surfaces are told apart by tone, not outlines; hairlines appear on fields and dividers only.
- Layout uses logical properties only. `dir="rtl"` on the live page mirrors it for Arabic lessons; `lang="ar"` goes on Arabic text (Noto Sans or Naskh Arabic).
- Motion: press feedback (scale 0.97), popovers that scale in from their button, cues that pop onto the strip. `prefers-reduced-motion` collapses transitions and animations to an instant change.
- Focus: every control shows a 2 px ink ring (`:focus-visible`); a skip link; the page takes focus after a route change.

## Sign-in
Wrong credentials, too many tries (a countdown on the button, from `Retry-After`), a studio that cannot be reached, a bad request, and a session that ended (noticed on the next call or when the tab regains focus) each have their own words (`sign-in-errors.ts`, tested against the real Worker). The password can be shown; the cursor returns to the username after a failure.

## Live lesson page
- Setup: topic (triangle area, adding fractions, speed), language (English or Arabic), tutor (Omni's own, or the hosted agent when `/api/config` says it is set up). `GET /api/config` returns the engines that are set up, the model and the limits (no secret).
- Omni's engine (`live/engines.ts`): `omniEngine` with `openaiCompatible` over `/api/llm` and `speechClient` over `/api/voice`, both through `studioFetch` (CSRF, and a 401 returns the page to sign-in) and naming the lesson's session (`x-omni-live-session`) so the server holds it to the lesson's own limit. The canvas is `createLiveView` (`@omni/player`) on WebGL2, or the CPU raster backend without it, with t from the audio clock.
- Hosted engine (`live/hosted-session.ts`): the session is created through the studio, the WebSocket carries cues, `livekitRoom()` joins the call; the microphone stays muted until the button is held.
- Transcript: the tutor's sentences appear as each starts to play; the word being spoken is marked, from the voice's own word times (`live/words.ts`; for the hosted engine, the newest word heard). The viewer's typed or spoken questions sit beside it.
- Cue strip: one mark per cue at the second it was applied; a dot fired, a diamond was dropped, a ring was cancelled by an interruption.
- Voice: the microphone is requested when the lesson starts; a level meter shows it; hold the button (or Space or Enter on it) to talk, let go to send (`live/mic.ts`). Interrupt stops the tutor. Typing always works.
- Budget: the top bar shows what is left and re-reads the ledger after each turn, with more digits while little has been spent.
- Problems (`live/problems.ts`): budget spent (whose limit, or that the next turn would not fit), rate limit, voice not set up, connection dropped (with Try again), no or blocked microphone, a hosted call that cannot join, a reply that did not finish.

## Checking it
`pnpm -F @omni/studio dev:fake -- --password <p>` then `node apps/studio/scripts/ui-check.ts --password <p>` drives one headless browser (`@omni/parity`'s `launch`, Brave) over the fakes and writes screenshots and `axe.json` to `out/t23/`: sign-in states, the shell, all eleven themes, an English and an Arabic lesson, 375 px, push to talk with the browser's fake microphone, and each error state. axe-core (MPL-2.0, unmodified) must report no serious or critical issue, and a Tab-only walk must reach every control with a visible ring. The `low` account of `dev:fake` has a limit of USD 0.0002, for the budget state.

## Limits
- The page text is English; only the lesson (titles, board labels, transcript) is in Arabic. Localizing the chrome is a follow-up.
- The fonts are the committed variable TrueType files (about 10 MB for the canvas, about 2 MB for the page's own text). Subsetting to WOFF2 would cut them.
- The hosted engine cannot be run end to end offline: the fake platform gives a room address that does not exist, so the check covers the loading of its chunk and the failure message.
- Skia sometimes logs `Invalid args to trim()` when a stroke trim comes out a hair past 1.0 (a `write` cue). The frame draws; clamping belongs to `@omni/render`.
