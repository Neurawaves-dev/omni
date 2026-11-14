# Omni: guide for agents

Omni is an open-source engine and kit for programmatic motion, video and audio. Coding agents drive it, and it runs live voice lessons in which every visual lands on the spoken word. It is a Neurawaves product under Apache-2.0.

## Read only what your task needs

1. Find your task ID in `.kiro/specs/omni/tasks.md` and read that task.
2. Read only the requirement IDs and design sections the task cites, in `.kiro/specs/omni/requirements.md` and `.kiro/specs/omni/design.md`.
3. Read the steering files in `.kiro/steering/`. Always read `agent-loop.md` (how to work here) and `tech.md` (stack and hard rules). Read `structure.md` before creating files and `product.md` when a product decision comes up.
4. Read the `README.md` of every package you touch.
5. Use `docs/research/2026-11-14-motion-research.md` when your task involves briefs, quality checks, themes, social platforms or model choice.

Do not read the whole spec unless your task tells you to.

## Commands

- `pnpm install`
- `pnpm -r typecheck`
- `pnpm -r test`
- `pnpm lint`
- `pnpm -F @omni/<package> test`

## Hard rules

- Never push, deploy, publish or post anywhere. The conductor does that after review.
- Never open, print or copy `.env`, `.dev.vars`, key files or any credential store.
- Never name the company behind Neurawaves voices in code, UI, docs, tests, fixtures or media. Write "Neurawaves".
- Write our own engine code. Ideas from GSAP, Remotion or HyperFrames are fine, but their code and GSAP itself are not.
- Add no dependency under GPL, AGPL, SSPL, BUSL, a non-commercial license or no license. MPL-2.0 is allowed only unmodified. ffmpeg runs as an external process.
- Code that evaluates or draws frames never reads the wall clock and never uses unseeded randomness.
- This machine has 11 GB of RAM with about 3 GB free. Run one heavy process at a time: one headless browser, one ffmpeg encode, and vitest with at most 2 workers.
