# Omni

Programmatic motion, video and audio for coding agents, and live voice lessons where every visual lands on the spoken word. Open source under Apache-2.0, by Neurawaves.

Status: pre-alpha, in active development for Kiroween 2026.

- **Rendered mode (ALIVE):** write a composition in TypeScript or JSON, or narrate a script with cues, then render frame-accurate MP4, WebM, AV1, ProRes, GIF or PNG sequences.
- **Live mode (SALT):** a voice agent teaches while it writes, morphs and moves things on a canvas, in step with its words. You can interrupt it at any time, and publish the session as a video afterward.

Any topic (math, physics, code, data, product films, social shorts) in any style (built-in themes or one the model designs).

- Spec and design: `.kiro/specs/omni/`
- Guide for agents: `AGENTS.md`
- Progress: `docs/progress/STATUS.md`

## Development

Requires Node 22.18 or newer and pnpm.

```sh
pnpm install
pnpm -r typecheck   # TypeScript 7 (tsc --noEmit) in every package
pnpm -r test        # Vitest with fast-check, at most 2 workers, one package at a time
pnpm lint           # Biome
pnpm check:licenses # writes THIRD_PARTY_LICENSES.md and fails on a disallowed license
pnpm omni render examples/spine/shapes.ts -o out/shapes.mp4   # render the reference scene (needs ffmpeg)
```

There is no build step. Every package exports its TypeScript source (`"exports": { ".": "./src/index.ts" }`), and Node runs it directly with its built-in type stripping, so source files use `.ts` in relative imports, `import type` for types, and only erasable syntax (no `enum` or `namespace`). See `docs/agents/core.md` for the details. Commit with `sh scripts/commit.sh -m "T<id>: ..."`.
