# Lane Y receipt: handset About fork links pinned

- Worktree: `~/orca/tmp/t3-handset-about`
- Branch: `t3-handset-about`
- Base: `local/release-168-integrated` at `c29b69c9`
- Head: this commit (one commit on the base)
- Lane: Y, writer SubQ Savant, round 2/3 (follow-up)

## Finding

`android/app/src/main/java/com/twindesk/android/MainActivity.kt` `AboutPage`
(line 2937 area) has 4 GitHub URLs, 2 of them upstream. The source and releases
rows already name the fork:

| Row | URL |
|---|---|
| Source code | `https://github.com/alexfoxtm/TwinDesk` |
| Releases | `https://github.com/alexfoxtm/TwinDesk/releases` |
| Upstream releases | `https://github.com/InukaAsith/TwinDesk/releases` |
| Licence | `https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE` |

The upstream releases row says it is a different app and is not installed as an
update, matching the Mac `upstream` key. The licence stays on the upstream
repository that owns the text, as on the Mac. No Kotlin URL changed.

## Fixture

`mac/test/about-fork-link.js` did not read the handset, so it could not catch a
regression there. `facts()` now pins `handsetSourceText` and `handsetAbout`, and
`check()` refuses any handset About GitHub URL other than the four above, pins
each row's opened URL, and keeps the expected upstream count at 2. Mutants prove
an upstream source, releases or licence link fails.

## Evidence

- Before: `node mac/test/about-fork-link.js` -> `about-fork-link: ok`, exit 0.
- With the handset source row changed to upstream in place: exit 1,
  `AssertionError: handset About Source code row shows the fork`.
- File restored, final: `about-fork-link: ok`, exit 0.
- No push, no install, no device work.
