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
