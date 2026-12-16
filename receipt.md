# Receipt — installer gaps and targeting live in the fork installer

- Base: `eef91d92` (pushed main, merge of t3-pairing-row-fix into candidate 13).
- Worktree: `~/orca/tmp/t3-installer-live`, branch `t3-installer-live`.
- Head: `711621ef1ee3104223d52876476f140cc628db80`.
- Applied, in order, to `mac/fork-install.sh`: `mac/installer-gaps.patch`, then
  `mac/install-targeting.patch`. Reverse-checked in reverse order afterwards: both
  hunks match exactly, so the file is base plus the two patches. `bash -n` passes.
- No push, no install, no devices, no signing, no ad-hoc anything.

## Files changed (committed)

| File | Change |
|---|---|
| `mac/fork-install.sh` | Both patches applied: APK package id, Mac bundle id, signature identifier, team, non-ad-hoc check, TCP emulator detection, move-aside message order, phone-step messages, `--device` physical check, default team `5H4D7574Z4` |
| `mac/test/fork-install-route-gaps.js` | No longer applies a patch: it runs the committed script. Team gate is the script default (`5H4D7574Z4`), not an env override. Added wrong signature identifier and missing signing team tests, and a `STUB_CODESIGN_NO_TEAM` stub branch |
| `docs/tests.md` | Fork install route gaps row: live script, no patch, added identifier/team refusals, default team |

`receipt.md` is untracked, as in the other lanes.

## Test exits

| Suite | Command | Exit |
|---|---|---|
| fork-install route gaps | `node mac/test/fork-install-route-gaps.js` | 0 (`fork-install route gaps: ok`) |
| maccheck bundle | `node shared/test/selfupdate-mac-check.js` | 0 (`selfupdate-mac-check: ok`) |
| maccheck tagless | `node shared/test/selfupdate-mac-version.js` | 0 (`selfupdate-mac-version: ok`) |
| iossign | `node shared/test/iossign.js` | 0 (`iossign: ok`) |
| ios-developer-sign | `node --test mac/test/ios-developer-sign.test.js` | 0 (34 pass / 0 fail) |
| targeting (extra) | `node mac/test/fork-install-targeting.js` | 0 (`fork-install targeting: ok`) |

## Regression evidence

With the live script temporarily edited (backed up and restored byte for byte),
each removal made the fixture fail:

- signature identifier check removed → `wrong-id Mac signature: expected a refusal`, exit 1.
- `ro.kernel.qemu` check removed → `TCP emulator serial` failed, exit 1.
- move step moved back before the main-process check → `move line order` failed, exit 1.

## Unresolved

- `mac/installer-gaps.patch` and `mac/install-targeting.patch` stay in the tree
  unchanged; `mac/test/fork-install-targeting.js` still references them, and its
  `--unpatched` mode can no longer produce an unpatched script now that both are
  live. Out of scope here.
- `maccheck bundle/tagless` was read as the two maccheck fixtures above; both exist
  at this base and pass.
