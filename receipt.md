# Fixture lane receipt: fork-install

- Branch: `t3/523aaa72`
- Base head: `4dac908a` (Merge branch 't3/e03a5027' into local/release-168-integrated)
- Change: none. This receipt is the only file added.

## Exits

| Checkout | Command | Exit |
|---|---|---|
| This worktree | `node mac/test/fork-install.js` | 0 (`fork-install: ok`) |
| Route `~/Projects/mj/bobo-audio/twindesk-build` (head `761a5db3`) | `node mac/test/fork-install.js` | 0, run twice |
| This worktree | `node mac/test/fork-install-route-gaps.js` | 0 (`ok (patched)`) |

## Cause of the reported route failure

Not reproducible now. The route was fast-forwarded to `761a5db3` at
2026-12-13 16:59, minutes before this run. At that head `mac/fork-install.sh`
and `mac/test/fork-install.js` are byte-identical to this worktree, so there
is no fixture/installer difference left to reconcile. The earlier
AssertionError came from an older route state that the merge superseded.

## Safeguard staging (read-only route check)

The `$WORK=$(mktemp -d dist/.build.XXXXXX)` helper staging lives in
`mac/build-app.sh`, not the installer. `mac/test/fork-install.js` stubs
`mac/build-app.sh` inside its disposable checkout; the only real
build-app.sh assertion is the APK-selection line
(`ls "$ROOT"/android/dist/*-full.apk ... | sort | tail -1`), which matches in
both checkouts. The fixture should assert the same things for both: they now
share one installer and one fixture.

## Docs row

No docs change needed. `docs/tests.md` line 125 already lists
`mac/test/fork-install.js` under "Mac app replacement" with status `existing`.
