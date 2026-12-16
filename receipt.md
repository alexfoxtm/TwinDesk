# Receipt

- Task: TwinDesk SubQ writer audit, round 1/3. Upstream-link sweep of About/help/guide/onboarding strings.
- Date: 2026-12-14
- Branch: `t3-about-sweep`
- Worktree: `~/orca/tmp/t3-about-sweep`
- Base: `local/release-168-integrated`
- Head SHA audited: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80` (`Merge branch 't3/e9c8be09' into local/release-168-integrated`)

## Commands run

```
git worktree add -b t3-about-sweep ~/orca/tmp/t3-about-sweep local/release-168-integrated
git rev-parse HEAD
rg -n -i 'inukaasith|macshare://|duodesk|0xcodez' mac ios android android-tv web shared
rg -n 'macshare://'
rg -n 'macshare' mac ios android android-tv web shared mac-helper
rg -n 'Inuka|inuka' mac ios android android-tv web shared
rg -n 'github\.com' mac ios android web
rg -n 'android:scheme' android/app/src/main/AndroidManifest.xml android-tv/app/src/main/AndroidManifest.xml
rg -n 'CFBundleURLSchemes|CFBundleURLTypes' mac/Info.plist ios/TwinDesk/Info.plist ios/Share/Info.plist
rg -n 'new Updates\(|repo:' mac shared web ios android android-tv
rg -n 'brew install' .
```

Plus reads of `AGENTS.md`, `shared/about.js`, `mac/ui-about.js`, `mac/test/about-fork-link.js`, `mac/test/fork-isolation.js`, `shared/updates.js`, `shared/web/webpush.js`, `shared/ui-updater-modal.js`, `web/app.js` (About, downloads, IPA lookup), `ios/TwinDesk/UI/Pages.swift` (About), `ios/TwinDesk/Core/Updates.swift`, `android/app/src/main/java/com/twindesk/android/MainActivity.kt` (About), `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt` (`about()`), `android-tv/.../AboutVersion.kt`, `docs/guide/`, `README.md`, `PRIVACY.md`, `SECURITY.md`, `UPSTREAMS.md`.

## Result

- macOS: clean of unlabelled upstream links. Upstream appears only in the labelled "Upstream releases" row and in author/licence/sponsor credits. `macshare://` is not registered or dispatched.
- iOS: leak. About source, releases, issues and licence all open `InukaAsith/TwinDesk` (`ios/TwinDesk/UI/Pages.swift:963-966, 983-990, 1032-1033`) while the updater uses `alexfoxtm/TwinDesk`.
- Android phone: clean. About source and releases are the fork; upstream is only the labelled row and licence credit.
- Android TV: clean. About is inert (no Intent/URI opener), Source fact is the fork, and the only upstream token is the "Copyright © 2026 inukaasith" text line.
- Web: leak, worst. About source/issues/licence, the landing and About download card, the IPA lookup and the Android download all point at upstream.
- Shared latent: `shared/updates.js:17` default repo, `shared/ui-updater-modal.js:223` fallback, `shared/web/webpush.js:24` push subject.
- Docs: `PRIVACY.md:103` and `SECURITY.md:6` route users upstream.

## Verification

- No build or test suite run: this was a read-only audit with no code change.
- Every verdict is a line in the tree read directly, not an inherited report.
- No push, no merge, no devices, no signing, no network writes.

## Files written

- `about-fork-link-sweep.md`
- `receipt.md`

No other files were created or modified in the worktree.
