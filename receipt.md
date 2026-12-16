# Receipt: lane M2 iOS i18n fix

- Worktree: `~/orca/tmp/t3-ios-i18n-fix`
- Branch: `t3-ios-i18n-fix` (from `local/release-168-integrated` at `c29b69c9`)
- Fix head: `28c3e6dde1846da8045b2653185f80b697992c48`
- No push, no upstream, no devices.

## Before

`node shared/test/ios-i18n.js` on `c29b69c9` → **exit 1**

```
AssertionError: no text the app no longer uses in zh-CN
+ [
+   'Open TwinDesk and connect to a computer, then share the screen again.',
+   'Stopped from the computer.',
+   'TwinDesk stopped sharing the screen.'
+ ]
- []
```

## What was stale

Nothing in the catalogs. All eight `ios/TwinDesk/Lang/*.json` carry those three keys, and each
key is byte-identical to the current English literal in `ios/Broadcast/SampleHandler.swift`
(checked programmatically; zero near-matches). Each language had exactly these 3 extras and 0
missing keys.

The real cause is commit `1ccf3aa6` ("Broadcast: a stale session's callbacks change nothing"):
it replaced `tr("…")` at the four `end()` call sites with `end(code, "…")` plus `tr(message)`
inside `finish()`. `shared/test/ios-i18n.js` scans Swift source for `tr("` literals, so those
three texts (four call sites) became invisible to it and were reported as unused.

## Fix

`ios/Broadcast/SampleHandler.swift`: wrap each of the four literals in `tr()` at its call site
and pass the already-translated message to the `NSError` in `finish()` (the runtime text is
unchanged). The test's contract — every translated literal is a visible `tr("…")` key and the
catalogs match exactly — holds again. `xcrun swiftc -parse ios/Broadcast/SampleHandler.swift`
→ exit 0.

## After

- `node shared/test/ios-i18n.js` → **exit 0**, `ios-i18n: 1193 texts in 8 languages, placeholders checked`
- Sibling i18n and related tests, all **exit 0**:
  `i18n`, `lang-pick`, `i18n-callaudio`, `i18n-mac`, `i18n-mac-features`, `i18n-mac-general`,
  `i18n-mac-shell`, `i18n-player-owners`, `i18n-phone-errors`, `i18n-hud`, `i18n-callpop-owner`,
  `i18n-update-notifications`, `android-i18n`, `web-i18n`, `traymenu`, `packaging`, `fork-scheme`
  (the Electron window tests were not run: `mac/node_modules` is not installed in this worktree).
