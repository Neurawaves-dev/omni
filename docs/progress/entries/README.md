# Task entries

Each build agent writes one file here, `T<id>.md`, in its own task worktree: what it built, decisions, measurements, the checks it ran with their results, and follow-ups. The conductor merges task branches into `build` and folds each entry into `STATUS.md`, `LOG.md` and `tasks.md`, so parallel agents never edit the same progress files.
