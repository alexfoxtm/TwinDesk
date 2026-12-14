# Receipt: About/update version identity and release notes

- Branch: `t3/d2b3f1d4`
- Base: `9b06abbca0786e43c7541bbecde54b382649d3a8` (coordinator)
- Code commit: `56ceceb74c6446703185d3434c122a362cf3b277`
- Head: the commit that adds this receipt on top of the code commit (`git log -1`).
- Scope: fork only; no push, merge, CI, release build, signing, install, device or
  network use; no pairing or permission change; no metadata or version bump.

## What was checked

- **Release notes in the UI.** The only release-notes UI in the tree is the Mac's
  update page: `shared/ui-updater-modal.js` (`parseMarkdownNotes`, `show`) fed from
  `shared/updates.js` (`releaseNotes: String(r.body || '')`). The iOS, Android and
  Android TV apps show no release notes at all (`grep releaseNotes` over their
  sources finds nothing), and `docs/i18n.md` already says release notes stay in
  their original language.
- **The pure notes formatter.** `formatReleaseNotes` in `shared/updates.js` is
  already covered by `shared/test/updates.js`: a long markdown body, HTML
  escaping, and the empty fallback.
- **Build identity.** `shared/about.js` reads the marketing version from
  `app.getVersion()` and the fork build from `ios/ForkBuild.xcconfig`
  (`forkBuild`); the Mac About page (`mac/ui-about.js`) shows the result.
  iOS (`ios/TwinDesk/UI/Pages.swift`) reads `CFBundleShortVersionString` and
  pads `CFBundleVersion` to three digits, with separate Version and Build rows in
  its "This app" card. Android (`MainActivity.kt`, About) shows
  `BuildConfig.VERSION_NAME (FORK_BUILD)`; Gradle already refuses anything but a
  single build in 1–9999 (`android/app/build.gradle.kts`), and `ForkUpdate.kt`
  accepts only that same range.

## Gap

- **Behavior: none.** Every page shows the marketing version and the fork build
  from their own metadata source, and none fabricates a missing one; an absent
  build adds nothing, and Android cannot compile with an invalid one.
- **Coverage: two gaps, now closed.** Nothing tested the version formatter, and
  nothing ran the update page itself (its `parseMarkdownNotes` copy was
  untested). `shared/about.js` now builds the fact through the pure
  `versionLine(version, build)`, which is exported and tested; the page script is
  run as it ships with synthetic release objects. `shared/updates.js`,
  `Updates.kt` and `selfupdate.js` were not edited.

## Tests (logs in ~/orca/tmp, exit read from the log)

- `node shared/test/about-version.js` exit **0** (`t9-about-version.log`):
  19-case table plus independence checks; build `168`/`7`/`9999` show,
  `''`/`0`/`10000`/`-168`/`x`/`168.1`/missing never do, no version means no fact.
- `node shared/test/ui-updater-modal.js` exit **0** (`t9-ui-updater-modal.log`):
  the real page script in a fake document. `v3.3.4-172` and
  `Current: v3.3.4-168` are separate elements; a nameless release shows no
  invented version; an 80-item body stays whole; `''`, whitespace, `undefined`
  and `null` say there are no notes; `<img>`/`<script>` come out as text while
  markdown still formats.
- `node mac/test/about-fork-link.js` and `node mac/test/fork-isolation.js`
  exit **0** (`t9-mac-about-links.log`).
- `node --check` on the three changed files exit **0** (`t9-syntax.log`).

## Docs rows (kept here, not added to docs/tests.md)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| About version identity | The marketing version and the fork build are separate inputs, and a build is shown only when it is a real one | `3.3.4` + `168` is `3.3.4 (168)`, `7` is `(007)`, `9999` is `(9999)`; `''`, `0`, `10000`, a negative, `x`, `168.1` or no build gives plain `3.3.4` (no `000`, no `()`); a blank or missing version gives no fact, not ` (168)`; the version is never taken from the build nor the build from a version suffix | `shared/about.js` · `shared/test/about-version.js` | unit (node, synthetic metadata) | new |
| Update page release notes | The page shows the release's own version and the installed one as separate facts, never a made-up one, and renders the notes safely | `v3.3.4-172` and `Current: v3.3.4-168` in separate elements; a release with no version shows no `vundefined`/`v0`/`NaN` and no current pill; an 80-item body is whole; empty, whitespace, missing or null body says no notes; HTML is escaped to text while markdown still formats | `shared/ui-updater-modal.js` · `shared/test/ui-updater-modal.js` | unit (node, fake DOM, synthetic releases) | new |

## Notes

- The combined `3.3.4 (168)` hero is the identity convention on Mac, iOS and
  Android alike (the TV was split because it lacked the build entirely and could
  show an empty `Version `), so the phone pages were not restyled; iOS already has
  separate Version/Build rows. Android TV's `AboutVersion` is unchanged.
- `docs/tests.md` was not edited, per the brief. Both new files are under
  `shared/test/`, which the hosted Ubuntu job runs, and neither needs Electron,
  a device or the network.
