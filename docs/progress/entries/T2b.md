# T2b, 2026-11-15 (Opus 5.5, xhigh): worker module registration for parallel renders

Branch `task/t2b-workers`, worktree `/home/hassenhamdi/.kiro/crew/workspace/omni-worktrees/t2b-workers`.

## What was wrong
A render worker thread starts with empty registries. It imported only the render code and, for a module source, the scene module. An in-memory composition travels as JSON, and `parse()` validates node types as it parses, so the first `text`, `row` or `fx.*` node failed with `OMNI_CORE_UNKNOWN_NODE_TYPE`. Relations on built-in nodes (a `layout` field, no container type) would have been worse: no error, and the worker would draw without the layout pass. File-backed Lottie and LUT bytes, given to the main thread with `loadVectorAssets` or `provideAsset`, never reached the workers either.

## Design
- **Worker modules** (`packages/render/src/parallel/modules.ts`): `registerWorkerModule(url)` keeps an ordered, de-duplicated list of absolute URLs. `workerModules()` reads it. The pool sends the list to every worker, and the worker imports each module in order before it loads the composition. Bare package names are refused (`OMNI_RENDER_BAD_OPTIONS`), because they do not resolve from `packages/render` under pnpm. A non-string is ignored, for bundles without `import.meta.url`; browsers have no render workers. The file is Node-free, so both entries export it.
- **Packages add themselves**: each entry calls `registerWorkerModule(import.meta.url)` next to its registrations, so importing the package is enough. That covers `@omni/text` (`src/index.ts`, the Node entry that also sets the font source), `@omni/layout`, `@omni/speech`, `@omni/vector` and `@omni/vector/node`. The entry module is registered rather than the file that calls `registerNodeType`, because the entry carries every side effect: fonts, drawers, the layout pass and the path interpolator.
- **Assets that drawers load**: drawer `prepare` hooks already run in every worker's renderer, so data: Lottie assets are parsed per worker once the drawer is registered there. For file-backed assets, `registerAssetLoader(loader)` (Node, `src/assets.ts`) runs in `createFrameRenderer` after image loading, in the main thread and in each worker. `@omni/vector/node` registers one that reads Lottie and LUT files relative to `assets.baseDir`. It skips sources this thread already has, so bytes given with `provideAsset` still win in the main thread.
- **The guard, so a forgotten registration fails loudly** (`src/parallel/worker-check.ts`): the main thread lists every non-built-in node type the composition uses, plus the layout pass when any node has `layout` input. Each entry carries the module that registered it in the main thread and the first node using it. The worker checks the list after importing the worker modules. For a JSON source the check runs before `parse`; for a module source it runs after the import, since that module may register types itself. A miss throws `OMNI_RENDER_WORKER_MODULE`, for example: `Render workers do not know node type "fx.glow", used by node "root/fx.glow-0". In the main thread it comes from @omni/vector (file:///…/packages/vector/src/effects/registry.ts), which is not a worker module.` The hint gives the fix: `registerWorkerModule(import.meta.url)`, a module source, or one worker.
- **Naming the package**: core now records, when a type is registered, which module made the call. It reads the call stack (`packages/core/src/caller.ts`: the first frame outside `registry.ts` and `caller.ts`) into `NodeType.origin` and `registry.layoutPassOrigin`. Built-in types get no origin. The worker maps the origin to the nearest `package.json` name, and only on the error path. This is best effort, used for messages only; an unreadable stack prints "an unknown module".

## Decisions
- One explicit call per package entry was chosen over origin-driven auto-import. Importing the origin module would be wrong: for text it is `api.ts`, which registers the type but not the font source. Declaring a module on each `NodeTypeDef` would also not cover drawers, the layout pass or the interpolator. The guard is what makes a forgotten call impossible to miss.
- `@omni/layout` now depends on `@omni/render` directly, to call `registerWorkerModule`. It already reached render through `@omni/text`, and both packages sit on the same layer.
- The check covers node types and the layout pass. Custom-op and scope drawers still fail at draw time with `OMNI_RENDER_NO_DRAWER`; every current package registers them in the same entry as its node types.
- `@omni/scene` installs the "omni" expression language but does not add itself yet, so its in-memory compositions with workers still need a module source. The CLI already renders JSON scenes through a module source. This is listed under follow-ups rather than done here, because scene would need a new dependency on render.

## Measurements
`pnpm -s omni render examples/spine/vector.ts -o <out> --lossless --hashes --json` (300 frames, 1280x720, libx264rgb at qp 0), with nothing else rendering:

| workers | wall (render result) | wall (process) | ms per frame (wall) | per-frame draw mean | peak RSS (process) | ffmpeg concurrent RSS |
|---|---|---|---|---|---|---|
| 1 | 264.5 s | 265.3 s | 881.6 | 869 ms | 311 MB | n/a |
| 3 | 146.6 s | 147.5 s | 488.6 | 1006 ms | 632 MB | 482 MB |

- That is a 1.80x speedup at 3 workers. Each frame draws about 16% slower when 3 threads share the CPU and memory bandwidth.
- The renderer's 300 SHA-256 frame hashes are identical between the two renders.
- `ffmpeg -i <out> -f framemd5 -pix_fmt rgb24` of both files gives 300 identical lines (timestamps, sizes and MD5s).

## Tests
- `packages/render/src/parallel/modules.test.ts`: list order, repeats and bare-name refusal; expectations with origins; the missing-type and missing-layout-pass errors, naming the type, the node and `@omni/render`; and a real 2-worker render of an unregistered type, which fails with `OMNI_RENDER_WORKER_MODULE` before CanvasKit loads.
- `packages/core/src/caller.test.ts`: origins of a registered type and of the layout pass; none for built-ins.
- `packages/text/src/parallel.test.ts`: Latin and Arabic text, a rotation keyframe and kinetic word units, 6 frames at 240x120.
- `packages/layout/src/parallel.test.ts`: a row with an animated child, plus relations on text and rect nodes, 6 frames.
- `packages/vector/src/parallel.test.ts`: a wipe transition, a path morph, glow over a data: Lottie, and a mask over a file-backed Lottie read by the asset loader, 6 frames at 160x90.
- The text, layout and vector tests render with 1 and 2 workers to PNG sequences, and assert 6 distinct frame hashes that are equal between the runs. With vector's `registerWorkerModule` line commented out, the vector test fails with the `fx.glow` message quoted above.
- `packages/speech/src/package.test.ts`: speech's and text's entries are worker modules.

## Checks (final tree)
- `pnpm -r typecheck`: pass.
- `pnpm -r test`: exit 0 in 207 s, 15 projects, 1,256 passed and 7 skipped.
- `pnpm lint`: 654 files, no findings.
- `pnpm check:licenses`: 100 packages, all allowed; `THIRD_PARTY_LICENSES.md` unchanged (no new third-party dependency).

## Shared files changed
- `packages/core/src/registry.ts` and the new `packages/core/src/caller.ts`: `NodeType.origin` and `NodeTypeRegistry.layoutPassOrigin`.
- `packages/layout/package.json` and `pnpm-lock.yaml`: the `@omni/render` workspace dependency.
- `docs/agents/errors.md`: `OMNI_RENDER_WORKER_MODULE`, and a line on `OMNI_RENDER_BAD_OPTIONS`.
- `docs/agents/text.md`: removed the "JSON sources cannot render text" limit.
- `docs/agents/vector.md`: file-backed assets.

## Docs
- `docs/agents/render.md`: a new "Worker modules" section under Parallel rendering.
- Package READMEs: render, text, layout, speech and vector.

## Follow-ups
- `@omni/scene` should call `registerWorkerModule(import.meta.url)`, which needs a dependency on `@omni/render`. The worker guard could also compare expression languages, which today fail in core with `OMNI_CORE_EXPR_LANG`.
- Math, physics and the packs should call `registerWorkerModule` from their entries when they register node types (T2b's task text already says so).
- The guard could also list the custom-op and scope-drawer kinds the composition's types emit, for a package that registers drawers in a module other than its node types'.
- `scripts/verify-chunks.ts` could accept an in-memory composition (JSON), now that workers can render one.
