# Profile-aware app windows

The offline foundation for Android profiles is in place. Mac Direct, the Apps grid and notification clicks still use their existing paths. The phone setting and advertised capability belong to the integration phase, with the setting off by default. Android 15 and later is a provisional minimum until the ordinary-app adapter passes Android lint and device checks.

## Identity and permissions

An app window carries one frozen `{device, pair, profile, pkg}`. The authenticated Android session supplies `device` and its Apps pairing lifetime (`ctx.appsPair`). A personal window has a null `profile`. A profile window requires a pairing lifetime and a canonical decimal `UserManager` serial. The inventory row supplies the package and launcher component. Lookups require the same device, pairing, serial and package in a ready inventory. A profile click or reopen retains that identity.

The ordinary Android app can consider only handles exposed through `LauncherApps.getProfiles()`. Its own user is excluded. `LauncherUserInfo` and `UserManager` must agree on the serial, and only exact managed and clone types qualify. Quiet or locked rows carry no apps. Private Space, secondary full users, unknown vendor types and inaccessible profiles are outside the feature. Profile discovery requires the phone setting and API 35 or later. This phase adds no Android permission, launcher role or profile state change.

Work policy can block ADB activity starts. Android defaults `DISALLOW_DEBUGGING_FEATURES` to true for work profiles created with the April 2025 security patch or later. A restriction on the selected profile or an ADB policy refusal ends the launch. TwinDesk relies on the user's existing Android debugging authorization and Android's own policy enforcement.

## Launch validation

The Mac caller binds the shell to the authenticated phone's existing ADB route. It checks the same pairing, consent and inventory eligibility before the window and after each asynchronous step. `am get-current-user` identifies the foreground parent. `dumpsys user` must uniquely map the profile serial to a nonzero user number with the same parent, allowed type and ready state. `dumpsys trust` must report the exact user unlocked. `cmd package resolve-activity --brief --user N` must return the same launcher component as the phone row.

After scrcpy creates the virtual display, `recheckProfile` takes the original parent and profile type along with the user and serial. It repeats the foreground, profile and trust checks. A changed parent or user number expires the request. `startAppAs` uses `am start --user N --display D -n component` on that same route. Xiaomi-family devices use the existing fullscreen `--windowingMode 1`. The serial never enters a command. The activity target is the corroborated component, and a literal `$` in the class name is quoted. Failure ends the request without a scrcpy `START_APP` or personal launch. The recheck and launch are separate Android operations. Android still decides whether the start can proceed.

| Result | Message |
|---|---|
| Paused | Work apps are paused on the phone. |
| Locked | Unlock work apps on the phone to open this app. |
| Policy denial | The phone's work policy doesn't allow opening this app from a computer. |
| Unsupported, gone, failed, or a kept profile Dock link | This phone can't open this kind of app in a window. |
| Stale | Close quietly. |

## Integration requirements

| Entry point | Rule to preserve |
|---|---|
| Apps inventory | Bind rows to the exact accepted Apps request and use its `appsPair`. Clear on session loss, consent removal or inventory replacement. Older peers keep the personal inventory. |
| Apps grid | Resolve a profile row from the accepted inventory. Require a ready row for open and profile-aware name and icon lookup. |
| Notification click | Capture the sender and Apps pairing lifetime from the authenticated posting context. Tap round two's `pairId` has a different derivation and needs its existing check alongside the captured `appsPair`. A notification key can narrow a request. Authorization comes from the explicit origin and ready inventory on the same pairing. |
| Window creation and reuse | Preflight before creating a window. Reuse only for the entire identity. Keep the lock-screen fast path and the Bluetooth pending open personal-only. Check the original phone, pairing and route before a launch. |
| Reopens | Panel changes and pending reconnects carry the original identity. Retire profile windows when their pairing, consent or inventory eligibility ends. Recheck state before relaunch. |
| Dock and app context menu | Temporary Dock groups use the entire identity. Saved Dock links that reference profiles refuse with the unsupported message. Profile rows offer Open in a Window only. |
| Mesh IPC | Refuse a supplied profile instead of opening a personal window. |

Phase B depends on the tap changes and Photo Move being integrated or rebased. It owns the Android inventory adapter, switch, wire fields and consent lifetime, and the Mac routes above. Before enabling availability, capture the actual ADB outputs and supported types on target Android 15+ devices, confirm policy and screen-capture refusal, check virtual-display placement and verify forget, re-pair, profile lock and switch-off end to end. The offline fixtures use synthetic output, so device availability remains open.
