# Profile-aware app windows

The Android discovery adapter and the Mac Direct inventory receiver are wired. Android keeps discovery and capability advertising disabled while native checks are open. The profile preference defaults off and has no visible control yet. The Apps grid and notification clicks have no profile-window entry point.

## Identity and permissions

The foundation represents an app window with a frozen `{device, pair, profile, pkg}`. The authenticated Android session supplies `device` and its Apps pairing lifetime (`ctx.appsPair`). A personal identity has a null `profile`. A profile identity requires a pairing lifetime and a canonical decimal `UserManager` serial. The inventory row supplies the package and launcher component. The Mac holds an immutable snapshot in its main process and requires that snapshot, device, pairing, serial and package for every ready-row lookup. Refresh, capability withdrawal and route replacement retire the snapshot. A later reply with identical rows cannot renew references to the old snapshot.

The Android adapter only reads handles exposed through `LauncherApps.getProfiles()`. Its own user is excluded. `LauncherUserInfo` and `UserManager` must agree on the serial, and only exact managed and clone types qualify. Quiet or locked rows carry no apps. A ready profile omits any package with more than one distinct launcher component before applying the row cap. Private Space, secondary full users, unknown vendor types and inaccessible profiles are outside the feature. The adapter requires API 35 or later and the phone setting. It uses the ordinary app's permissions and leaves profile state to Android.

Work policy can block ADB activity starts. Android defaults `DISALLOW_DEBUGGING_FEATURES` to true for work profiles created with the April 2025 security patch or later. A restriction on the selected profile or an ADB policy refusal ends the launch. TwinDesk relies on the user's existing Android debugging authorization and Android's own policy enforcement.

## Launch validation

The Phase B Mac caller must construct the identity from the authenticated phone and bind the shell to that phone's existing ADB route. Its liveness callback must tie the request to the same session, pairing and consent lifetime, the same route, and a ready inventory row with the original profile kind and component. The caller must recheck liveness before allocating a window and close the window if liveness ends or the launch fails.

`checkProfile` takes the identity, profile kind, component, consent set, bound shell and liveness callback. `am get-current-user` identifies the foreground parent. `dumpsys user` must uniquely map the serial to a nonzero user number with the same parent, allowed type, ready state and readable effective restrictions for that specific profile. `dumpsys trust` must report that user unlocked in its status fields. `cmd package resolve-activity --brief --user N` must report the original component as the only resolution, with only recognized brief metadata if present.

After scrcpy creates the virtual display, the caller must pass the original preflight object and the display ID from that same route to `startAppAs`. The preflight can be consumed once. The helper repeats the user, policy, trust and component checks on the original shell and refuses a changed parent or user number. It checks the original consent set and liveness around each shell call. A new attempt requires a fresh preflight.

`startAppAs` uses `am start --user N --display D -n component`. Xiaomi-family devices use the existing fullscreen `--windowingMode 1`. The serial stays out of the command. The helper quotes a literal `$` in the class name and ends the request on failure. Android enforces policy at start because the checks and launch are separate Android operations.

| Result | Message |
|---|---|
| Paused | Work apps are paused on the phone. |
| Locked | Unlock work apps on the phone to open this app. |
| Policy denial | The phone's work policy doesn't allow opening this app from a computer. |
| Unsupported, gone, failed, or a kept profile Dock link | This phone can't open this kind of app in a window. |
| Stale | Close quietly. |

## Remaining launch integration

| Entry point | Rule to preserve |
|---|---|
| Phone consent | Bind the future switch to a consent revision before enabling disclosure. A worker from before an off/on cycle must lose authority, even if it can still answer on the same connection. |
| Apps grid | Resolve a profile row from the accepted inventory. Require a ready row for open and profile-aware name and icon lookup. |
| Notification click | Capture the sender and Apps pairing lifetime from the authenticated posting context. Tap round two's `pairId` has a different derivation and needs its existing check alongside the captured `appsPair`. A notification key can narrow a request. Authorization comes from the explicit origin and ready inventory on the same pairing. |
| Window creation and reuse | Preflight before creating a window. Reuse only for the entire identity. Keep the lock-screen fast path and the Bluetooth pending open personal-only. Check the original phone, pairing and route before a launch. |
| Reopens | Panel changes and pending reconnects carry the original identity. Retire profile windows when their pairing, consent or inventory eligibility ends. Recheck state before relaunch. |
| Dock and app context menu | Temporary Dock groups use the entire identity. Saved Dock links that reference profiles refuse with the unsupported message. Profile rows offer Open in a Window only. |
| Direct and Mesh IPC | Open, App info and the app menu already refuse requests with a profile field. Keep Mesh profile windows unavailable when the Direct path is enabled. |

Notification clicks depend on the reviewed tap change. Before enabling availability, verify the ordinary-app inventory and actual ADB output shapes on target Android 15+ devices, confirm policy and screen-capture refusal, check virtual-display placement and verify forget, re-pair, profile lock and switch-off end to end. The offline fixtures use synthetic output.
