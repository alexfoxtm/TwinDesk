# Receipt — SubQ writer docs, round 1/3: About fork links and iOS translations

- Worktree: `~/orca/tmp/t3-docs-about-rows`
- Branch: `t3-docs-about-rows`, base `742fb1fc`
- Changed: `docs/tests.md` (two rows added in Existing coverage), this receipt. No other file.

## Read

- `2362f144` on `t3-ios-about-fork`: `mac/test/about-fork-link.js` and `ios/TwinDesk/UI/Pages.swift`, plus the commit message and its receipt.
- `28c3e6dd` on `t3-ios-i18n-fix`: `ios/Broadcast/SampleHandler.swift` and the `shared/test/ios-i18n.js` scanner, plus the commit message.

## Rows

1. **About fork links** (added, `existing`): the extended fixture now also reads the iOS `AboutView` and the Android handset `AboutPage`. It requires the iOS source, releases and issues links, and the Source code hint, to be the fork; keeps only the credited upstream licence upstream; and refuses any other upstream GitHub URL in the iOS About. It requires the handset Source code row to be the fork and allows upstream only for the different-app releases row and the credited licence. It also checks the Mac and TV About, and has a failing case for an upstream Mac, TV, iOS or handset link.
2. **iOS translations** (added, `existing`): the `tr()` fix puts each Broadcast end message back as a visible `tr("…")` literal at its call site and passes the translated string to the `NSError`. The row describes what `ios-i18n.js` asserts: every `tr()` text in TwinDesk, Share, Broadcast and the web pages has a translation in each of the 8 catalogs, with the same placeholders and no extra entry, plus the picker, the extensions' catalogs, the lproj strings and the Hebrew checks.

## Run

- `node mac/test/about-fork-link.js` in a `2362f144` tree: `about-fork-link: ok`, exit 0.
- `node shared/test/ios-i18n.js` in a `28c3e6dd` tree: `ios-i18n: 1193 texts in 8 languages, placeholders checked`, exit 0.
- The 17 sibling i18n suites (`shared/test/i18n*.js`, `android-i18n.js`, `web-i18n.js`): 17 pass, 0 fail.

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `scope: docs - 26 files, 26 reachable, 0 not`
