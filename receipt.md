# Receipt — Mac update check: fork build precedence (test-only lane)

- Branch: `t3/ea6cf1f9`
- Base: `16b53df9` (`local/release-168-integrated` merge)
- Head: the commit containing this receipt and `mac/test/updates-fork-build.js` (`git rev-parse HEAD`)
- Lane: **test-only**. No production file changed; `shared/updates.js` was not edited (T7 owns it).
- No push, upstream, CI dispatch, release build, signing, install, device, network, or version bump.

## Why test-only

The Mac's update decision is `current: installedVersion(app.getVersion(), forkBuild())` in
`mac/main.js` / `mac/mesh/main.js`; the comparison `compare(latest, this.current) > 0` is
`shared/updates.js` line 355. `mac/fork-update.js` serves the Android APK and already compares
`versionCode` (`100000 + build`), which is build-first. The Mac only supplies `current`; it has no
comparator seam, so a Mac-side wrapper could only distort `status.latest`/release notes or miss
notifications. The correct place is `shared/updates.js`, owned by T7 right now.

## Defect

`compare()` orders the marketing version before the fork build, so a lower global build with higher
marketing is offered: `3.3.5-1` over an installed `3.3.4-172`.

Observed with mocked fetch (no network), `node mac/test/updates-fork-build.js`, exit 0:

| Release | Installed | Rule | Today |
|---|---|---|---|
| 3.3.5-1 | 3.3.4-172 | refused (1 <= 172) | **offered (defect)** |
| 3.3.4-173 | 3.3.4-172 | offered | offered |
| 3.3.5-1 | 3.3.4-168 | refused (1 <= 168) | **offered (defect)** |
| 3.3.5 (upstream, no build) | 3.3.4-172 | offered (plain semver) | offered |
| 3.3.4 (upstream, no build) | 3.3.4-172 | refused | refused |

The fixture pins today's answers: it goes red once the fix lands, telling the reader to move the
cases into `shared/test/updates.js`.

## Exact fix for the T7 owner (`shared/updates.js`, `compare()`)

At the top of `compare()` after `if (!x || !y) return 0;`:

```js
if (x.build !== null && y.build !== null && x.build !== y.build) return x.build > y.build ? 1 : -1;
```

Verified against a patched in-memory copy of the production module (no file changed), exit 0:
`3.3.5-1` vs `3.3.4-172` refused, `3.3.4-173` vs `3.3.4-172` offered, `3.3.5-1` vs `3.3.4-168`
refused, `3.3.5` vs `3.3.4-172` offered, `3.3.4` vs `3.3.4-172` refused. The same rule also makes
`3.3.3-500` vs `3.3.4-172` offered (marketing only orders equal builds); `shared/test/updates.js`
lines 24, 206 and 220 currently pin the opposite and must move with the fix.

## Files

- `mac/test/updates-fork-build.js` (new fixture)
- `receipt.md` (this file)
