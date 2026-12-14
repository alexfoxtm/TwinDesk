# Receipt: rollback inventory round 1/3

- Lane: read-only inventory of `~/orca/workspaces/twindesk-168` + lane tip `cbc659e9`.
- Worktree: `~/orca/tmp/t3-rollback-inventory`, branch `t3-rollback-inventory`,
  base `local/release-168-integrated` (`c29b69c9`).
- Files added (2, new only): `rollback-inventory-168.md`, `receipt.md`.
- No existing file modified. No push, no upstream, no install, no signing.
- Methods (all read-only): `ls`/`du`/`stat`, `shasum -a 256` on the APK and IPA
  only, `codesign -dvvv` + `codesign --verify --deep --strict` (verify-only),
  `plutil -p`, `unzip -l`/`-p` into a temp dir (removed), `git show`/`git log -S`.
- Result: 4 artifacts inventoried; fixture covers all 4 classes; zero gaps
  either direction. 170 IPA present, sha `fcdf38ac…8ec6dd`; no earlier sha
  record found, value recorded as baseline.
