# Receipt — lane O installer/fork-origin baseline (round 1/3)

- Base: `local/release-168-integrated` @ `c29b69c9` (merge branch t3/e9c8be09).
- Worktree: `~/orca/tmp/t3-installer-baseline`, branch `t3-installer-baseline`.
- Read-only: ran tests only; no source file modified. Only new files: `receipt.md`, `BASELINE-installer-fork-origin.md`.
- No push, no upstream contact, no install, no devices. Fixtures used disposable checkouts/stubs only.
- Note: `shared/test/selfupdate-mac-check.js` and `shared/test/selfupdate-mac-version.js`
  (the maccheck fixtures from lane-A branches `t3-maccheck-*`) do not exist at this base,
  so they have no baseline result here.
- Note: `shared/test/iossign.js` failed once under `node --test` (whole-file `test failed`,
  no assertion detail) on the first run, then passed 8/8 reruns and passes under plain `node`.
  Treated as a flaky/environmental one-off, not a real failure. No fix attempted (read-only lane).
