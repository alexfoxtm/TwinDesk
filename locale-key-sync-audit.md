# Locale key-set sync audit (read-only, round 1/3)

Base `962b448f`; worktree `~/orca/tmp/t3-locale-sync`, branch `t3-locale-sync`.
No file outside this audit and `receipt.md` was changed. No push.

## What a "same key set" can mean here

The catalogs are per-platform **subsets**, not copies. English is the key, and each
platform ships only the texts its own code shows:

| Store | Languages | Keys per language |
| --- | --- | --- |
| `shared/lang/` (Mac) | en + 8 | 3185 (he 4074, pt-BR 3768, zh-TW 3232) |
| `web/lang/` | 8 (no en file) | 630 |
| `ios/TwinDesk/Lang/` | 8 | 1193 |
| `android/app/src/main/assets/i18n/` | 8 | 1716 |
| `mac/locales/*.lproj`, iOS `*.lproj`, Android `values-*/strings.xml` | native labels | small, platform-specific |

Within a platform every language has exactly the same key set (`web`, `ios`, `android`
all 8 identical; `shared` de/es/ru/tr/zh-CN identical to en, he +889, pt-BR +583,
zh-TW +47 extras, zero missing). So the per-platform suites do keep each platform's set
in sync.

## Suites (all read from the exit code)

| Check | Exit | Pins |
| --- | --- | --- |
| `node shared/test/i18n.js` | 0 | en keys in every shared catalog, placeholders; he/pt-BR/zh-TW exempt from the reverse check |
| `node shared/test/web-i18n.js` | 0 | web code ↔ `web/lang/*`, both directions |
| `node shared/test/ios-i18n.js` | 0 | Swift `tr()` + web pages ↔ iOS JSON, both directions; `*.lproj` forwards |
| `node shared/test/android-i18n.js` | 0 | Kotlin `tr()` ↔ Android JSON, both directions; `values-*/strings.xml` forwards |

There is **no** cross-platform comparison test: no suite reads two platform catalogs and
compares them.

## Sample

All 8 languages behave the same, so one row covers them. Columns:
shared catalog · web catalog · iOS catalog · Android catalog · native labels.

**The 3 Broadcast end texts** (`ios/Broadcast/SampleHandler.swift`, `tr()` literals):

| Key | shared | web | iOS | Android | native |
| --- | --- | --- | --- | --- | --- |
| Open TwinDesk and connect to a computer, then share the screen again. | NO | NO | YES | NO | – |
| TwinDesk stopped sharing the screen. | NO | NO | YES | NO | – |
| Stopped from the computer. | NO | NO | YES | NO | – |

Verdict **YES** for the only platform that shows them (iOS 8/8). The NOs are not holes:
the text is used only by the Broadcast extension, and `ios-i18n` scans it.

**15 keys from `a758c50b`** (the zh-TW port). That commit is a whole-language port and adds
no English keys; its exact "15" is not recoverable from the tree, so this sample is the 15
native labels it added to the iPhone: 9 `InfoPlist` permission texts and 6 App Shortcut
phrases. (Its 43 native labels overall, and its 47 zh-TW catalog extras, were checked too.)

| Key | iOS 8/8 | Mac locale 8/8 |
| --- | --- | --- |
| 9 `NS*UsageDescription` from `InfoPlist.strings` | YES | 6 YES; `NSPhotoLibraryUsageDescription`, `NSPhotoLibraryAddUsageDescription`, `NSFaceIDUsageDescription` not a Mac permission |
| 6 `* with ${applicationName}` shortcut phrases | YES | not a Mac label |
| Android `values-*/strings.xml` (its own 17 labels) | – | 17/17 in all 8 |

Verdict **YES** where the key exists on that platform.

## Systematic hole (found)

The Mac catalog is never derived from Mac code. `shared/test/i18n.js` treats
`shared/lang/en.js` as the universe; no test scans Mac JS for `tr()` literals, unlike
iOS, web and Android. Proof:

- `mac/mesh/ui-start.js:362` uses `tr('Show fewer')` and `tr('Show {count} more', …)`.
- Neither key is in `shared/lang/en.js`.
- Only `he` and `pt-BR` translate them, as the exempt extras the reverse check ignores.
- `de`, `es`, `ru`, `tr`, `zh-CN`, `zh-TW` (and English) show English on the Mac mesh page.
- No suite fails. (A third literal, `${label}`, is dynamic, not a key.)

Two smaller one-way gaps: iOS/macOS `.lproj` and Android `values-*/strings.xml` are checked
for missing keys only, never for stale extras; and the three exempt shared catalogs are
never reconciled with `en.js`.

## Recommendation

- **FIX** the Mac gap: a Mac `tr()` source scan like the other three, or at least add the
  two `ui-start.js` keys to `en.js` and the six missing languages. Small and testable.
- **ACCEPT** the per-platform subset design and the platform-specific native labels; they
  are correct by design.
- Optional: prune or justify the 889/583/47 exempt extras, and assert no extras in the
  native label files.
