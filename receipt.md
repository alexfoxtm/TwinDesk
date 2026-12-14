# Receipt — lane P (writer, round 1/3, docs-only one-liner)

- Scope: docs-only one-liner in `docs/architecture.md` (line 25) + this receipt.
- Change: line 25 named only the phone gradle file; added the
  `android-tv/app/build.gradle.kts` reference in the same link style and
  noted the `100000 + forkBuild` `versionCode` rule covers phone and TV.
- Drift source: lane H audit, branch `t3-tv-android-audit`, commit 59a36e43 —
  phone `android/app/build.gradle.kts:25-26` and TV
  `android-tv/app/build.gradle.kts:37-38` share the rule.
- No code touched. No push, no upstream.
