# Receipt: lane F2, round 2/3 (Mac updater build-precedence analysis)

Supersedes round 1's `receipt.md`; that record remains at `9334733b` in history.

- **Worktree:** `~/orca/tmp/t3-updater-analysis-2`
- **Branch:** `t3-updater-analysis-2` (from `9334733b`, successor of lane F)
- **Head:** `9334733b0a157f290c3575068ce5ddc8b84fea8c`
- **Deliverable:** `t3-updater-analysis-2.md` (new) and this receipt. No existing file modified.
- **Code changed:** none. Analysis and recommendation only.
- **Pushed:** nothing (no push, no upstream, per the brief).

## What was done

1. Confirmed the head and that round 1's cited lines belong to `00715fee`, which is
   not an ancestor (`git merge-base --is-ancestor 00715fee HEAD` → exit 1).
2. Re-read the actual head sources: `shared/updates.js` (573 lines),
   `shared/selfupdate.js` (334 lines), `shared/test/updates.js:180-279`,
   `shared/test/selfupdate-download.js:100-174`, `shared/about.js:44-73`,
   `mac/build-app.sh`, `mac/main.js:1472`, `mac/mesh/main.js:1509`.
3. Ran `node shared/test/updates.js` → `updates: ok`.
4. Evaluated the three pairs with `compare()` / `installedVersion()` on this head:
   `v3.3.4-173` → +1 (offered), `v3.3.5-1` → -1 (silent skip),
   `v3.3.3-500` → +1 (offered).

## Verified lines (this head)

- `updates.js:106-116` parse · `:120-153` compare · `:126` build-first · `:127-130`
  marketing · `:149-152` build tiebreak · `:155-164` installedVersion · `:338`, `:359`,
  `:365`, `:384-395`, `:396-403` check/error · `:469`, `:482` install transaction.
- `selfupdate.js:192-198`, `:202`, `:219`, `:268-284` (`:282-283` short-version exact
  match; no `CFBundleVersion` read).
- `about.js:52-57` · `build-app.sh:11`, `:172`, `:207-208`, `:268-269` ·
  `mac/main.js:1472` · `mac/mesh/main.js:1509`.
- `shared/test/updates.js:24`, `:206-213`, `:218-225`, `:267-276` ·
  `shared/test/selfupdate-download.js:100-103`, `:116-120`, `:155-158`.

## Result

The round 1 SHOULD rule is vacuous for both bad pairs (both are "canonical
comparable"), does not address the hotter-bundle path, and leaves the silent skip.
The revised rule keeps both keys as vetoes, reports conflicts, and makes the install
gate an exact identity check.
