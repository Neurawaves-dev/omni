---
inclusion: always
name: agent-loop
description: How build agents work on Omni, what done means, and how the conductor converges the build
---

# Agent loop

## Your task
- Work only on the task ID you were given. Read its cited requirements and design sections, not the whole spec.
- Deliver complete work, with no stubs, placeholders or TODOs for anything in scope. If something in scope cannot be finished, mark it BLOCKED in your entry with the reason, and finish everything else.
- Make routine judgment calls yourself and record them in your entry. Do not stop to ask, and do not stop to confirm a plan.
- Don't add features, files, docs or refactors the task did not ask for. If you notice useful work outside the task, list it under "Follow-ups" in your entry instead of doing it.
- When the task lists numbered deliverables, do them in that order and commit after each one.
- When the task is done and its checks pass, stop and report. Don't start extra rounds of review or hardening on your own, and don't launch reviewer sub-agents. The conductor runs independent reviews.

## Method
1. Write the tests first, including a property test for every correctness property your task lists.
2. Implement until they pass.
3. Run the real checks for every package you touched: `pnpm -F <package> typecheck`, `pnpm -F <package> test` and `pnpm lint`. A check that failed to start does not count.
4. For visual work, render the task's reference scene and a frame sheet into `out/`, then look at them.
5. Update the README of each package you changed, and any topic doc you affected.

## Done means
- Every "Done when" line of the task is true, and you can show the command output.
- Your task entry is written to `docs/progress/entries/T<id>.md`: what you built, decisions, measurements, checks with results, and follow-ups. Do not edit `docs/progress/STATUS.md`, `docs/progress/LOG.md` or `.kiro/specs/omni/tasks.md`; the conductor folds your entry into them when it merges.
- Local commits on your task branch with the message `T<id>: <one-line summary>`, made with `sh scripts/commit.sh -m "T<id>: <summary>"`. A plain `git commit` uses a private email that GitHub rejects on push. Commit at checkpoints along the way too, so a timeout loses little.

## Working in a task worktree
- When the conductor runs tasks in parallel, each task gets its own git worktree and branch (for example `/home/hassenhamdi/.kiro/crew/workspace/omni-worktrees/t3-text` on branch `task/t3-text`). Work and run every command there, never in the main checkout.
- Run `pnpm install` in your worktree before anything else.
- Stage files by name, or by your package's folder. Never run `git add -A` or `git add .`.
- If you need a shared file changed (another package, the root config, `docs/agents/INDEX.md`), keep the change minimal and mention it in your entry so the conductor can merge it.

## Final report
Your last message leads with the outcome. Then list the checks you ran and their results, measurements, files added or changed, anything blocked, and follow-ups. Keep it under 300 words.

## Conductor
- Picks the next ready tasks by dependency and free memory, usually one at a time.
- Re-runs the checks itself before accepting a task. A failed check reopens the task with findings.
- Refines each later task's details just before dispatching it, based on what has been built.
- Runs an independent review with fresh context at the end of each milestone. Its findings become new tasks.
- Considers the build converged when every task is done, all gates pass, two reviews in a row find nothing blocking, and benchmarks and evals are recorded. Deploying, publishing and making the repos public wait for the owner.
