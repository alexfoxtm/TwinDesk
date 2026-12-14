# ios-i18n coverage of the zh-TW ported keys (read-only, round 1/3)

Does `shared/test/ios-i18n.js`, after the M2 fix `28c3e6dd`, actually cover the keys the
zh-TW port (`a758c50b`, ported as `f74a3287`) added, on every platform (iOS / mac / web /
Android), or do they slip through?

Base `af6eaabd`; worktree `~/orca/tmp/t3-zhtw-cover` (branch `t3-zhtw-cover`). No file
outside this audit and `receipt.md` was changed.

## The assertion path in `shared/test/ios-i18n.js`

Key sources, `keys()` (lines 44-66):

- Swift `tr("…")` literals in `ios/TwinDesk`, `ios/Share` and `ios/Broadcast`
  (line 46; `I18n.swift` skipped at 47; a `\( … )` key is rejected at 51).
- The Android web pages the iPhone shows, `android/app/src/main/assets/web`:
  `t('…')` in JS (58), `data-i18n`, `aria-label`, `placeholder` in HTML (60-62).

Then, per language (77-92), with `zh-TW` in `LANGS` (76):

- forward, line 79: every scanned key has a `zh-TW` entry;
- reverse, line 80: the `zh-TW` catalog has no key the scanner did not find;
- value, placeholders and no leftover `|` context (82-84).

Native resources (102-120), `zh-Hant.lproj`: `Localizable.strings` against the
`Intents.swift` titles, `AppShortcuts.strings` against the Siri phrases,
`InfoPlist.strings` against the `NS*UsageDescription` keys (114); one
`${applicationName}` per phrase (117); the Share sheet's `CFBundleDisplayName` (119).

## Per platform

| Platform | Covered by `ios-i18n.js`? | Path or hole |
|---|---|---|
| iOS | **YES** | JSON catalog through lines 79-84; `zh-Hant.lproj` through 114-119. `--keys` now lists both Broadcast end texts, and `zh-TW.json` translates them. |
| mac | **NO** | The file never reads `shared/lang/zh-TW.js` or `mac/locales/zh-Hant.lproj`. Covered by `shared/test/i18n.js:67-79` and `shared/test/i18n-mac.js:100-107`. |
| web | **NO** | It never reads `web/lang/zh-TW.js`. Covered by `shared/test/web-i18n.js:54-66`. |
| Android | **NO** | It reads only the Android web assets, as a key source for iOS. `android/.../assets/i18n/zh-TW.json` and `values-b+zh+Hant/strings.xml` are covered by `shared/test/android-i18n.js:73-89`. |

So the answer to "every platform" is no for this one file, yes for the suite: at
`af6eaabd` all four platform tests include `zh-TW` and exit 0 (`ios-i18n` 1193 texts,
`android-i18n` 1716, `web-i18n` 630, `i18n` 3185 catalog entries).

## What the M2 fix changed

`1ccf3aa6` moved `tr()` from the Broadcast `end()` call sites into `finish()`, so the three
English end texts were no longer `tr("…")` literals: the scanner dropped them, and line 80
failed for every language because the catalogs still carried them. `28c3e6dd` wraps each
literal in `tr()` at its call site and passes the translated message to the `NSError`.
Verified: the keys are in `--keys` output again, and `zh-TW.json` has both.

## Holes (none is an active miss for the ported keys)

1. **Scope.** `ios-i18n.js` is the iPhone app's test. A key missing only from the mac, web
   or Android catalog is invisible to it; that is what the three sibling tests are for.
2. **Documented exemption.** `shared/test/i18n.js:71` exempts `zh-TW` (with `pt-BR`, `he`)
   from the reverse assertion. The 47 extra `zh-TW.js` keys are still checked for a value
   and placeholders (76-79). The comment says why: these catalogs translate UI strings not
   yet listed in `en.js`. Every `en.js` key is present in `zh-TW.js` (67-75).
3. **One-way `lproj` check.** Line 114 only looks for missing texts; a stale extra
   `zh-Hant` string would pass. Today there are none: 11/6/9 entries for 11/6/9 wanted.
4. **Dynamic `tr()`.** `tr(variable)` sites (`ios/TwinDesk/UI/DeckView.swift:25,207,1788,
   1997,1999,2006-2007`, `ios/TwinDesk/Core/Peer.swift:529`) bypass `keys()`. Only the
   reverse assertion guards their catalog entries; all catalogs pass, so no ported key is
   an orphan today.

## Verdict

**ACCEPT, no fix.** Every platform has a test that includes `zh-TW` and passes, and no
ported key is missing or orphaned. Point 2 is the only durable gap worth a separate,
non-zh-TW cleanup (list the extra keys in `en.js`, then drop the exemption); it is not
this port's regression.
