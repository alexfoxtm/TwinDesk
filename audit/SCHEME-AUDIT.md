# URL scheme audit — candidate af6eaabd

Head: `af6eaabd93c38d16feef5ca3f4ba866238ce2b69` (branch `t3-scheme-audit`, worktree `~/orca/tmp/t3-scheme-audit`).
Matrix: `docs/permissions.md` §URL schemes. It is identical at the coordinator worktree HEAD and at af6eaabd (`diff` empty), and `AGENTS.md` is identical too.

## Verdict

Drift: none. All three targets hold.

## 1. Mac registers and handles only `alexfoxtm-twindesk://`

- App URL type: `mac/build-app.sh:159` registers only `alexfoxtm-twindesk`; no `macshare` string.
- Runtime registration: `mac/main.js:1558` and `mac/mesh/main.js:1561` are the only `setAsDefaultProtocolClient` calls, both the fork scheme, both under `app.isPackaged` (`mac/main.js:1557`).
- Direct dispatch: `mac/main.js:226-230` returns unless the URL starts with `alexfoxtm-twindesk://`, before `preventDefault` and `handleLink`.
- Mesh dispatch: `mac/mesh/main.js:196-200` has the same guard. Its second listener (`mac/mesh/main.js:1920-1932`) has no prefix check but relies on `shared/foldermenu.js:37,49`, which reject any other protocol.
- Emitters: Finder quick actions `mac/finder.js:29`; share extension `mac-helper/Sources/macshare-share/ShareViewController.swift:35-36`; Dock stub `mac-helper/Sources/macshare-dockstub/main.swift:64`.
- Tests: `mac/test/fork-links.js:2,129-138` (a `macshare://` link is unclaimed in both modes); `mac/test/fork-identity.js:18-19,45-76`.

## 2. Phone QR payloads use `twindesk://pair`

- LAN QR: `mac/main.js:1190`; Mesh: `mac/mesh/main.js:1042`.
- Embedded-route QR: `mac/embedded-tailnet.js:326` carries `ts` and `fp`, no `a`.
- Consumers: `android/app/src/main/AndroidManifest.xml:287` (`twindesk`/`pair`); `ios/TwinDesk/Info.plist:30` (`twindesk`); `ios/TwinDesk/Core/Core.swift:527`; `ios/TwinDesk/App/TwinDeskApp.swift:40`; in-app scanner `ios/TwinDesk/UI/HomeView.swift:652`.
- No other pairing-link generator exists outside tests and docs (`grep "://pair"`).

## 3. permissions.md matrix matches code

| permissions.md | Code |
|---|---|
| :15 Direct `open-url` | `mac/main.js:1557-1558`, `226-230` |
| :16 Mesh `open-url` | `mac/mesh/main.js:1561`, `196-200`; `mac/test/fork-links.js:209-227` runs both |
| :17 Finder / share extension | `mac/finder.js:29`, `ShareViewController.swift:35-36`, `shared/foldermenu.js:37,49`, `shared/test/foldermenu.js:31-37` |
| :18 Dock stub | `main.swift:64`, `mac/main.js:213`, `mac/mesh/main.js:189`, `mac/test/fork-links.js:134-138` |
| :19 Mac bundle id | `mac/build-app.sh:172`, `mac/test/fork-identity.js:18-19` |
| :20 Pairing QR | See section 2 |
| :30-36 `handleLink` paths | `mac/main.js:206-230`, `mac/mesh/main.js:186-200`, `1920-1932`, `mac/test/fork-links.js:140-205` |
| :38 Mesh second listener | `mac/mesh/main.js:1920-1932` |

## Checked, not drift

- `window.macshare` (`mac/preload-control.js:65`, `mac/mesh/preload-control.js:83`) is the in-process bridge name that `docs/permissions.md:26` already says is not a URL scheme.
- Helper/module names (`macshare-helper`, `macshare-dockstub`, …) and the `macshare-sas-v1` SAS label (`ios/TwinDesk/Core/Proto.swift:28`, `android/app/src/main/java/com/twindesk/android/Proto.kt:37`) are internal names and crypto labels, not scheme registration or handling.
