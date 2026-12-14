# Upstream scan verification (round 1/3, read-only)

Re-checked each NO from the round-1 intake (`b45aa22f`, branch `t3-upstream-scan`) against
the fork tree at `962b448f`. No fetch, no push. Evidence is a grep or file check in this
worktree, or a commit already in the history.

Baseline: HEAD `962b448f1a1cb87172bdd6b34ef3bca031f8e29c`.

| Upstream | Item | Scan said | Re-verified | Evidence |
| --- | --- | --- | --- | --- |
| TwinDesk #505 | Linux KDE Wayland clipboard | NO | CONFIRMED | No `linux/` tree in HEAD (top level: android, ios, mac, shared, web, network, …). Owner decision 2026-12-11 retires Linux host features (`AGENTS.md` § 1.2, `UPSTREAMS.md` rule 9). |
| TwinDesk #503 | Linux input Fix | NO | CONFIRMED | Same: no `linux/` tree, so `linux/*` input code it changes is absent. |
| TwinDesk #500 | Login & UAC, Full KVM page | NO | CONFIRMED | No `windows/` tree. UAC is a Windows-host path (`shared/selfupdate.js` NSIS/elevate, `shared/updates.js`, `shared/debuglocal.js` win32 Full KVM restart). The Mac only unlocks an older host that advertises Full KVM (`shared/unlock-client.js`). |
| TwinDesk #468 | Android launcher input, phone view | NO, already ported | CONFIRMED | Port commit `d63554ae` ("Port phone pointer, throttled drag and window controls from upstream #468") is an ancestor of HEAD. `shared/test/phoneinput.test.js` and `android/app/src/test/java/com/twindesk/android/InputAllAppsTest.kt` are in the tree; `UPSTREAMS.md` line 214 records it. |
| DuoDesk #17 | `getFileIcon` crash on macOS | NO | CONFIRMED | `grep -rn getFileIcon` matches only `mac/activity.js:60`, a comment: app icons are `NSWorkspace.iconForFile` through JXA, *not* `app.getFileIcon` (which goes by extension and made every `.app` blank). The only real call was the retired host `appIcon(exe)`, removed in `7be3936f`. |
| DuoDesk #15 | Hebrew interface + language choice | NO | CONFIRMED | Hebrew ships in `shared/lang/he.js`, `web/lang/he.js`, `android/.../assets/i18n/he.json`, `ios/TwinDesk/Lang/he.json`, `ios/TwinDesk/he.lproj` and `ios/Share/he.lproj`; RTL in `shared/i18n.js` (`isRtl`), `Android I18n.kt`, `iOS I18n.swift`, `web/app.js`; `shared/test/i18n.js` asserts `he` → rtl. |
| DuoDesk #13 | `Peer.authed` for `kvm.connected` on Linux/Windows | NO | CONFIRMED | No `linux/` or `windows/` peer tree. On the Mac the peer's client object already carries `authed` (`mac/mesh/peer.js:21`, used at `mac/mesh/links.js:184`), so nothing is missing here. |

No NO was wrong: no item flips to PORT-CANDIDATE. The plugin chain (#497 base; #493,
#498, #504 stacked) remains the only open decision, unchanged by this check.
