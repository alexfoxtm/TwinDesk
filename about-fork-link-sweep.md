# About / help / guide upstream-link sweep (round 1/3)

- Repo: TwinDesk fork, worktree `~/orca/tmp/t3-about-sweep`, branch `t3-about-sweep`
- Base: `local/release-168-integrated`
- Head SHA: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`
- Scope: user-visible strings in About, help, guide and onboarding across `mac/`, `ios/`, `android/`, `android-tv/`, `web/` (plus `shared/` where those apps load it).
- Method: `rg -i 'inukaasith|macshare://|duodesk|0xcodez'`, then triage each hit as user-visible leak, credited attribution, or non-UI. Read each platform's About implementation. Compared coverage with `mac/test/about-fork-link.js`.
- Audit only. No code changed, no push, no devices.

## Verdicts

| Platform | Verdict | Note |
|---|---|---|
| macOS | Clean | Fork is the source. Upstream appears only in the labelled "Upstream releases" row and licence/sponsor credits. `macshare://` is not registered or dispatched. |
| iOS | **Leak** | About names upstream as source, releases, issues and licence. Updater correctly uses the fork. |
| Android phone | Clean | About source and releases are the fork. Upstream only in the labelled row and licence credit. |
| Android TV | Clean | About is inert (no URL opener). Source fact is the fork. Only a copyright text credit. |
| Web | **Leak (worst)** | About source/issues/licence and the download card point at upstream, including upstream IPA/DMG/APK. |

"Credit" below means the named upstream author, portfolio, GPL licence text or sponsor page. The `about-fork-link` fixture's header treats those as separate credited items, not as the app's source. They are listed so the owner can decide, not counted as leaks.

## macOS

| file:line | String / link | Verdict |
|---|---|---|
| `mac/ui-about.js:69` | "Inuka Asith" / portfolio | Credit |
| `mac/ui-about.js:72` | Source code `github.com/alexfoxtm/TwinDesk` | Clean |
| `mac/ui-about.js:73` | All releases, "Downloads for this fork" | Clean |
| `mac/ui-about.js:74` | "Upstream releases" + "a different app" disclaimer | By design |
| `mac/ui-about.js:82` | Licence "Read" → upstream LICENSE | Credit; prefer the fork's LICENSE |
| `shared/about.js:16` | `sponsor` → upstream SPONSOR.md, used by `shared/ui-feedback.js:52` "Support TwinDesk" | Credit |
| `shared/about.js:17` | `licence` → upstream LICENSE | Credit |
| `mac/ipc.js:16`, `mac/mesh/ipc.js:15` | `upstream` releases key | By design |
| `mac/main.js:204`, `mac/mesh/main.js:184` | Comments: `macshare://` is upstream's, not registered | Clean |
| `shared/ui-updater-modal.js:215-232` | Internal `window.macshare` bridge name (not a URL scheme) | Clean |
| `mac-helper/Sources/macshare-*`, `shared/protocol.js:50` | Helper binary names and `macshare-sas-v1` label | Not user-visible |
| `mac/dmg/background.html:3` | DuoDesk / 0xCodez attribution in an HTML comment | Not user-visible |

No `macshare://` URL type, handler or intent filter exists. `ios/TwinDesk/Info.plist:30` registers `twindesk`; `android/app/src/main/AndroidManifest.xml:287` registers `twindesk` host `pair`.

## iOS

| file:line | String / link | Verdict |
|---|---|---|
| `ios/TwinDesk/UI/Pages.swift:963` | `github` = `https://github.com/InukaAsith/TwinDesk` | **Leak** |
| `ios/TwinDesk/UI/Pages.swift:964` | `releases` = upstream releases | **Leak** |
| `ios/TwinDesk/UI/Pages.swift:965` | `issues` = upstream issues | **Leak** |
| `ios/TwinDesk/UI/Pages.swift:966` | `licence` = upstream LICENSE | Credit; prefer the fork's LICENSE |
| `ios/TwinDesk/UI/Pages.swift:983` | Source code hint `github.com/InukaAsith/TwinDesk` | **Leak** |
| `ios/TwinDesk/UI/Pages.swift:986-987` | "All releases" hint "TwinDesk for macOS, Windows and Linux" → upstream releases | **Leak** |
| `ios/TwinDesk/UI/Pages.swift:989-990` | "Report a problem" → upstream issues | **Leak** |
| `ios/TwinDesk/UI/Pages.swift:1032-1033` | Licence "Read" → upstream LICENSE | Credit |
| `ios/TwinDesk/Core/Updates.swift:14-17` | Updater repo `alexfoxtm/TwinDesk` | Clean (contradicts About) |
| `ios/test/updates-fork.swift:78` | Test: an upstream link is refused for updates | Clean |
| `ios/tools/altstore-entry.sh:13,32` | Downloads and publishes upstream `TwinDesk.ipa` | **Leak in distribution tooling** |

The About screen has no fork source row at all, so a user reading "Source code" is sent to a different app's repository while the same app updates from the fork.

## Android phone

| file:line | String / link | Verdict |
|---|---|---|
| `android/app/src/main/java/com/twindesk/android/MainActivity.kt:2936` | "Inuka Asith" / portfolio | Credit |
| `android/app/src/main/java/com/twindesk/android/MainActivity.kt:2937` | Source code → fork | Clean |
| `android/app/src/main/java/com/twindesk/android/MainActivity.kt:2938` | Releases, "Downloads for this fork" → fork | Clean |
| `android/app/src/main/java/com/twindesk/android/MainActivity.kt:2939` | "Upstream releases" + disclaimer | By design |
| `android/app/src/main/java/com/twindesk/android/MainActivity.kt:2942-2943` | Licence "Read" → upstream LICENSE | Credit |
| `android/app/src/main/java/com/twindesk/android/Updates.kt:250-251` | Updater uses the fork repo | Clean |
| `android/app/src/test/java/com/twindesk/android/UpdatesReleaseTest.kt:115` | Test asset URL is upstream | Not user-visible |
| `android/app/src/main/assets/i18n/*.json` | Translations of the upstream disclaimer | By design |

## Android TV

| file:line | String / link | Verdict |
|---|---|---|
| `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt:325-346` | `about()` has no `Intent`, `startActivity`, `Uri.parse` or click listener | Clean: About is inert |
| `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt:344` | `fact("License", "GPL-3.0")` | Clean |
| `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt:345` | `fact("Source", "github.com/alexfoxtm/TwinDesk")` | Clean |
| `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt:346` | `text("Copyright © 2026 inukaasith")` | Text credit, no URL |
| `android-tv/app/src/main/java/com/twindesk/tv/AboutVersion.kt` | Version/build lines only | Clean |
| all `android-tv` Kotlin | No `github.com/InukaAsith` URL | Clean |

`mac/test/about-fork-link.js:41-74` covers this screen: fork Source fact, no upstream URL, and no browser route.

## Web

| file:line | String / link | Verdict |
|---|---|---|
| `web/app.js:2306`, `2309` | "by Inuka Asith", portfolio | Credit |
| `web/app.js:2310` | Source code `github.com/InukaAsith/TwinDesk` | **Leak** |
| `web/app.js:2311` | All releases → fork releases | Clean (inconsistent with 2310) |
| `web/app.js:2312` | Report a problem → upstream issues | **Leak** |
| `web/app.js:2320` | Licence → upstream LICENSE | Credit |
| `web/app.js:1272` | IPA lookup: `api.github.com/repos/InukaAsith/TwinDesk/releases` | **Leak** |
| `web/app.js:1288-1300` | Download card: `R` = upstream releases; macOS DMG, Intel DMG, Android APK, iPhone/iPad IPA | **Leak** |
| `web/app.js:1302` | "All releases" in the download card → upstream | **Leak** |
| `web/app.js:1693` | Android "Download" → upstream `releases/latest` | **Leak** |
| `web/app.js:1703` | Mac "Download" → fork releases | Clean (inconsistent) |
| `shared/ui-updater-modal.js:223` | Fallback release URL is upstream when `releaseUrl` is absent | **Latent leak** (Mac updater) |
| `shared/updates.js:17-19` | Default `REPO` is upstream; Mac passes the fork at `mac/main.js:1472` and `mac/mesh/main.js:1509` | **Latent leak** |
| `shared/web/webpush.js:24` | VAPID `SUBJECT` is upstream | Not UI; wrong contact URL |

`downloads()` is rendered on the landing page (`web/app.js:1076`) as well as About (`2323`), so the upstream binaries are offered before any About navigation.

## Docs and other user-facing guidance

| file:line | Text | Verdict |
|---|---|---|
| `README.md:9,159` | Names the fork and credits upstream | Correct |
| `README.md:48` | Describes upstream distribution | Context, correct |
| `PRIVACY.md:103` | "Questions about privacy: open an issue at `github.com/InukaAsith/TwinDesk/issues`" | **Leak**: sends fork users upstream |
| `SECURITY.md:6` | Report a vulnerability → upstream advisory page | **Leak**: reports land upstream |
| `shared/lang/pt-BR.js:3461`, `shared/lang/he.js:3086` | Orphan `brew install --cask inukaasith/twindesk/twindesk` translations (no English source key) | Low: dead unless re-added |

## Screens the `about-fork-link` fixture does not cover

The fixture covers Mac and Mesh About source rows, the shared/Mac link tables, and TV About. Not covered:

- iOS About (`ios/TwinDesk/UI/Pages.swift:962-1033`) — leaking.
- Android phone About (`android/.../MainActivity.kt:2936-2943`) — currently clean, never asserted.
- Web About, landing downloads and IPA lookup (`web/app.js:1272-1302, 2294-2323`) — leaking.
- Web Android download card (`web/app.js:1693`).
- Mac licence and sponsor rows, and the "Support TwinDesk" button (`shared/about.js:16-17`, `shared/ui-feedback.js:52`) — credited by fixture comment, not asserted.
- `shared/updates.js` default repo and `shared/ui-updater-modal.js` fallback.

## Recommended fixes (not applied)

1. **Web (worst):** in `web/app.js`, point `2310` and `2312` at the fork; make `1288-1302` and `1272` use the fork's releases (or drop the IPA link until the fork publishes one); change `1693` to the fork. Keep the credited "Made by" rows if desired.
2. **iOS:** in `ios/TwinDesk/UI/Pages.swift`, point `github`, `releases` and `issues` at `alexfoxtm/TwinDesk`; add a clearly labelled "Upstream releases" row if the upstream channel should stay; use the fork's LICENSE. Update `ios/tools/altstore-entry.sh` to the fork repo.
3. **Shared:** make `shared/updates.js` require an explicit repo or default to the fork; change the `shared/ui-updater-modal.js:223` fallback to the fork; change `shared/web/webpush.js:24` to a fork URL.
4. **Docs:** point `PRIVACY.md:103` and `SECURITY.md:6` at the fork's issue/advisory pages.
5. **Tests:** extend `mac/test/about-fork-link.js`, or add per-platform fixtures, to assert iOS, Android phone and Web About constants and the Web download card, so these rows cannot regress.
6. Keep the labelled upstream rows and the author/licence credits as they are unless the owner wants the fork's own licence and support pages everywhere.
