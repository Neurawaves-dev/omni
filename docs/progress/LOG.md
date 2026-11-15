# Build log

Newest entries at the bottom. Each entry: task, date, what was built, decisions, measurements, follow-ups.

## T0, 2026-11-14 (conductor)
- Wrote the spec (`.kiro/specs/omni/requirements.md`, `design.md`, `tasks.md`), the steering files, `AGENTS.md` and research notes.
- Decisions D1 to D10 recorded in the requirements. The owner said "skip grill, start", so every open recommendation was taken as accepted.
- Dev machine checked: 12 threads, GTX 1650 Ti, 11 GB RAM with about 3 GB free, ffmpeg 8.1 with NVENC encoders listed, Node 26.8, pnpm present, `/usr/bin/brave` as the headless Chromium.
- Dependency licenses checked on npm: canvaskit-wasm BSD-3-Clause, yoga-layout MIT, kiwi.js BSD-3-Clause, @mathjax/src Apache-2.0, mediabunny MPL-2.0, @dimforge/rapier2d-deterministic Apache-2.0, shiki MIT, @dagrejs/dagre MIT, d3-geo ISC, dbus-next MIT, obs-websocket-js MIT, @noble/hashes MIT, onnxruntime-web MIT, fast-check MIT, vitest MIT, @biomejs/biome MIT or Apache-2.0.

## T1, 2026-11-15 (Opus 5.5, max)
Built:
- Workspace: root `package.json` (private, pnpm 11.6), `pnpm-workspace.yaml` (`workspaceConcurrency: 1`), `tsconfig.base.json` (strict, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`), `biome.json`, `vitest.shared.ts` (`maxWorkers: 2`), `LICENSE` (Apache-2.0 fetched from apache.org, SHA-256 cfc7749b...), `scripts/licenses.mjs` and `THIRD_PARTY_LICENSES.md`.
- `packages/core`: IR types (`src/ir/types.ts`) with a generated JSON Schema (`schema/ir.schema.json`, `pnpm -F @omni/core gen:schema`); canonical JSON, BLAKE3 IR, node (Merkle) and subtree hashes; the node-type registry with group, rect, ellipse, path and image; TS builders; keyframes, tweens, the cubic-bezier solver (Newton 8, bisection 20), 36 named easings plus parameterized bezier, steps, back and elastic; closed-form springs with computed settle times; time ops (shift, rate, speed ramp, loop with ping-pong, hold, remap) and helpers (delay, speed, speedRamp, loop, hold, remap, stagger, sequence, nest); PCG32 rng seeded by BLAKE3 of (seed, nodeId, prop); TS expressions; anchors with an anchor table, TimeRef resolution, scopes and `resolveAnchors` hooks; drivers; `prepare`/`evaluate`/`evaluateFrame` returning FrameState; `OmniError` with 25 codes; `withPurityGuard` in `@omni/core/test-utils`.
- Docs: `docs/agents/INDEX.md`, `docs/agents/core.md`, `docs/agents/errors.md`, `packages/core/README.md`, and a Development section in `README.md`.

Checks (all pass): `pnpm install`, `pnpm -r typecheck`, `pnpm -r test` (18 files, 151 tests, 7.7 s), `pnpm lint`, `pnpm check:licenses`. Property tests P1, P2 (non-simulation nodes), P6 and P11 run through `checkProperty`, which enforces at least 200 runs and prints the seed on failure; I also ran them 5 more times with fresh seeds. A negative run of the license script with BlueOak removed from the allowlist exited 1 and listed the 5 packages.

Decisions:
- TypeScript 7.0.2 (the native compiler, `latest` on npm) type-checks the workspace: a planted type error was caught, and a full check takes 0.6 s. TS 7 has no JS compiler API, so schema generation uses ts-json-schema-generator 2.9.0, which brings its own TypeScript 5.9.3.
- Build approach for the monorepo: packages export TypeScript source (`"exports": { ".": "./src/index.ts" }`) with no build step. Node 22.18+ strips types natively, so sources use `.ts` relative imports, `import type` and erasable syntax only. `test/node-import.test.ts` imports `@omni/core` in plain Node to prove it. Publishing will need a compile step later.
- `workspaceConcurrency: 1`, so `pnpm -r test` never runs two Vitest processes (2 workers each) at once.
- Biome 2.6.7 also formats Markdown. It reformatted the spec, steering and progress files and broke the steering front matter, so I restored those files from T0 and excluded `**/*.md` from Biome.
- Licenses: BlueOak-1.0.0 (glob, minimatch, lru-cache, minipass, path-scurry, all dev-only via ts-json-schema-generator) is permissive and MIT-like but not named in tech.md; the script allows it with a comment, pending owner confirmation. 0BSD (tslib) counts as BSD; MPL-2.0 (lightningcss via Vite) is used unmodified. The script is `pnpm check:licenses` because `pnpm licenses` is a pnpm built-in.
- IR additions to design section 3: `Node.time` (time ops), `Anchor.end` (for `edge: 'end'`) and `Anchor.scope` (the timeline an anchor's time is measured in; nested compositions scope theirs to the nest group).
- Props: constants are raw JSON; animations are objects with `kind` (`const` wraps a constant object that has a `kind` key). A keyframe's easing shapes the segment arriving at it; easing defaults to linear in the IR and the `tween()` builder writes `cubic-in-out`. Booleans, enums and strings switch at the end of a segment. Colors blend in premultiplied OKLab; `null` paints fade.
- Space: canvas origin top-left, y down; rect, ellipse and image are centered on their local origin; path uses its own coordinates. `originX/originY` is a pivot that does not move the node (CSS transform-origin semantics).
- Time: a node's keyframes, tweens, springs, expressions and `window` all use its local time (after its own time ops), so windows travel with delay, stagger and sequence. Anchor references map forward from the anchor's scope through the time ops to the use site, and all of them resolve in `prepare`, so an unresolved anchor fails at any t.
- Expressions keep `{ kind: 'expr', lang: 'ts', src }` in JSON with the function attached at runtime; parsed TS expressions throw `OMNI_CORE_EXPR_UNBOUND`. `ctx.rng` restarts per evaluation; `ctx.rng.fork(ctx.frame)` gives per-frame values.
- Springs snap to their target at the settle time, which comes from an envelope bound with a 1e-6 relative margin (found by the P6 property: rounding put a critically damped spring 9e-18 outside precision).
- FrameState: leaf ops carry world matrix, local geometry, resolved fill and stroke (dash, trim), opacity and blend; `begin`/`end` appear only for group opacity, blend modes and clips; image fit is resolved into `dst` and `srcRect`.
- Subtree hashes cover the seed, fps, ancestor time ops, referenced anchors and assets, plus the whole IR hash when the subtree has expressions. TS expressions hash by source text, so those keys hold within one run only.

Measurements:
- evaluate on a 201-node scene with expressions in every shape: 3.0 ms per frame, prepare 4.7 ms (Node 26.8, i7-10750H). It was 8.9 ms before caching rng seed hashes per plan, building expression contexts lazily and giving each node one prop table.

Follow-ups:
- Owner: confirm BlueOak-1.0.0 as allowed and add it to tech.md, or ask for the schema generator to be replaced.
- Conductor: fold `Node.time`, `Anchor.end` and `Anchor.scope` into design section 3.
- T18: core runs only `lang: 'ts'` expressions; the JSON expression language needs a language registry hook in core.
- T21: driver smoothing (drivers are sample-and-hold now).
- T6: a nested composition's audio graph is kept in the nest group's `meta.nested.audio`.
- T2: do not persist caches across runs for subtrees with TS expressions (`subtreeHasExpressions`).
- Later: a compile-to-dist step and `publishConfig.exports` before publishing; export `checkProperty` and the IR arbitraries for other packages (needs fast-check as a dependency of the test-utils entry); per-frame `rng.fork` hashing and prop maps are the next evaluate hot spots.

## Conductor, 2026-11-15: accepted T1 and T28
- T1 re-verified on the conductor's own run: `pnpm install --frozen-lockfile`, `pnpm -r typecheck`, `pnpm -r test` (18 files, 151 tests), `pnpm lint` and `pnpm check:licenses` all pass. Core source has no wall-clock or random calls outside test utilities. The spring solver is closed form, and the P1 test compares fresh, cloned and prepared evaluations under the purity guard.
- BlueOak-1.0.0 (permissive; glob, minimatch and related dev tools) added to the allowed licenses in `tech.md`.
- T1's IR additions (`Node.time`, `Anchor.end`, `Anchor.scope`) recorded in design section 3.
- T28 re-verified in the Neurawaves repo on `dev-keys` (`b821704`): `npm test` 760 of 760, `npm run check` ok, owner's untracked `.kiro/` and `scripts/set-google-oauth.sh` untouched. Read `api-keys.js` and `api-key-auth.js`: keys are stored as HMAC under a secret pepper, unknown and revoked keys get one identical 401, the cap is checked and incremented in one statement, and browser headers are refused.
- New task T28b: a client that closes a speech stream early is billed 0 credits while the provider has already charged. This matters for live mode, which closes streams on every interruption.
- Next wave: T2 (Opus max) and T28b (Opus xhigh), in different repos.
