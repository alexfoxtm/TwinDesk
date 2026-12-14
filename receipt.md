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
