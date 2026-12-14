# Lane Y receipt: iOS About links name the fork

- Worktree: `~/orca/tmp/t3-ios-about-fork`
- Branch: `t3-ios-about-fork`
- Base: `local/release-168-integrated` at `c29b69c9`
- Head: this commit (one commit on the base)
- Lane: Y, writer SubQ Savant, round 1/3, severity High

## Bug

`ios/TwinDesk/UI/Pages.swift` `AboutView` opened `github.com/InukaAsith/TwinDesk`
(upstream) for Source code, Releases and Report a problem, while the Android handset
About already names the fork. Fork installs come from `github.com/alexfoxtm/TwinDesk`
(AGENTS.md § 1.5).

## URLs changed

| Row | Before | After |
|---|---|---|
| Source code link | `https://github.com/InukaAsith/TwinDesk` | `https://github.com/alexfoxtm/TwinDesk` |
| Releases link | `https://github.com/InukaAsith/TwinDesk/releases` | `https://github.com/alexfoxtm/TwinDesk/releases` |
| Report a problem link | `https://github.com/InukaAsith/TwinDesk/issues` | `https://github.com/alexfoxtm/TwinDesk/issues` |
| Source code hint text | `github.com/InukaAsith/TwinDesk` | `github.com/alexfoxtm/TwinDesk` |

Kept upstream on purpose, as on the Mac (`shared/about.js`) and the handset: the
credited portfolio (`inukaasith.vercel.app`) and the licence (`.../blob/main/LICENSE`).

## Fixture

`mac/test/about-fork-link.js` `facts()` now reads the iOS `AboutView` and the handset
`AboutPage`, and `check()` refuses any upstream GitHub URL there except the credited ones.

- iOS About GitHub URLs: 4, upstream 1 (licence only)
- Handset About GitHub URLs: 4, upstream 2 (upstream releases row + licence)
- TV About upstream: 0

Before the fix (Pages.swift stashed): `node mac/test/about-fork-link.js` -> exit 1,
`AssertionError: iOS About source link names the fork` (actual upstream, expected fork).
After: `about-fork-link: ok` -> exit 0.

## Extensions

`ios/Share` and `ios/Broadcast` carry no About text and no project URL (only Apple's
plist DTD). Nothing to fix there.

## Observed, out of lane

`ios/tools/altstore-entry.sh` still downloads the IPA from `InukaAsith/TwinDesk`
(upstream). That is a distribution tool, not About UI, so it is left for its own lane.
