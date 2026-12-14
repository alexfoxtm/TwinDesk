# Android: manual Stop/foreground replay and old Mac compatibility

- worktree: `~/orca/tmp/t3-android-stop`
- branch: `t3-android-stop-fence` (from `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`)
- head: `5a928e11c7acedafb22688631c04a8b55ba4e709` (this receipt is the commit after it)

## Entry points

- `Core.disconnect` (`Core.kt:870`) is the app's Stop/Disconnect: it invalidates Link's return
  intent, bumps `returnGeneration`, drops the saved return, clears `resumeHost` / `resumeLater` /
  `resumeUntil`, then queues `Link.disconnect` on Link's thread.
- `Core.onLinkClosed` (`Core.kt:1148`) re-arms the legacy resume on an accidental close:
  `resumeHost`, `resumeUntil`, or `resumeLater` in the background.
- `Core.resume` (`Core.kt:1445`) and `Core.foreground` (`Core.kt:459`) dial later through the
  `returnGeneration` admit fence added in `5132fef4`/`34e96dfb`.
- `Link.onWelcome` (`Link.kt:1898`) compares the welcome's `macId` with `host.id` when the dial was
  admitted, reclaiming, netem or embedded.

## Proven (each test failed before the fix)

1. **A late close after Stop arms another dial.** A close callback already queued on Link's thread
   runs after `Core.disconnect`. It set `resumeHost` (and `resumeUntil`), and `resume()` captured the
   already-bumped generation, so the fence admitted it and a socket opened.
2. **Foreground after Stop dials it.** In the background the same late close parked in `resumeLater`;
   the next `foreground()` dialed it.
3. **A legacy macId pairing is refused on resume.** An old Mac's welcome has no `macId`, but
   `dialAdmit != null` treated the missing field as a mismatch: the welcome was cancelled with
   `reclaim` instead of becoming a session.

## Fix

- `Link.isParting()` exposes the existing parting flag. `Core.onLinkClosed` clears `resumeHost` and
  returns while it is set, so a replay cannot re-arm the resume after Stop. The generation fence is
  unchanged.
- The welcome ID check keeps requiring an explicit `macId` to match for reclaim, netem and embedded
  dials, and whenever the welcome carries one. A legacy welcome with no ID on an ordinary admitted
  resume is accepted: the saved pair and the pinned certificate already bind that dial.

## Exits (read from the Gradle logs, under the compile slot)

| Run | Exit |
|---|---|
| `./gradlew :app:testFullDebugUnitTest --tests '*LinkReconnectTest' --offline` before the fix | 1 (3 failed: late close re-armed the resume host; foreground ended `connecting`; legacy welcome refused) |
| same after the fix | 0 (8 tests) |
| `--tests '*LinkReconnectTest' --tests '*IdleWiringTest' --tests '*CableOnlyTest' --tests '*DiagnosticFilesTest' --tests '*StaleDialTest' --offline` after the fix | 0 |

## Docs row (not added to docs/tests.md)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Android Stop and legacy resume | Stop is final for a resume already queued, and an old Mac without macId still resumes | After a late close following Disconnect, no resume host, parked resume or window is armed and no dial opens; opening the app dials nothing. A legacy pairing keyed by its macId becomes a session when its welcome omits the ID on an admitted resume, while a reclaim, netem or embedded dial still requires a matching explicit ID. | `android/app/src/test/java/com/twindesk/android/LinkReconnectTest.kt` | unit (Robolectric, fake transport and queued executors) | new |


---

# Receipt: Mac updater bundle version check

Base: `53388dee`. Branch: `t3-mac-updater-cfbundle`.

## Seam

`shared/updates.js` hands the whole release tag (`tx.version`, e.g. `3.3.4-173`) to
`SelfUpdate.install()` for the Mac DMG. `_macCheck` compared that whole tag with
`CFBundleShortVersionString` alone, so a fork tag with a build suffix could never match, and
`CFBundleVersion` was never read.

Now `_macCheck` splits the tag with the existing `parse()` from `shared/updates.js` (no new
comparator) and checks each bundle's two fields separately:

- `CFBundleShortVersionString` must equal the tag's marketing version exactly.
- `CFBundleVersion` must be at least the tag's build, when the tag names one (a higher build is
  accepted, as the task asks; a missing or non-numeric build is refused).
- A marketing-only tag keeps the old behaviour for the build; a pre-release tag is still
  compared whole, as before; no tag (Debug install) checks nothing.

Bundles checked: the app plus every `.appex` under `Contents/PlugIns` - Share and Broadcast in
the fixture, `MacShareShare.appex` in a real Mac build. Helpers `bundleDirs`, `bundleVersions`,
`releaseFields`, `releaseMismatch` are exported for the fixture; `plistField` is the real plutil
reader.

## Fixture

`shared/test/selfupdate-mac-version.js` builds a disposable `TwinDesk Fork.app` with
`Share.appex` and `Broadcast.appex` (JSON Info.plists, read by an injected reader so no macOS
tool is needed) and synthetic tags. Accepted: `3.3.4-173`, `3.3.4-172` (higher build), `v3.3.4-172`,
`3.3.4`, no tag. Refused: `3.3.4-174` (same marketing, lower build), `3.3.5-173` (different
marketing), `3.3.4-beta.1`, a Share build below the tag, a Broadcast marketing mismatch, a
Broadcast without a build, and an app build below the tag.

## Checks

```
node shared/test/selfupdate-mac-version.js                      # exit 0
node shared/test/selfupdate-started.js                          # exit 0
node shared/test/selfupdate-download.js                         # exit 0
node shared/test/updates.js                                     # exit 0
node shared/test/updates-install-race.js                        # exit 0
node --check shared/selfupdate.js                               # exit 0
```

Against the base `shared/selfupdate.js`, the fixture exits 1 (`bundleVersions is not a function`),
and the old predicate refuses `3.3.4-173` for a `3.3.4` bundle. No signing, provisioning, install,
device, network, build, CI or version bump was used. `docs/tests.md` has the new coverage row.


---

# Receipt: Mac updater _macCheck and an absent CFBundleVersion

Base: `d641d219` (Mac updater: require the canonical Share extension, check the Camera one).
Branch: `t3-maccheck-tagless`. Worktree: `~/orca/tmp/t3-maccheck-tagless`.

## Rule

`shared/selfupdate.js` `_macCheck`, for the canonical owned fork flavor (`CFBundleIdentifier`
`io.github.alexfoxtm.twindesk`):

- `CFBundleVersion` is read only when the release tag names a build. A no-tag (debug) or
  marketing-only flow does not read or require it, so a genuinely absent key is accepted there,
  exactly as an absent build was allowed before the exact-build rule. The marketing field is still
  read from every bundle, so a malformed or unreadable plist is still a refusal, never a skip.
- A fork tag that names a build keeps the exact, canonical comparison: decimal, 1..9999, no leading
  zero, and a higher or lower build is another release.
- Unchanged: the signature and designated-requirement checks, the app identifier, the required
  MacShareShare extension in `Contents/PlugIns`, every installed `.appex`, and the Camera system
  extension. The installed Camera inventory is discovered by PATH (this TwinDesk's
  `Contents/Library/SystemExtensions`); the staged Camera's `CFBundleIdentifier` is validated as
  TwinDesk Camera when it is present, and its version fields are checked like every other bundle.
- Broadcast is not a Mac requirement.

## Fixture

`shared/test/selfupdate-mac-check.js` drives the real `_macCheck` with fake codesign/plutil and
disposable named bundles. The no-build cases remove the key entirely (`setField(dir,
'CFBundleVersion', undefined)`) on the app and on MacShareShare as separate cases, for both the
marketing-only and no-tag flows, alongside the present-empty and malformed-plist cases. No disk
image is mounted, signed, downloaded or installed.

## Cases and exits

Green: `node shared/test/selfupdate-mac-check.js` -> exit 0, 33 ok. `node
shared/test/selfupdate-mac-version.js` -> exit 0; it adds a `build: false` reader that throws if
`CFBundleVersion` is read.

Red: `SELFUPDATE_JS=<d641d219:shared/selfupdate.js> node shared/test/selfupdate-mac-check.js` ->
exit 1, 29 ok, 4 refused-by-nothing: the app and MacShareShare with the key omitted, on the
marketing-only and no-tag flows. The present-empty cases passed on the base, which is why they did
not catch this.

Other checks, all exit 0: `selfupdate-started`, `selfupdate-download`, `updates`,
`updates-install-race`, `mac/test/fork-identity.js`, and `node --check` on the changed files.

No real package, update, installation, network, push or merge was used.

---

# Rollback display-status receipt

- **Worktree:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-rollback-exit` (isolated successor of `624b7c9c`)
- **Branch:** `t3-rollback-exit`
- **Changed:** `tools/build/rollback-check.sh`, `tools/build/rollback-check.test.sh`, `docs/tests.md`
- **Read-only:** no install, device, signing, packaging, deletion, push, merge or version bump; no shared or active checkout touched.

## What changed

`rollback-check.sh` reads the exit status of the `codesign -dvvv` display before it reads any CDHash. stdout and stderr are captured separately, so a CDHash buffered on stdout cannot pass while the error sits on stderr. A nonzero status is refused as `codesign --display exited N: <first error line>` even when the printed CDHash matches the record. An exit 0 display with no CDHash is still refused as `no CDHash from codesign`. The `--verify` seal check, missing artifact, wrong version/build and hash mismatch refusals are unchanged.

The fixtures' `codesign` stub gained `CODESIGN_DISPLAY`: `fail-with-hash` prints the recorded CDHash and then exits 1 with an error on stderr, `silent` exits 0 with no output, and the default still prints the CDHash. The new cases are refused, and the normal stub still passes the intact Mac app. The fixture is red against `624b7c9c` (`OK mac app ...`, red-exit=1) and green now.

Bundle and Team identity are **not** assumed from display text. They are verified independently for the real release; this check only compares the recorded CDHash after a successful, exit-0 display.

## Exits

- `bash tools/build/rollback-check.test.sh` → `rollback check fixtures passed`, `test-exit=0`
- Same fixture against the `624b7c9c` checker → `expected exit 1, got 0: OK mac app ...`, `red-exit=1`
- `bash -n` on both scripts → exit 0
