# Receipt — lane N (read-only test baseline, round 1/3)

- Read `AGENTS.md` in the coordinator repo first.
- Created private worktree with `git worktree add -b t3-mesh-baseline ~/orca/tmp/t3-mesh-baseline local/release-168-integrated`.
- Ran tests only. No source file was modified; the only new files are `receipt.md` and
  `mesh-baseline-results.md` at the worktree root. No push, no upstream contact, no installs, no devices.
- `ws` was resolved via `NODE_PATH` from the coordinator repo root (`node_modules/ws` 8.18.0);
  nothing was installed into the worktree.
- Results committed on branch `t3-mesh-baseline`, not pushed.
