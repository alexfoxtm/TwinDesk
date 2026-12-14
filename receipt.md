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

---

# Round 2 (Y remainder): iOS About releases hint

- Worktree: `~/orca/tmp/t3-ios-about-2`
- Branch: `t3-ios-about-2`
- Base: `2362f144` (round 1)
- Lane: Y, writer SubQ Savant, round 2/3

## Changed

- `ios/TwinDesk/UI/Pages.swift`, the "All releases" row: hint
  `tr("TwinDesk for macOS, Windows and Linux")` -> `tr("Downloads for this fork")`,
  the wording the Mac and handset About use. The row opens the fork's releases, and the
  old hint named upstream's desktop-only set (the Windows and Linux hosts are retired
  in this fork, AGENTS.md § 1.2).
- The eight `ios/TwinDesk/Lang/*.json` catalogs: the old key removed, the new one
  translated (`shared/test/ios-i18n.js` requires both).

## Kept upstream-credited (per the Mac and iOS convention)

- Licence URL `github.com/InukaAsith/TwinDesk/blob/main/LICENSE` (line 966).
- Licence hint `Free and open source. Copyright © 2026 inukaasith` and the
  `Crafted with ☕ and ❤️ in Sri Lanka 🇱🇰` row (lines 1032-1033), as in `mac/ui-about.js`.

## Fixture

`mac/test/about-fork-link.js` now reads `iosReleasesHint`, `iosLicenceHint` and
`iosThanks`, refuses a hint that names upstream desktop platforms, requires the
author credit to stay, and proves each with a mutant.

- Before the fix (hint restored): exit 1, `iOS About releases hint names the fork`.
- After: `about-fork-link: ok`, exit 0.

## Observed, out of lane

`shared/test/ios-i18n.js` is already red at the base (`2362f144`) for three stale zh-CN
keys left by an earlier screen-sharing copy change (`Stopped from the computer.`,
`TwinDesk stopped sharing the screen.`, `Open TwinDesk and connect to a computer, then
share the screen again.`). Not this lane's copy; with the catalogs filtered to the keys
the app uses it passes (1190 texts, 8 languages), so this change adds no catalog
failure. Left for its own lane.
