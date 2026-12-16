# SubQ writer audit, round 1/3: risky calls

- Worktree: `~/orca/tmp/t3-risky-calls`, branch `t3-risky-calls`, base `eef91d92` (pushed main).
- Scope: product code in `mac/`, `shared/`, `web/`, `relay/`, `network/`, `android*/`, `ios*/`, `mac-helper/`. Tests and vendored trees (`novnc`, `node_modules`, generated assets) excluded.
- Method: grep for `child_process`/`exec`/`spawn`/`execFile`, `eval`/`new Function`, `innerHTML`/`outerHTML`, `http://` (non-localhost), `shell:true`; every call with a non-literal argument read in context.

## Counts

| Pattern | Hits in product code | Verdict |
|---|---|---|
| `eval(` / `new Function(` | 0 | none |
| `shell: true` | 0 | none (the one shell run is an explicit `/bin/zsh -c`) |
| `child_process` import sites | ~50 files | all argv-list calls (`execFile`/`spawn`); no shell interpolation except the two below |
| `innerHTML`/`outerHTML` | 10 | 8 static SVG/icon strings, 1 translation-only, 1 escaped markdown |
| `http://` non-localhost | ~25 | local peer/WebDAV addresses by design, plist DOCTYPE constants, vendored comments |

## Ranked findings (dynamic-argument sites)

| # | File:line | Call | Input | Attacker-influenced? | Covered? | Fix or accept |
|---|---|---|---|---|---|---|
| 1 | `shared/debuglocal.js:428` | `exec('/bin/zsh' or '/bin/sh', ['-c', cmd])` | `cmd` from the debug API | **Yes**: a paired peer or the Local API client | Gated: `shared/meshdebug.js:433` refuses `run`/`put`/`update` unless "Allow any command" is on and the asker is let in; Local API needs its bearer key; tests `shared/test/meshdebug.test.js:259-276` | **Accept (by design)**. It is a deliberate remote-command tool with an explicit switch; keep the gate as the control. |
| 2 | `shared/phonedrive.js:398`, `:422` | `spawn(adb.bin, ['-s', serial, 'exec-out/in', cmd])` | `p`, the phone path from a paired client's HTTP request | Yes, a paired client | `q()` single-quote escaping (`:40`) on every interpolated path | **Accept**. Quoting closes the injection; the shell is the phone's adb user. |
| 3 | `mac/phonedrive.js:27` | `execFile('/usr/bin/osascript', ['-e', 'mount volume "${url}" ... "${password}"'])` | url, user, password | No: `url` is the local WebDAV server, `password` is per-run random hex (`shared/phonedrive.js:55`) | Values are locally generated | **Accept**. |
| 4 | `mac/ssh-client.js:409` | `execFile('/usr/bin/osascript', ['-e', 'tell application "Terminal" to do script "ssh ${name}"'])` | `name`, the device alias | No: `shared/sshconfig.js:40` restricts it to `^[A-Za-z0-9][A-Za-z0-9-]{0,80}$` | Alias validation | **Accept**. |
| 5 | `web/app.js:92` | `e.innerHTML = v` in the `el()` kit (`html:` prop) | `v` | No: every caller passes a `tr(...)` translation literal (lines 1134-2218) | Shipped translations only | **Accept**. |
| 6 | `shared/ui-updater-modal.js:371` | `notesBox.innerHTML = parseMarkdownNotes(u.releaseNotes)` | release notes | Only if the update feed is compromised (HTTPS GitHub release) | `escapeHtml` runs first (`:62`) | **Accept**. |
| 7 | `web/app.js:353,408,419,1451-1452,2189`; `shared/web/webhub.js:406,1441-1445`; `shared/ui-web.js:125` | `http://${ip}:${port}` links | peer IP/port | No: the computer's own advertised address | Local network by design | **Accept**. |

## Non-findings worth stating

- `shared/selfupdate.js:278` builds a `/bin/sh` script but passes `app`, `staged`, `marker`, `note` as positional parameters (`$1`...), not interpolated.
- `shared/devlocal.js:484-491` PowerShell/`sh` loops interpolate only fixed sound paths and player names.
- `shared/lantype.js:102` runs a fixed PowerShell command with no interpolation.
- `mac/activity.js:90` passes a Spotlight query as argv to `mdfind` (no shell); quotes and backslashes in the name are escaped.
- `android/.../Rezume.kt:463` only normalizes a user-typed link to `https://`; no request is made from it.
- `mac-helper/.../Wifi.swift:142` runs `Process` with a fixed executable and argv.

## Recommendation

No fix is required this round. Item 1 is the only real command surface, and it is a documented, switched-off-by-default feature with a test on its gate.
