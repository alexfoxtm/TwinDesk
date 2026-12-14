# Assessment: disconnect alerts (upstream `058ca3d5`)

- Candidate: `058ca3d5` "Every computer: Notifications › Disconnect alerts, a notification when a connected phone drops and stays away for 5 seconds"
- Worktree: `~/orca/tmp/t3-assess-disconnect`, branch `t3-assess-disconnect`, base `962b448f`
- Verdict: **SKIP** (already in the fork)

## What the upstream commit does

A desktop notification when a connected phone drops and stays away for 5 s, off at first
(Notifications › Disconnect alerts, beside Phone battery alerts). A blip or a session this
computer ended itself (Disconnect, sleep, quitting) says nothing; the phone coming back
removes the notification; clicking it opens TwinDesk.

## Does the fork already notify?

Yes. The fork carries the whole feature from `9fe3d68a` (same title and body):

| Piece | Upstream | Fork |
|---|---|---|
| Watch + notification module | `shared/disconnect-alerts.js` (new) | same file, **byte-identical** |
| Unit test | `shared/test/disconnect-alerts.js` (new) | same file, **byte-identical** |
| Settings default | `mac/store.js` `notifs.disconnectAlerts: false` | same |
| IPC schema + reset on off | `mac/ipc.js`, mesh `mac/mesh/ipc.js` | same |
| Wiring (Direct) | `mac/main.js` | `mac/main.js` (`peer.on('client'/'closed')`, `!quitting` guard, `before-quit` reset) |
| Wiring (Multi-device) | mesh `mac/mesh/main.js` | `mac/mesh/main.js` (closed handler passes the `gone` record's `deviceId`) |
| UI switch | `mac/ui-notifs.js` | same row and setter |
| Catalogs | `shared/lang/*.js` | same keys present |

Evidence: `git diff 058ca3d5:shared/disconnect-alerts.js 962b448f:shared/disconnect-alerts.js`
and the same for the test are empty. `node shared/test/disconnect-alerts.js` ->
`disconnect-alerts: ok`, exit 0.

## Fit with the fork's shape

Fits, and no pools are involved: it watches one authenticated phone session on this computer
and shows one local notification. The fork's mesh variant is a small adaptation because a mesh
`closed` event reports a gone record rather than the live context.

The upstream `windows/` and `linux/` changes do not apply: the owner retired Windows and Linux
host features on 2026-12-11 (standing exclusion in `UPSTREAMS.md`).

## Scope to port

Nothing. No files to touch and no test to add; the regression test is already in the tree and
passes. Re-porting would duplicate the module and the test.
