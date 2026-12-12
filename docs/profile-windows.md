# Profile-aware app windows

Mac Direct has identity routing for profile windows. Android keeps profile discovery and capability advertising disabled until this phone grants them, and the Apps grid shows the personal catalog unless this Mac is granted a profile inventory. The Direct catalog and launch path are wired on the Mac; they stay empty without the phone's explicit consent. Offline fixtures exercise the routes with synthetic inventory, ADB, scrcpy and display dumps.

## Identity and permissions

The foundation represents an app window with a frozen `{device, pair, profile, pkg}`. The authenticated Android session supplies `device` and its Apps pairing lifetime (`ctx.appsPair`). A personal identity has a null `profile`. A profile identity requires a pairing lifetime and a canonical decimal `UserManager` serial. The inventory row supplies the package and launcher component. The Mac holds an immutable snapshot in its main process and requires that snapshot, device, pairing, serial and package for every ready-row lookup. Preflight liveness also requires the original kind and exact launcher component. Refresh, capability withdrawal, a new consent revision and route replacement retire the snapshot. A later reply with identical rows cannot renew references to the old snapshot or its preflight.

The Android adapter only reads handles exposed through `LauncherApps.getProfiles()`. Its own user is excluded. `LauncherUserInfo` and `UserManager` must agree on the serial, and only exact managed and clone types qualify. Quiet or locked rows carry no apps. A ready profile omits any package with more than one distinct launcher component before applying the row cap. Private Space, secondary full users, unknown vendor types and inaccessible profiles are outside the feature. The adapter requires API 35 or later and the phone setting. It uses the ordinary app's permissions and leaves profile state to Android.

Android stores one opaque revision for each grant. Turning consent off removes it. Turning consent on again creates a fresh revision. The worker binds the accepted request ID, route and revision at admission and rechecks the revision before discovering profiles and while queueing its reply on the same route. A new grant therefore retires an old worker even if the same Mac remains connected. Mac Direct accepts a catalog only for its current request and revision, and a new revision invalidates the old snapshot even if the Mac missed the off announcement.

The Mac asks for the inventory with `phone.apps.list {requestId, profileWindows: 1, profileRevision}` only when `phone.info` advertised `apps.profiles` and the revision on this authenticated Apps pairing. Its reply keeps the personal inventory separate and adds `profiles` plus `profileRevision`. The Mac's current control page receives a sanitized `profileCatalog {snapshot, groups: [{kind, state, apps: [{name, handle}]}]}`. A handle is an opaque, bounded token for one exact row of that snapshot; no package, profile serial or ADB serial crosses to the page. Only ready groups list apps. The catalog is never part of the personal app cache, a state broadcast, Mesh or another window.

Work policy can block ADB activity starts. Android defaults `DISALLOW_DEBUGGING_FEATURES` to true for work profiles created with the April 2025 security patch or later. A restriction on the selected profile or an ADB policy refusal ends the launch. TwinDesk relies on the user's existing Android debugging authorization and Android's own policy enforcement.

## Launch validation

Mac Direct constructs the identity from its authenticated inventory and binds the shell to the live ADB control session for that phone. The request retains the original snapshot, kind and component. The Mac checks those witnesses, the socket, the Apps pairing and the current stored pairing before allocation and around the shell calls. A manual ADB serial override cannot authorize a profile launch.

`checkProfile` takes the identity, profile kind, component, consent set, bound shell and liveness callback. `am get-current-user` identifies the foreground parent. `dumpsys user` must uniquely map the serial to a nonzero user number with the same parent, allowed type, ready state and readable effective restrictions for that specific profile. `dumpsys trust` must report that user unlocked in its status fields. `cmd package resolve-activity --brief --user N` must report the original component as the only resolution, with only recognized brief metadata if present.

After scrcpy creates the virtual display, Mac Direct passes the original preflight object and that session's display ID to `startAppAs`. The helper consumes the preflight once. It repeats the user, policy, trust and component checks on the original shell and refuses a changed parent or user number. It checks the original consent set and the window's liveness around each shell call. A new attempt requires a fresh preflight.

"Starting" proves neither placement nor capture. Before the window appears or takes input, `verifyPlaced` resolves the same user and component again and reads `dumpsys activity activities <package>`. The exact component must have an `ActivityRecord` inside the `Display #D` block for the display this scrcpy session created, and every such record on that display must name the checked Android user. The physical display, another display, another user's copy, an unrelated app, an ambiguous record, a missing block or a dump that does not parse all fail closed. Display ID 0 is never accepted. The window and its Dock icon appear only after that witness, and frames, audio and input stay suppressed until then.

`startAppAs` uses `am start --user N --display D -n component`. Xiaomi-family devices use the existing fullscreen `--windowingMode 1`. The serial stays out of the command. The helper quotes a literal `$` in the class name and ends the request on failure. Android enforces policy at start because the checks and launch are separate Android operations.

| Result | Message |
|---|---|
| Paused | Work apps are paused on the phone. |
| Locked | Unlock work apps on the phone to open this app. |
| Policy denial | The phone's work policy doesn't allow opening this app from a computer. |
| Unsupported, gone, failed, or a kept profile Dock link | This phone can't open this kind of app in a window. |
| Stale | Close quietly. |

## Entry points

| Entry point | Rule to preserve |
|---|---|
| Phone consent | The phone's control calls the revision setter and immediately announces changes with an authenticated `phone.info`. Mac Direct closes existing profile windows when it retires their snapshot. |
| Apps grid | The Direct IPC accepts `{profile: handle, profileSnapshot}` only from the current control window's main frame at the local control page URL. The snapshot must be the currently accepted catalog, and the handle must name a row in it. An eligible context menu captures the request when it opens and offers only Open in a Window. A request with any other field, or a personal `id`, is refused rather than treated as a personal app. |
| Notification click | Profile notification opening is disabled in this grid-only scope: the Mac binds no profile request, and a work or clone notification click names the phone instead. The personal notification path is unchanged. |
| Window creation and reuse | Preflight runs before allocation or focus. Full app identity separates personal, work and clone copies. Profile opens require a ready ADB route and use the explicit-user launch. The Bluetooth pending open and locked-display fast path serve personal apps. |
| Reopen and close | A profile retry carries its original request and ADB route. The authenticated Android phone's Screen Close cancels its pending profile opens, including preflights before allocation, whether it arrives on the session's current socket or the fallback kept after a resume; a stale or unrelated socket does not. Closing one Mac window advances that identity's generation once, when the Close begins (a programmatic close or the window's close event) rather than only at the final closed event, and retires every pending open for that exact identity that started before it, including concurrent opens that had no window yet. A request that closes its own replacement target re-reads the generation afterward, so a replacement or retry, including a Keep panel off retry, still opens; another identity and a fresh open after the Close also work. Other profile windows have their own lifetimes. Capability loss, a new revision, inventory refresh, route replacement and Forget close the affected profile windows. |
| Dock and App info | Temporary Dock groups use the full app identity. Saved profile Dock links show the unavailable message in Direct. App info and permanent Dock pins refuse profile requests. Mesh refuses profile opens. |

Profile launches currently bypass the physical-panel startup workflow. Native checks still need to establish policy and screen-capture refusal, exact placement on a real Galaxy, and behavior when lock, quiet mode or consent changes during capture. The notification tap behavior for personal apps still follows the reviewed tap path.
