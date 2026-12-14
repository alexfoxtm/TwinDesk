# Baseline — installer/fork-origin fixture batch (round 1/3)

Base: `local/release-168-integrated` @ `c29b69c9`. Worktree `~/orca/tmp/t3-installer-baseline`.

| Fixture | Command | Exit | Result |
|---|---|---|---|
| `mac/test/fork-install-route-gaps.js` | `node mac/test/fork-install-route-gaps.js` | 0 | ok (patched) |
| maccheck `selfupdate-mac-check.js` | n/a | n/a | absent at base (added by lane-A `t3-maccheck-*` branches) |
| maccheck `selfupdate-mac-version.js` | n/a | n/a | absent at base (added by lane-A `t3-maccheck-*` branches) |
| `shared/test/iossign.js` | `node --test shared/test/iossign.js` | 0 | 1 pass / 0 fail (8/8 reruns; 1 initial whole-file `test failed`, no assertion, unreproduced — flaky/environmental) |
| `shared/test/iossign.js` | `node shared/test/iossign.js` | 0 | `iossign: ok` |
| `shared/test/iossign-keyring.js` | `node --test shared/test/iossign-keyring.js` | 0 | 1 pass / 0 fail |
| `mac/test/ios-developer-sign.test.js` | `node --test mac/test/ios-developer-sign.test.js` | 0 | 34 pass / 0 fail |

Failures: none reproducible. No fixes applied (read-only lane).
