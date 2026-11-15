# Status

Updated by the conductor after each wave. Build agents update their own task's row.

| Task | Routing | Status | Evidence |
|---|---|---|---|
| T0 Spec, steering, guide | conductor | done | `.kiro/specs/omni/`, `.kiro/steering/`, `AGENTS.md` |
| T1 Tooling and core time model | OPUS max | done | `pnpm install`, `pnpm -r typecheck` (TypeScript 7.0.2), `pnpm -r test` (18 files, 151 tests; P1, P2, P6 and P11 at 200+ runs each), `pnpm lint` and `pnpm check:licenses` (63 packages) all pass. `packages/core`, `docs/agents/core.md`, LOG entry T1 |
| T2 Node renderer and encoder | OPUS max | in progress | |
| T3 Text and fonts | OPUS max | waiting on T2 | |
| T4 Layout | OPUS xhigh | waiting on T3 | |
| T5 Browser backend and player | OPUS xhigh | waiting on T2 | |
| T6 to T27 | see tasks.md | not started | |
| T28 Neurawaves developer keys | OPUS xhigh | done (conductor verified) | Neurawaves repo, branch `dev-keys`, commit `b821704`: `npm test` 760 of 760, `npm run check` ok, owner's untracked files untouched. ADR-0030, `docs/contracts/developer-api.md`. Not deployed. |
| T28b Bill early-closed speech streams | OPUS xhigh | in progress (branch `dev-keys`) | |
| T29 to T35 | see tasks.md | not started | |

## Blocked on the owner
- Cloudflare AI Gateway credits for Ember.
- Approval to deploy the Neurawaves developer keys (T28) and the studio (T22, T23).
- X, LinkedIn and Bluesky apps with OAuth credentials; the Tavily key as a secret.
- TikTok and YouTube audits, and Reddit API access.
- Devpost registration, and the Kiro credit form (due Dec 1).

## Measurements
(Render speed, memory, parity SSIM, cue error and eval pass rates go here as they are measured.)
- T1 evaluate: a 201-node scene with expressions, springs and gradients takes 3.0 ms per frame after a 4.7 ms prepare (Node 26.8, i7-10750H, 164 draw ops per frame).
