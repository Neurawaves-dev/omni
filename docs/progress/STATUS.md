# Status

Updated by the conductor after each wave. Build agents update their own task's row.

| Task                           | Routing      | Status                                                 | Evidence                                            |
| ------------------------------ | ------------ | ------------------------------------------------------ | --------------------------------------------------- |
| T0 Spec, steering, guide       | conductor    | done                                                   | `.kiro/specs/omni/`, `.kiro/steering/`, `AGENTS.md` |
| T1 Tooling and core time model | OPUS max     | in progress                                            |                                                     |
| T2 Node renderer and encoder   | OPUS max     | waiting on T1                                          |                                                     |
| T3 Text and fonts              | OPUS max     | waiting on T2                                          |                                                     |
| T4 Layout                      | OPUS xhigh   | waiting on T3                                          |                                                     |
| T5 Browser backend and player  | OPUS xhigh   | waiting on T2                                          |                                                     |
| T6 to T27                      | see tasks.md | not started                                            |                                                     |
| T28 Neurawaves developer keys  | OPUS xhigh   | in progress (branch `dev-keys` in the Neurawaves repo) |                                                     |
| T29 to T35                     | see tasks.md | not started                                            |                                                     |

## Blocked on the owner

- Cloudflare AI Gateway credits for Ember.
- Approval to deploy the Neurawaves developer keys (T28) and the studio (T22, T23).
- X, LinkedIn and Bluesky apps with OAuth credentials; the Tavily key as a secret.
- TikTok and YouTube audits, and Reddit API access.
- Devpost registration, and the Kiro credit form (due Dec 1).

## Measurements

(Render speed, memory, parity SSIM, cue error and eval pass rates go here as they are measured.)
