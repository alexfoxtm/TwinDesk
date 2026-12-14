# Integration receipt: SubQ writer (round 1/3, integrated candidate 8e)

- worktree: `~/orca/tmp/t3-integrated-candidate-8e`
- branch: `t3-integrated-candidate-8e`, base `d410be30` (M8d-mini head)
- direction: one Grok-reviewed lane, `t3-docs-pins-2` `93088e38`. No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Conflicts / resolution |
|---|---|---|---|
| 1 | `t3-docs-pins-2` | `93088e38` | conflict in `receipt.md` only; the candidate receipt stack kept, the lane receipt placed under it. `docs/tests.md` auto-merged; the lane's Mac translations row duplicated one the base already had from `t3-mac-trscan`, so it is kept once |

`docs/tests.md` rows only: new rows for the phone camera without wireless debugging, the iOS signer view, the notification gear, the feed double-click copy, the glass update banner, the Android version code and the fork bundle ids; the Mac received filenames and Received names rows extended for `t3-port-recvlink`. No code.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |
| version-code | `node shared/test/version-code.js` | 0 (`3.3.4 (168); phone and TV codes are 100168`) |
| notif-gear | `node mac/test/notif-gear-settings.js` | 0 (`notif-gear-settings: ok`) |
| search-opens-gear | `node shared/test/search-opens-gear.js` | 0 (4 tests, 0 fail) |
| mac-i18n | `node shared/test/mac-i18n.js` | 0 |

## Unresolved

None.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 8d-mini)

- worktree: `~/orca/tmp/t3-integrated-candidate-8d-mini`
- branch: `t3-integrated-candidate-8d-mini`, base `0b922e45` (M8c head)
- direction: one Grok-reviewed lane, `t3-mac-trscan` `5aed05bc`. No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Conflicts / resolution |
|---|---|---|---|
| 1 | `t3-mac-trscan` | `5aed05bc` | conflict in `receipt.md` only; the candidate receipt stack kept, the lane receipt placed under this one |

Only `shared/test/mac-i18n.js`, the two catalog keys in eight `shared/lang/*.js`, and the lane's doc lines (`TRANSLATIONS.md`, `docs/i18n.md`, `docs/tests.md`) carried. No code conflicts.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| mac-i18n | `node shared/test/mac-i18n.js` | 0 |
| ios-i18n | `node shared/test/ios-i18n.js` | 0 (`1193 texts in 8 languages, placeholders checked`) |
| i18n | `node shared/test/i18n.js` | 0 (`3187 catalog entries passed`) |

## Unresolved

None.

---

# Receipt: Mac tr() catalog scan (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-mac-trscan`
- branch: `t3-mac-trscan`, base `962b448f` (integrated candidate 6)
- head: reported in the handoff (this receipt is in the commit it describes)
- direction: one Mac-side scan test, the two missing keys, docs. No push, no install, no device.

## Hole

Audit `t3-locale-sync` `9bfcdc2f`: `mac/mesh/ui-start.js:362` calls `tr('Show fewer')` and `tr('Show {count} more')`, but neither key was in `shared/lang/en.js`, so six catalogs silently showed English. No suite failed: the Mac had no `tr()` source scan while iOS has one (`shared/test/ios-i18n.js:49`).

## Change

- `shared/test/mac-i18n.js` reads every `tr('…')` literal in `mac/**/*.js` (Direct and Mesh, 117 keys) and requires each in `shared/lang/en.js` and in each of the eight other catalogs, non-empty, with the same `{placeholders}`. `--keys` prints the list for a new catalog.
- Keys added: `Show fewer`, `Show {count} more` in `en`, `zh-CN`, `zh-TW`, `ru`, `tr`, `de`, `es`; `he` and `pt-BR` already had both.
- `docs/i18n.md` and `TRANSLATIONS.md` list the new check; `docs/tests.md` has its row.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| mac-i18n before the keys | `node shared/test/mac-i18n.js` | 1 (`every Mac text has en`, actual `['Show fewer', 'Show {count} more']`) |
| mac-i18n after the keys | `node shared/test/mac-i18n.js` | 0 |
| mutant (`Show fewer` dropped from `en.js`) | `node shared/test/mac-i18n.js` | 1 |
| restored | `node shared/test/mac-i18n.js` | 0 |
| i18n sibling | `node shared/test/i18n.js` | 0 (3187 catalog entries passed) |
| lang-pick sibling | `node shared/test/lang-pick.js` | 0 |
| i18n-mac sibling | `node shared/test/i18n-mac.js` | 0 |

## Unresolved

None.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 8c)

- worktree: `~/orca/tmp/t3-integrated-candidate-8c`
- branch: `t3-integrated-candidate-8c`, base `e3c237f5` (M8a head)
- direction: six Grok-cleared lanes, in brief order. No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Conflicts / resolution |
|---|---|---|---|
| 1 | `sharedlink` | `fde63df2` | conflict in `receipt.md` only; union keeps every lane section |
| 2 | `tile-harden` | `72c342f3` | conflict in `receipt.md` only; union keeps every lane section |
| 3 | `gaps-456` | `a880c245` | conflict in `receipt.md` only; union keeps every lane section |
| 4 | `gaps-789-hardened` | `86da6307` | conflict in `receipt.md` only; union keeps every lane section |
| 5 | `docs-pins` | `4def02e8` | conflict in `receipt.md` only; union keeps every lane section |
| 6 | `vercode` | `5907544e` | conflict in `receipt.md` only; union keeps every lane section |

New and changed test files only (plus `UPSTREAMS.md` and `docs/tests.md` rows); no code conflicts.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| foldershare-links | `node shared/test/foldershare-links.js` | 0 (`foldershare-links: ok`) |
| android-power-tile | `node shared/test/android-power-tile.js` | 0 (`android-power-tile: ok`) |
| phoneview-camera-no-adb | `node mac/test/phoneview-camera-no-adb.js` | 0 (2 tests, 0 fail) |
| signer-view | `python3 ios/test/run-signer-view.py` | 0 (`app list and Refresh all checks passed`) |
| notif-gear-settings | `node mac/test/notif-gear-settings.js` | 0 (`notif-gear-settings: ok`) |
| search-opens-gear | `node shared/test/search-opens-gear.js` | 0 (4 tests, 0 fail) |
| ui-feed-dblclick | `node shared/test/ui-feed-dblclick.js` | 0 (4 tests, 0 fail) |
| ui-glass-updater-banner | `node shared/test/ui-glass-updater-banner.js` | 0 (2 tests, 0 fail) |
| version-code | `node shared/test/version-code.js` | 0 (`3.3.4 (168); phone and TV codes are 100168`) |
| about-fork-link (full) | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |
| release-matrix (full) | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| ios-i18n (full) | `node shared/test/ios-i18n.js` | 0 (`1193 texts in 8 languages, placeholders checked`) |

`NODE_PATH` pointed at the coordinator checkout's `node_modules`.

## Unresolved

None.

---

# Port receipt: upstream 902af2f4 (SubQ writer PORT, round 1/3)

- worktree: `~/orca/tmp/t3-port-sharedlink`
- branch: `t3-port-sharedlink`, base `962b448f`
- head: `4c64fa37` before this receipt (this receipt is the commit after it)
- direction: port upstream [902af2f4](https://github.com/InukaAsith/TwinDesk/commit/902af2f4db3b470b1ca49e726c475f9c9c1827e9) into the fork. No push, no upstream, no install, no device.

## State found

`962b448f` already carried the port as `49255563` (adapted to the fork): entry-mode `_local`, `live` tracking, `_cut`, `_serve(false)` closing live connections, the handler's entry option for Delete and Rename, and `shared/test/foldershare-links.js`. Its `UPSTREAMS.md` and `docs/tests.md` rows were present too.

## Missing part ported

`_cut` re-resolved a streaming path against the root it started in without checking that root was still shared with the phone. Unsharing one Drive folder left its download or upload running, while turning the main folder off cut streams from folders still shared. It now builds the phone's current roots (`_roots()`) and keeps a stream only when its root is among them and the path still resolves inside it.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| foldershare-links | `node shared/test/foldershare-links.js` | 0 (`foldershare-links: ok`) |
| foldershare-folders | `node shared/test/foldershare-folders.js` | 0 (`foldershare-folders: ok`) |
| foldershare-multiple | `node shared/test/foldershare-multiple.js` | 0 |
| foldershare-quiet | `node shared/test/foldershare-quiet.js` | 0 (`foldershare-quiet: ok`) |
| folder-sync | `node shared/test/folder-sync.js` | 0 (`folder-sync: ok`) |

## Mutants (the test must fail; exit read from the log)

| Mutant | Exit |
|---|---|
| entry mode disabled in `_local` | 1 |
| `_cut` checks `shareServe` instead of the phone's roots (the base logic) | 1 (`folder still shared: carries on`) |
| `_cut` stops destroying the response | 1 |
| `_serve(false)` stops destroying live streams | 1 |
| handler stops passing entry mode for Delete and Rename | 1 |

## Unresolved

None.

---

---

---

# Receipt: harden the Android power-tile test (round 2/3)

- Worktree: `~/orca/tmp/t3-tile-harden`
- Branch: `t3-tile-harden`, base `83c4f093` (round 1 pinned the tile)
- Scope: `shared/test/android-power-tile.js` and this receipt only. No push, no device, no Gradle.

## Why

Round-1 review found the static parse unfaithful: single-quoted attributes were missed by the
double-quote regex, a second action or intent-filter failed though valid, `</service>` inside a
comment truncated the block, and commenting out the service stayed green.

## Change

The manifest is now read with the repository's existing fail-closed XML parser (the one in
`shared/test/fork-scheme.js`), copied into this test because that file does not export it and no
package may be added. The parser handles both attribute quotes,
skips comments, CDATA, processing instructions and declarations, and matches close tags, so a
commented `</service>` is not a close tag and a commented-out service is not an element.

The same tile assertions are kept: exactly one `<service>` resolves to `<package>.PowerTile`,
`android:exported="true"`, `android:permission=BIND_QUICK_SETTINGS_TILE`, the QS tile action is
present among the service's intent-filter actions (extra filters or actions are allowed), and
`TOGGLEABLE_TILE=true`. The Services.kt class and onClick checks are unchanged.

## Fixtures

The original 12 mutants still fail. Added: a commented-out tile service must fail; single-quoted
attributes, a second intent-filter/action, and a comment containing `</service>` must pass.

Against the `83c4f093` check: single quotes FAIL, second filter FAIL, comment FAIL, commented-out
service PASSES (the reported bug). With this change all four are as intended.

## Exit

`node shared/test/android-power-tile.js` -> exit 0 (`android-power-tile: ok`); `node --check` on
the file -> exit 0.

---

---

# Port-coverage round 1/3: gaps #4, #5, #6 pinned

- Worktree `~/orca/tmp/t3-gaps-456`, branch `t3-gaps-456`, base `af6eaabd`.
- Audit: `PORT-COVERAGE-AUDIT-R1.md` in `~/orca/tmp/t3-port-coverage` (head `4c44d9a2`), gaps #4, #5, #6 in its risk order.
- New test files and this receipt only. No product code change, no push, no device.

## Results

| # | Gap (base tree) | Port / upstream | New test | Mutant that must fail it |
|---|---|---|---|---|
| 4 | `mac/phoneview.js:121`, `:898` (`openCamera`, `_open`) | `42eaca9b` / `e23e39a4` | `mac/test/phoneview-camera-no-adb.js` | `return void this.bridge.emit(...)` -> `return this.bridge.emit(...)`: `TypeError: Cannot create property 'facing' on boolean 'true'`, 2/2 tests red |
| 5 | `ios/TwinDesk/UI/SignerView.swift:273-333` (`shown`, `appsCard`, `appRow`) | `cac7083e` / `eae26a13` | `ios/test/run-signer-view.py` (5 `#5` checks) | `shown` returns `list` unchanged: order check red. `s.refresh(app: a.id)` -> `s.refresh()`: routing check red |
| 6 | `ios/TwinDesk/UI/SignerView.swift:299` (Refresh all condition) | `4a921bc2` / `612e7e71` | `ios/test/run-signer-view.py` (5 `#6` checks) | `(others || s.apps.isEmpty)` -> `others`: no-listed-apps check red |

Each mutant was applied to the single source line, the suite was run, and the source was restored
with `git checkout --` before the next one. All three mutants exited 1.

## Runs (exit codes read from the log)

```
node mac/test/phoneview-camera-no-adb.js        exit 0  (2 tests pass)
python3 ios/test/run-signer-view.py             exit 0  (10 checks pass, "signer-view: app list and Refresh all checks passed")
```

Mutant runs: `node` exit 1, `python3` exit 1 three times (one per mutant above).

## How the pins work, and their limits

- **#4** builds the real `PhoneViews` with stubbed Electron (`app`, `screen`, `ipcMain`, `BrowserWindow`),
  a bridge with a `popup` listener (so `EventEmitter.emit` answers `true`, the historical failure),
  and no ADB serial. One test sends the production `t:phone.camera` message; the other calls
  `openCamera` and asserts it returns nothing. Both assert the popup text, no window and an empty
  camera state. Windows are stubbed: no rendering, session or phone is exercised.
- **#5/#6** read `SignerView.swift` at run time, extract the exact `shown`, `appsCard` and `appRow`
  declarations by their anchor lines, and compile them against a harness whose `Signer`, `Core` and
  SwiftUI views are recording stubs. The assertions run the extracted production logic: TwinDesk
  ordering and insertion, per-app Refresh routing, and when Refresh all is built. The extraction
  fails loudly if a declaration is renamed or reshaped. Layout, rendering, disabled styling and
  TalkBack are not exercised; the UI around the three declarations is stubbed.

`docs/tests.md` was not updated because the brief limited the change to new test files and this
receipt. The run commands are in each test file's header and above.

---

---

# Receipt: port-coverage gaps 7, 8, 9 pinned

- Worktree: `~/orca/tmp/t3-gaps-789`
- Branch: `t3-gaps-789`, base `af6eaabd` (the round-3 integration candidate)
- Audit read: `PORT-COVERAGE-AUDIT-R1.md` in `~/orca/tmp/t3-port-coverage` (head `4c44d9a2`, base `af6eaabd`)
- Direction: gaps #7, #8, #9 in the audit's risk order. New test files only, plus this receipt. No product code changed, no push, no device.

## Gaps pinned

| # | Risk | Port commit (upstream) | Pinned by | What must fail if it regresses |
|---|---|---|---|---|
| 7 | Low-Med | `9873ee99` (`d4f1c0b3`) | `mac/test/notif-gear-settings.js`, `shared/test/search-opens-gear.js` | The phone battery/disconnect card is in `UI.gearView`'s settings (never in top or main), holds both alert rows, and each switch saves its own key and value. A setting found by search inside a hidden `.feed-settings`/`.gear-settings` opens it first; an already shown one, or one outside settings, is left alone. |
| 8 | Low | `6d7910f5` (`b898e251`) | `shared/test/ui-feed-dblclick.js` | A double-click on a Recent bubble copies by history ID (and clears the selection); a double-click on a button or link inside it does not; an image row takes it only when it can be copied. |
| 9 | Low | `7ab50c83` (`42525c2f`) | `shared/test/ui-glass-updater-banner.js` | The update banner is sticky, and the Glass rule for it sets `-webkit-backdrop-filter` and `backdrop-filter` to the same real blur (`blur(24px)`). |

## Mutants (each test red, then the source restored)

| Test | Mutant | Exit |
|---|---|---|
| `mac/test/notif-gear-settings.js` | `batCard` moved from `settings: [batCard]` into `main`, settings empty | 1 (`the settings hold the phone battery and disconnect card`) |
| `shared/test/search-opens-gear.js` | the `closest('.feed-settings, .gear-settings')` + `settings.open()` lines removed from `shared/ui-search.js` | 1 (opened `[]`, expected `['open']`) |
| `shared/test/ui-feed-dblclick.js` | the `b.ondblclick = ...` line removed from `shared/ui-feed.js` | 1 (the bubble takes no double-click) |
| `shared/test/ui-glass-updater-banner.js` | `.glass .updater-banner { ... }` removed from `shared/ui-glass.css` | 1 (`one Glass rule for the banner`) |

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| gap 7a | `node mac/test/notif-gear-settings.js` | 0 (`notif-gear-settings: ok`) |
| gap 7b | `node shared/test/search-opens-gear.js` | 0 (3 pass) |
| gap 8 | `node shared/test/ui-feed-dblclick.js` | 0 (4 pass) |
| gap 9 | `node shared/test/ui-glass-updater-banner.js` | 0 (2 pass) |
| neighbours | `node shared/test/ui-feed.js`, `node shared/test/search.js`, `node mac/test/notification-permission.js` | 0 each |

## Open

`docs/tests.md` rows for these four fixtures are not added here: the brief limits this lane to new test files and this receipt. The coordinating lane should add them.

---

---

# Receipt: port-coverage gap 7 hardened (round 2/3)

- Worktree: `~/orca/tmp/t3-gap7-harden`
- Branch: `t3-gap7-harden`, base `e8af6ea8` (the gap 7/8/9 pin)
- Scope: only the gap 7 test files (`mac/test/notif-gear-settings.js`, `shared/test/search-opens-gear.js`) and this receipt. No product code, push or device.

## Review holes, fixed

1. **The not-above walk skipped lists.** `find()` recursed only into `.children`, but `gear.top` and `gear.main` are arrays, so it returned nothing and "the card is not above the settings" could never fail. It now walks arrays as well as node children, so a card in either list is found.
2. **The search stub had no parent chain.** `row.parentElement` was `null`, so `ui-search.js`'s hidden-ancestor walk never reached the hidden `.gear-settings`, and a row that the real search skips was modelled as a result. The row now chains row -> settings -> page. A row under a closed gear is skipped (not offered); a row found while the gear was open still reopens it when the gear closes before the pick.

## Mutants (source mutated, test red, then restored)

| Test | Mutant | Exit |
|---|---|---|
| `mac/test/notif-gear-settings.js` | `batCard` also placed in `gear.main` (kept in settings) | 1 (`the card is not above the settings`, 1 !== 0) |
| `shared/test/search-opens-gear.js` | the `closest('.feed-settings, .gear-settings')` + `settings.open()` lines removed from `shared/ui-search.js` | 1 (`a setting whose gear closes before the pick reopens it`: opened `[]`, expected `['open']`) |

The earlier "card only moved to main" mutant also exits 1, now on the settings-length assertion.

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| gap 7a | `node mac/test/notif-gear-settings.js` | 0 (`notif-gear-settings: ok`) |
| gap 7b | `node shared/test/search-opens-gear.js` | 0 (4 pass) |
| neighbours | `node shared/test/ui-feed.js`, `node shared/test/search.js`, `node mac/test/notification-permission.js` | 0 each |

---

---

# Receipt — SubQ writer docs, round 1/3: pin-fixture rows

- Worktree: `~/orca/tmp/t3-docs-pins`
- Branch: `t3-docs-pins`, base `962b448f` (integrated candidate 6)
- Changed: `docs/tests.md` (three rows added, the About fork links row updated), this receipt. No other file.
- No push, no upstream, no install, no device.

## Read

- `t3-ios-keys-pin` `4ff0d2fd`: `shared/test/viewer-key-mods-parity.js` in full, its commit message and receipt.
- `t3-mesh-wire-pin` `d9cc0a7b`: `mac/mesh/test/phone-apps-wire.test.js` in full, its commit message and receipt.
- `t3-tile-pin` `83c4f093`: `shared/test/android-power-tile.js` in full, its commit message.
- `t3-licence-pin` `67aa52cd`: the `mac/test/about-fork-link.js` diff, its commit message and receipt.

Each row was written from the fixture source, not copied from a branch docs hunk.

## Rows

1. **Viewer key-modifier bits** (added, `new`): the parity fixture reads Android's `modBits`, the Mac viewer's `mods`, iOS `Keys.mods` and `HeldKeys.modifiers` as written and requires each to equal Android's Shift 1, Control 2, Alt 4, Meta 8 mapping, with eight held keys and one bit per modifier.
2. **Mesh phone apps and text backup wiring** (added, `new`): the real `mac/mesh/ipc.js` and `preload-control.js` against a fake Electron and phone bridge; both routes registered and exposed, list/remove/restore dispatched to the active serial, a needed package refused before adb, the bridge read at call time (off, then a new serial), and `textBackup` reaching the phone hub once.
3. **Quick Settings power tile wiring** (added, `new`): the real manifest and `Services.kt` pass; the tile service is exported with its permission, one action and toggleable meta-data, and `onClick()` runs Exit, starts `TwinService` and falls back to the app. Manifest-only and Kotlin-only mutants each fail.
4. **About fork links** (updated, `existing`): the handset GNU General Public License v3 row must open the upstream licence blob, and a missing row fails at `handset About licence link`.

The three pin fixtures are not in this base; the rows describe them for the candidate that merges the pins.

## Run

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `scope: docs - 26 files, 26 reachable, 0 not`

---

---

# Receipt — SubQ writer version-code pin, round 1/3

- Worktree: `~/orca/tmp/t3-vercode-pin`
- Branch: `t3-vercode-pin`, base `962b448f` (Release matrix row integrated into candidate 6)
- Changed: `shared/test/version-code.js` (new), this receipt. No other file.
- No push, no Gradle run, no device.

## Read

`ios/ForkBuild.xcconfig` (4 lines), `android/app/build.gradle.kts` (167 lines), `android-tv/app/build.gradle.kts` (76 lines), and `ios/project.yml` (its `MARKETING_VERSION`). Hosted CI runs every `shared/test/*.js` with `node` (`.github/workflows/test.yml`), so the new file is gated without a new command.

## Test

`shared/test/version-code.js` reads the three files and evaluates the contract without Gradle:

- `ios/ForkBuild.xcconfig` has exactly one `CURRENT_PROJECT_VERSION = N` with N in 1–9999.
- Each Gradle file sources `../ios/ForkBuild.xcconfig` (one `fileContents(...)` line) and carries exactly one `CURRENT_PROJECT_VERSION` Regex literal. That literal, run as JavaScript with the multiline and global flags, finds exactly one assignment and reads the same N.
- Each `versionCode` is one expression of the shape `<literal> + forkBuild`; the literal plus N equals `100000 + N`.
- Each `versionName` is exactly `ios/project.yml`'s one `MARKETING_VERSION`.

## Run

| Check | Command | Exit |
|---|---|---|
| green | `node shared/test/version-code.js` | 0, `version-code: 3.3.4 (168); phone and TV codes are 100168` |
| mutant: xcconfig 168 → 169 | change the one assignment, then the command | 0, `version-code: 3.3.4 (169); phone and TV codes are 100169` (the codes follow) |
| mutant: TV `100_000 + forkBuild` → `100_000 - forkBuild` | change the formula, then the command | 1, `android-tv/app/build.gradle.kts: versionCode is a literal plus forkBuild, not '100_000 - forkBuild'` |

Each mutant file was restored with `git checkout --`; `git status --short` then showed only the new test file. The exit codes were read from the log.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 8)

- worktree: `~/orca/tmp/t3-integrated-candidate-8a`
- branch: `t3-integrated-candidate-8a`, base `d323741d` (candidate 7)
- direction: two Grok-cleared lanes, in brief order. No push, no upstream, no install, no device.

## Merge table

| # | Lane branch | Lane SHA | Merge commit | Conflicts | Resolution |
|---|---|---|---|---|---|
| 1 | `t3-mesh-wire-pin` | `d9cc0a7b` | `b5c24861` | `receipt.md` (content) | Union: the candidate receipt kept, then the lane receipt appended after a separator. `mac/mesh/test/phone-apps-wire.test.js` added cleanly. |
| 2 | `t3-ios-keys-pin` | `4ff0d2fd` | `e0cdddcf` | `receipt.md` (content) | Union, same rule. `shared/test/viewer-key-mods-parity.js` added cleanly. |

New test files only; no code conflicts. No check was dropped.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| phone-apps-wire | `node mac/mesh/test/phone-apps-wire.test.js` | 0 (4 passed) |
| viewer-key-mods-parity | `node shared/test/viewer-key-mods-parity.js` | 0 (`iOS and Mac modifier bits match the Android viewer`) |
| mesh phones | `NODE_PATH=<coordinator>/node_modules node mac/mesh/test/phones.test.js` | 0 |
| mesh autojoin | `NODE_PATH=<coordinator>/node_modules node mac/mesh/test/autojoin.test.js` | 0 |
| mesh kvm-portals | `NODE_PATH=<coordinator>/node_modules node mac/mesh/test/kvm-portals.test.js` | 0 |
| mesh kvm-portal-return | `NODE_PATH=<coordinator>/node_modules node mac/mesh/test/kvm-portal-return.test.js` | 0 |
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

## Unresolved

None.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 7)

- worktree: `~/orca/tmp/t3-integrated-candidate-7`
- branch: `t3-integrated-candidate-7`, base `962b448f` (candidate 6)
- head: `be7db76b` before this receipt (this receipt is the commit after it)
- direction: seven cleared lanes, in brief order. No push, no upstream, no install, no device.

## Merge table

| # | Lane branch | Lane SHA | Merge commit | Conflicts | Resolution |
|---|---|---|---|---|---|
| 1 | `t3-matrix-harden` (validator files) | `71ad2de5` (code; tip `23350a9f` is receipt-only) | file checkout, no base history | none | `git checkout 71ad2de5 -- tools/build/release-matrix.sh tools/build/release-matrix.test.sh`: both files already identical to HEAD (candidate 6 carried them), so nothing changed. The lane's `docs/tests.md` row and receipt were not carried. |
| 2 | `t3-upstreams-fix` | `0d617429` | already an ancestor of base | none | Nothing to do; verified with `git merge-base --is-ancestor` (exit 0). |
| 3 | `t3-version-pin` | `5a5ca88c` | already an ancestor of base | none | Nothing to do (exit 0). |
| 4 | `t3-ios-about-2` | `1c1b2428` | already an ancestor of base | none | Nothing to do (exit 0). |
| 5 | `t3-tv-about-pin` | `35d07cc2` | already an ancestor of base | none | Nothing to do (exit 0). |
| 6 | `t3-licence-pin` | `67aa52cd` | `b35b2e72` | `receipt.md` (content) | Candidate receipt kept (candidate wins); `mac/test/about-fork-link.js` auto-merged, adding the handset licence link grab and assert (line 103, line 167), so every check survives. |
| 7 | `t3-mismatch-wording` | `85eb86e6` | `be7db76b` | none | `docs/tests.md` Mac updater precedence row corrected to "equal the staged bundle's exactly, canonically spelled"; the lane receipt merged in. |

Excluded per brief: plugin work, installer/updater behavior, anything unreviewed. No check was dropped.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| release-matrix suite | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |
| ios-i18n | `node shared/test/ios-i18n.js` | 0 (`ios-i18n: 1193 texts in 8 languages, placeholders checked`) |
| i18n sibling | `node shared/test/i18n.js` | 0 (`i18n: language selection, fallback, interpolation and 3185 catalog entries passed`) |
| web-i18n sibling | `node shared/test/web-i18n.js` | 0 (`web-i18n: 630 texts in 8 languages, placeholders and <b> checked`) |
| android-i18n sibling | `node shared/test/android-i18n.js` | 0 (`android-i18n: 1716 texts in 8 languages, placeholders and Android's labels checked`) |
| web-fork-links | `node shared/test/web-fork-links.js` | 0 (`web-fork-links: ok`) |
| candidate-evidence | `node mac/test/candidate-evidence.js` | 0 (`candidate-evidence: ok`) |

## Unresolved

None.

---

# Lane receipt: SubQ writer (docs micro-fix, mismatch wording)

- worktree: `~/orca/tmp/t3-mismatch-wording`
- branch: `t3-mismatch-wording`, base `962b448f`
- direction: one docs row, then this receipt. No push, no upstream, no install, no device.

## What changed

`docs/tests.md`, Mac updater precedence row: the install gate was described as needing the tag's build "no higher than the staged bundle". `shared/selfupdate.js:476` (`releaseMismatch`) needs the exact build, canonically spelled: `canonicalBuild(b)` then `Number(b) !== want.build`, so a lower build, and a leading-zero or out-of-range build, are refused too. The row now says the build must "equal the staged bundle's exactly, canonically spelled".

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

Docs only; no code changed. Unresolved: none.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 6)

- worktree: `~/orca/tmp/t3-integrated-candidate-6`
- branch: `t3-integrated-candidate-6`, base `41ab8ae8` (round-5 integration receipt)
- head: `ed83f141` before this receipt (this receipt is the commit after it)
- direction: one docs lane, then this receipt. No push, no upstream, no install, no device.

## Merge table

| # | Lane branch | Lane SHA | Merge commit | Conflicts | Resolution |
|---|---|---|---|---|---|
| 1 | `t3-docs-validator-row` | `d55246d0` | `ed83f141` | none | Only `docs/tests.md` (Release matrix row) and the lane receipt in `receipt.md` carried. No other file changed. |

`d55246d0` is an ancestor of HEAD (`git merge-base --is-ancestor` -> 0). This closes round-5 M5: the Release matrix row now describes the hardened fixture.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| release-matrix suite | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |

## Unresolved

None.

---

# Integration receipt: SubQ writer (round 5/3, integrated candidate 5)

- worktree: `~/orca/tmp/t3-integrated-candidate-5`
- branch: `t3-integrated-candidate-5`, base `02f18b07` (round-4 integration receipt)
- head: `6e7c86c9` before this receipt (this receipt is the commit after it)
- direction: five lanes one at a time in brief order, all Grok-reviewed clear. No push, no upstream, no install, no device.

## Merge table

| # | Lane branch | Lane SHA | Merge commit | Conflicts | Resolution |
|---|---|---|---|---|---|
| 1 | `t3-matrix-harden` | `71ad2de5` (code; tip `23350a9f` is receipt-only) | `532c9146` (file checkout, not a merge) | none | Only `tools/build/release-matrix.sh` and `tools/build/release-matrix.test.sh` carried, per the brief, so no base history. The lane's `docs/tests.md` row and receipt were not carried. |
| 2 | `t3-upstreams-fix` | `0d617429` | `ac20d4cc` | `receipt.md` (add/add) | Candidate receipt kept (candidate wins); `UPSTREAMS.md` merged cleanly. |
| 3 | `t3-version-pin` | `5a5ca88c` | `09caaf9a` | `mac/test/about-fork-link.js` (content), `receipt.md` (content) | The handset row checks stayed and the pinned version assertion became `forkBuild()`, so every check survives; candidate receipt kept. |
| 4 | `t3-ios-about-2` | `1c1b2428` | `877fb615` | `receipt.md` (content) | Candidate receipt kept; `about-fork-link.js` auto-merged with the iOS hint and credit checks, and the eight Swift catalogs and `Pages.swift` merged cleanly. |
| 5 | `t3-tv-about-pin` | `35d07cc2` | `6e7c86c9` | `mac/test/about-fork-link.js` (content), `receipt.md` (content) | `urls`/`isSourceOrRelease` kept beside the `facts(buildConfig)` signature, and the TV URL checks and mutants kept; candidate receipt kept. |

The four merged lane tips are ancestors of HEAD (`git merge-base --is-ancestor` -> 0). `23350a9f` and `71ad2de5` are not, by design: only the two validator files were checked out. No check was dropped.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| release-matrix suite | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |
| ios-i18n | `node shared/test/ios-i18n.js` | 0 (`ios-i18n: 1193 texts in 8 languages, placeholders checked`) |
| i18n sibling | `node shared/test/i18n.js` | 0 (language selection, fallback, interpolation and 3185 catalog entries passed) |
| web-i18n sibling | `node shared/test/web-i18n.js` | 0 (`web-i18n: 630 texts in 8 languages, placeholders and <b> checked`) |
| android-i18n sibling | `node shared/test/android-i18n.js` | 0 (`android-i18n: 1716 texts in 8 languages, placeholders and Android's labels checked`) |
| web-fork-links | `node shared/test/web-fork-links.js` | 0 (`web-fork-links: ok`) |
| candidate-evidence | `node mac/test/candidate-evidence.js` | 0 (`candidate-evidence: ok`) |

## Unresolved

1. `docs/tests.md` still describes the pre-hardening Release matrix fixture (no CDHash row, no quoted-path cases), because lane 1 was limited to the two validator files. The code and its fixture are green; the doc row needs the owner or a docs lane to update it.
2. Lane receipts were not appended: each merge's `receipt.md` conflict was resolved to the candidate's text, per "candidate wins conflicts".

---

# Integration receipt: SubQ writer (round 4/3, integrated candidate 4)

- worktree: `~/orca/tmp/t3-integrated-candidate-4`
- branch: `t3-integrated-candidate-4`, base `af6eaabd` (round-3 integration receipt)
- direction: three lanes one at a time in brief order; all merged. No push, no upstream, no install, no device.
- Not merged, per the brief: validator hardening and the UPSTREAMS fix (reviews/rounds pending).

## Merge table

| # | Lane branch | Lane SHA | Merge commit | Conflicts | Resolution |
|---|---|---|---|---|---|
| 1 | `t3-web-fork-links` | `1dcb5063` | `7337c3de` | `receipt.md` (add/add) | Candidate text kept and the lane receipt appended; `web/app.js`, `shared/ui-updater-modal.js`, `shared/test/web-fork-links.js` and the `docs/tests.md` row merged cleanly |
| 2 | `t3-handset-about` | `5626eea5` | `00a3eef2` | `mac/test/about-fork-link.js` (content), `receipt.md` (add/add) | Candidate's Web and iOS About checks kept, the lane's per-row handset opens, its sorted URL set and its releases mutant added, so every Mac, TV, Web, iOS and handset assertion survives; candidate receipt kept and the lane receipt appended |
| 3 | `t3-docs-about-rows` | `786459de` | `039e8937` | `receipt.md` (add/add) | `docs/tests.md` auto-merged with no exact row-name duplicate; candidate receipt kept and the lane receipt appended |

All three lane tips are ancestors of HEAD (`git merge-base --is-ancestor`). No check was dropped.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| web-fork-links | `node shared/test/web-fork-links.js` | 0 (`web-fork-links: ok`) |
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |
| ios-i18n | `node shared/test/ios-i18n.js` | 0 (`ios-i18n: 1193 texts in 8 languages, placeholders checked`) |
| i18n sibling | `node shared/test/i18n.js` | 0 (language selection, fallback, interpolation and 3185 catalog entries passed) |
| web-i18n sibling | `node shared/test/web-i18n.js` | 0 (`web-i18n: 630 texts in 8 languages, placeholders and <b> checked`) |
| android-i18n sibling | `node shared/test/android-i18n.js` | 0 (`android-i18n: 1716 texts in 8 languages, placeholders and Android's labels checked`) |
| candidate-evidence | `node mac/test/candidate-evidence.js` | 0 (`candidate-evidence: ok`) |

The three i18n siblings were taken as the catalogs the merged code touches: shared (`i18n.js`), Web (`web-i18n.js`) and Android (`android-i18n.js`). The other i18n suites were not rerun.

## Unresolved

1. `docs/tests.md` now carries overlapping coverage rows from different rounds: `Mac About fork link` and the docs lane's `About fork links`, and `iPhone translations` and its `iOS translations`. No exact row name is duplicated. Neither row is a check, so nothing was dropped; the owner may want to consolidate them.
2. The validator hardening and UPSTREAMS fix are deliberately absent (reviews pending), so this candidate does not carry them.

---

# Integration receipt: lane M3 writer (round 3/3)

- worktree: `~/orca/tmp/t3-integrated-candidate-3`
- branch: `t3-integrated-candidate-3`, base `t3-integrated-candidate-2` (`cf3dae4a`, round 2)
- direction: two lanes one at a time in brief order; both merged. No push, no upstream, no install, no device.

## Merge table

| # | Lane branch | Lane SHA | Merge commit | Conflicts | Resolution |
|---|---|---|---|---|---|
| 1 | `t3-ios-about-fork` | `2362f144` | `779d1f2d` | `mac/test/about-fork-link.js` (content), `receipt.md` (add/add) | Candidate's Web About checks kept and the lane's iOS About + handset About checks added, so the fixture keeps every Mac, TV, Web, iOS and handset assertion; the accumulator receipt keeps the M2 text and appends the lane receipt |
| 2 | `t3-ios-i18n-fix` | `28c3e6dd` | `d49857c0` | none | clean merge (`ios/Broadcast/SampleHandler.swift` only) |

Both lane tips are ancestors of HEAD. No check was dropped.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |
| ios-i18n | `node shared/test/ios-i18n.js` | 0 (`ios-i18n: 1193 texts in 8 languages, placeholders checked`) |
| i18n siblings (17) | `node shared/test/{i18n,lang-pick,i18n-callaudio,i18n-mac,i18n-mac-features,i18n-mac-general,i18n-mac-shell,i18n-player-owners,i18n-phone-errors,i18n-hud,i18n-callpop-owner,i18n-update-notifications,android-i18n,web-i18n,traymenu,packaging,fork-scheme}.js` | 0 each (18/18 including ios-i18n) |
| updater-precedence | `node shared/test/updater-precedence.js` | 0 (3 tests, 3 pass, 0 fail) |
| candidate-evidence | `node mac/test/candidate-evidence.js` | 0 (`candidate-evidence: ok`) |
| mesh phones | `NODE_PATH=<coordinator>/node_modules node mac/mesh/test/phones.test.js` | 0 (6 passed, 0 failed) |

`ws` came from the coordinator repo's `node_modules` via `NODE_PATH`; nothing was installed in this worktree.

## Unresolved

None. The M2 receipt's open `ios-i18n` failure (3 unused zh-CN strings) is closed by merge 2: it now exits 0.


- worktree: `~/orca/tmp/t3-integrated-candidate-2`
- branch: `t3-integrated-candidate-2`, base `t3-integrated-candidate` (`f4d92680`, round 1)
- direction: four lanes one at a time in brief order; `t3-ios-about-fork` NOT merged (review pending). No push, no upstream, no install, no device.

## Merge table

| # | Lane branch | Lane SHA | Merge commit | Conflicts | Resolution |
|---|---|---|---|---|---|
| 1 | `t3-dmg-verify-fix` | `64df928f` | `875dd2f9` | `mac/test/candidate-evidence.js` (header comment), `receipt.md` add/add | candidate IPA wording kept and the lane's DMG clause appended; receipt accumulator + lane receipt appended |
| 2 | `t3-docs-rows` | `812d22fb` | `137dd302` | `docs/tests.md` row block, `receipt.md` add/add | 28 lane rows appended after the candidate's rollback row; no duplicate row introduced; receipt + lane receipt appended |
| 3 | `t3-arch-tv-mention` | `16d81398` | `c1bcbada` | `docs/architecture.md` line 25, `receipt.md` add/add | candidate sentence kept, the TV gradle link and "(phone and TV)" taken from the lane; receipt + lane receipt appended |
| 4 | `t3-docs-new-fixtures-2` | `742fb1fc` | `6965fea6` | `docs/tests.md` row block, `receipt.md` add/add | 3 lane rows appended (Mac updater precedence, DMG build trust, DMG embedded build); receipt + lane receipt appended |

Each lane tip is an ancestor of HEAD (`git merge-base --is-ancestor`). No lane check was dropped: the only code conflict was the shared header comment, and both sides' parsers are present.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| dmg-gap | `node --test mac/test/candidate-evidence-dmg-gap.js` | 0 (3 tests, 3 pass, 0 fail) |
| full candidate-evidence | `node mac/test/candidate-evidence.js` | 0 (`candidate-evidence: ok`) |
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |
| updater-precedence | `node shared/test/updater-precedence.js` | 0 (3 tests, 3 pass, 0 fail) |
| mesh phones | `NODE_PATH=<coordinator>/node_modules node mac/mesh/test/phones.test.js` | 0 (6 passed, 0 failed) |
| mesh autojoin | same, `autojoin.test.js` | 0 (6 passed, 0 failed) |
| mesh kvm-portals | same, `kvm-portals.test.js` | 0 (4 passed, 0 failed) |
| mesh kvm-portal-return | same, `kvm-portal-return.test.js` | 0 (18 passed, 0 failed) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| release-verify | `bash tools/build/release-verify.test.sh` | 0 (`release verification fixtures passed`) |
| rollback-check | `bash tools/build/rollback-check.test.sh` | 0 (`rollback check fixtures passed`) |

`ws` came from the coordinator repo's `node_modules` via `NODE_PATH`; nothing was installed in this worktree.

## Unresolved

1. `t3-ios-about-fork`: not merged, its review is pending (per the brief). Not a defect found here.
2. `shared/test/ios-i18n.js` still exits 1 (3 unused zh-CN strings) exactly as round 1 recorded on the base; no merged lane touches ios or translations. Pre-existing, needs an owner decision.

---

# Integration receipt: lane A writer (round 1/3) + carry-ins S, Q

- worktree: `~/orca/tmp/t3-integrated-candidate`
- branch: `t3-integrated-candidate`, base `local/release-168-integrated` (`c29b69c9`)
- direction: lanes one at a time in brief order, then carry-ins S, Q in order; U not merged (review not visible here). No push, no upstream, no signing, no install.

## Merge table

| # | Lane branch | Lane SHA | Merge commit | Conflicts | Resolution |
|---|---|---|---|---|---|
| 1 | `t3/ipa-receipt-binding` | `94eb6cd1` | `e4e467da` | none | clean merge (docs/tests.md + candidate-evidence) |
| 2 | `t3-web-about` | `e24e7649` | `4aa8bb44` | none | clean merge (about-fork-link) |
| 3 | `t3-android-stop-fence` | `0dc0fb08` | `ce59cdd4` | none (adds `receipt.md`) | clean merge; lane receipt kept as accumulator seed |
| 4 | `t3-mac-updater-cfbundle` | `00715fee` | `8970b594` | `receipt.md` add/add | concatenated both lane receipts; docs/tests.md auto-merged |
| 5 | `t3-maccheck-tagless` | `c4babfa6` | `d7e26b29` | `receipt.md` content | rebuilt accumulator from authoritative lane versions (an intermediate resolution had kept only titles); docs/tests.md auto-merged |
| 6 | `t3-rollback-exit` | `cbc659e9` | `9d755d66` | `receipt.md` add/add | accumulator + lane receipt appended |
| 7 | `t3-network-lease` | `6bb92746` | `9bd6eae7` | `receipt.md` add/add | accumulator + lane receipt appended; `network/build.sh`, `mac/test/network-cache.js` auto-merged |
| 8 | `t3-cache-lease-lock2` | `b877cc67` | `f152a1dc` | `receipt.md` add/add | accumulator + lane receipt appended; `tools/build/local-build.sh` auto-merged, verified identical to lane tip afterward |
| 9 | `t3-liveness-bytes` | `781d132d` | `ddf0e5ba` | `network/build.sh` (4 hunks), `mac/test/network-cache.js` (3), `docs/tests.md` (1), `receipt.md` | later lane wins on the shared files; earlier refusals kept: EPERM live-owner is unknown-never-absent (kept, waited), unreadable-owner wait, empty-claimer grace, dead-claimer removal, foreign-link refusal; test header keeps both wordings; docs row takes the later superset (all earlier clauses verified present) |
| 10 | `t3-release-matrix` | `1932e425` | `5fe9487f` | `receipt.md` add/add | accumulator + lane receipt appended |
| 11 | `t3-release-verify` | `c9031a66` | `7831dbca` | `receipt.md` content | rebuilt from accumulator + authoritative lane receipt |
| 12 | `t3-tv-about` | tip `c29b69c9` (= base) | n/a (no-op) | none | tip already contained in base; nothing to merge |
| S | `t3-mesh-ref-fix` | `23723a4d` | `ba6ced9e` | `receipt.md` add/add | accumulator + S receipt appended; `phones.test.js` sandbox gains `installedVersion` + `forkBuild` (ReferenceError fix, no assertion changed) |
| Q | `t3-updater-precedence-test` | `ea4edb23` | `1e9297f1` (single-file checkout, not a merge) | none | carried ONLY `shared/test/updater-precedence.js`; commit and receipt NOT taken (the commit's receipt.md would delete the accumulator) |
| U | `t3-dmg-verify-fix` | `64df928f` | NOT merged | n/a | Grok review status not visible from this worktree; per instructions listed as unresolved instead |

No merge was stopped by an unresolvable check loss. No lane work deleted: all lane receipts preserved verbatim in the appendix.

## Test results

- Gradle (Kotlin merged in lane 3; compile slot taken by this writer, released after): `./gradlew :app:testFullDebugUnitTest --tests '*LinkReconnectTest' --offline` -> exit 0, 8 tests 0 failures (matches lane receipt).
- Full Node sweep: every `shared/test/*.js` except movebench (357 files) + every `mac/test/*.js` except mirror-toolbar-electron and wake-watch (79 files), each with `node`; mesh phones/autojoin/kvm-portals/kvm-portal-return with `ws` on NODE_PATH; `node --test mac/test/ios-developer-sign.test.js`; shell fixtures `cache-retention`, `local-build`, `rollback-check`, `release-matrix`, `release-verify` -> 426 pass / 20 fail on first run.
- Of the 20: 19 were `require('ws')` MODULE_NOT_FOUND (CI installs `ws`; the sweep only had it for mesh tests) -> all 19 PASS on re-run with NODE_PATH set. `phones.test.js` failed twice with `ReferenceError: installedVersion is not defined` (passed once: stale/racy sandbox globals) -> fixed by carry-in S, then PASS 2/2 runs alongside autojoin, kvm-portals, kvm-portal-return (each PASS 2/2).
- Fixture exits, all 0: network-cache, cache-retention, local-build, rollback-check, release-matrix, release-verify, candidate-evidence, about-fork-link, iossign, iossign-keyring, ios-developer-sign (both `node` and `node --test`).
- Q: `node shared/test/updater-precedence.js` -> exit 0, 3/0.
- Remaining red: `shared/test/ios-i18n.js` only (stale zh-CN strings; the files it reads under `ios/` are byte-identical to base — none of the 26 merged non-receipt files touches ios, translations, or android assets; pre-existing, not caused by any lane).

## Unresolved items

1. `shared/test/ios-i18n.js` fails on the candidate exactly as it does on base (3 unused zh-CN strings). Pre-existing; needs an owner decision, not a lane fix.
2. Carry-in U (`t3-dmg-verify-fix` `64df928f`): not merged — its Grok review outcome was not visible from this worktree. Merge it (then gap test + full candidate-evidence) once the review returns sound/no-High.

---

Lane receipts, preserved verbatim below (nothing deleted).

---

# Android: manual Stop/foreground replay and old Mac compatibility

- worktree: `~/orca/tmp/t3-android-stop`
- branch: `t3-android-stop-fence` (from `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`)
- head: `5a928e11c7acedafb22688631c04a8b55ba4e709` (this receipt is the commit after it)

## Entry points

- `Core.disconnect` (`Core.kt:870`) is the app's Stop/Disconnect: it invalidates Link's return
  intent, bumps `returnGeneration`, drops the saved return, clears `resumeHost` / `resumeLater` /
  `resumeUntil`, then queues `Link.disconnect` on Link's thread.
- `Core.onLinkClosed` (`Core.kt:1148`) re-arms the legacy resume on an accidental close:
  `resumeHost`, `resumeUntil`, or `resumeLater` in the background.
- `Core.resume` (`Core.kt:1445`) and `Core.foreground` (`Core.kt:459`) dial later through the
  `returnGeneration` admit fence added in `5132fef4`/`34e96dfb`.
- `Link.onWelcome` (`Link.kt:1898`) compares the welcome's `macId` with `host.id` when the dial was
  admitted, reclaiming, netem or embedded.

## Proven (each test failed before the fix)

1. **A late close after Stop arms another dial.** A close callback already queued on Link's thread
   runs after `Core.disconnect`. It set `resumeHost` (and `resumeUntil`), and `resume()` captured the
   already-bumped generation, so the fence admitted it and a socket opened.
2. **Foreground after Stop dials it.** In the background the same late close parked in `resumeLater`;
   the next `foreground()` dialed it.
3. **A legacy macId pairing is refused on resume.** An old Mac's welcome has no `macId`, but
   `dialAdmit != null` treated the missing field as a mismatch: the welcome was cancelled with
   `reclaim` instead of becoming a session.

## Fix

- `Link.isParting()` exposes the existing parting flag. `Core.onLinkClosed` clears `resumeHost` and
  returns while it is set, so a replay cannot re-arm the resume after Stop. The generation fence is
  unchanged.
- The welcome ID check keeps requiring an explicit `macId` to match for reclaim, netem and embedded
  dials, and whenever the welcome carries one. A legacy welcome with no ID on an ordinary admitted
  resume is accepted: the saved pair and the pinned certificate already bind that dial.

## Exits (read from the Gradle logs, under the compile slot)

| Run | Exit |
|---|---|
| `./gradlew :app:testFullDebugUnitTest --tests '*LinkReconnectTest' --offline` before the fix | 1 (3 failed: late close re-armed the resume host; foreground ended `connecting`; legacy welcome refused) |
| same after the fix | 0 (8 tests) |
| `--tests '*LinkReconnectTest' --tests '*IdleWiringTest' --tests '*CableOnlyTest' --tests '*DiagnosticFilesTest' --tests '*StaleDialTest' --offline` after the fix | 0 |

## Docs row (not added to docs/tests.md)

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Android Stop and legacy resume | Stop is final for a resume already queued, and an old Mac without macId still resumes | After a late close following Disconnect, no resume host, parked resume or window is armed and no dial opens; opening the app dials nothing. A legacy pairing keyed by its macId becomes a session when its welcome omits the ID on an admitted resume, while a reclaim, netem or embedded dial still requires a matching explicit ID. | `android/app/src/test/java/com/twindesk/android/LinkReconnectTest.kt` | unit (Robolectric, fake transport and queued executors) | new |


---

# Receipt: Mac updater bundle version check

Base: `53388dee`. Branch: `t3-mac-updater-cfbundle`.

## Seam

`shared/updates.js` hands the whole release tag (`tx.version`, e.g. `3.3.4-173`) to
`SelfUpdate.install()` for the Mac DMG. `_macCheck` compared that whole tag with
`CFBundleShortVersionString` alone, so a fork tag with a build suffix could never match, and
`CFBundleVersion` was never read.

Now `_macCheck` splits the tag with the existing `parse()` from `shared/updates.js` (no new
comparator) and checks each bundle's two fields separately:

- `CFBundleShortVersionString` must equal the tag's marketing version exactly.
- `CFBundleVersion` must be at least the tag's build, when the tag names one (a higher build is
  accepted, as the task asks; a missing or non-numeric build is refused).
- A marketing-only tag keeps the old behaviour for the build; a pre-release tag is still
  compared whole, as before; no tag (Debug install) checks nothing.

Bundles checked: the app plus every `.appex` under `Contents/PlugIns` - Share and Broadcast in
the fixture, `MacShareShare.appex` in a real Mac build. Helpers `bundleDirs`, `bundleVersions`,
`releaseFields`, `releaseMismatch` are exported for the fixture; `plistField` is the real plutil
reader.

## Fixture

`shared/test/selfupdate-mac-version.js` builds a disposable `TwinDesk Fork.app` with
`Share.appex` and `Broadcast.appex` (JSON Info.plists, read by an injected reader so no macOS
tool is needed) and synthetic tags. Accepted: `3.3.4-173`, `3.3.4-172` (higher build), `v3.3.4-172`,
`3.3.4`, no tag. Refused: `3.3.4-174` (same marketing, lower build), `3.3.5-173` (different
marketing), `3.3.4-beta.1`, a Share build below the tag, a Broadcast marketing mismatch, a
Broadcast without a build, and an app build below the tag.

## Checks

```
node shared/test/selfupdate-mac-version.js                      # exit 0
node shared/test/selfupdate-started.js                          # exit 0
node shared/test/selfupdate-download.js                         # exit 0
node shared/test/updates.js                                     # exit 0
node shared/test/updates-install-race.js                        # exit 0
node --check shared/selfupdate.js                               # exit 0
```

Against the base `shared/selfupdate.js`, the fixture exits 1 (`bundleVersions is not a function`),
and the old predicate refuses `3.3.4-173` for a `3.3.4` bundle. No signing, provisioning, install,
device, network, build, CI or version bump was used. `docs/tests.md` has the new coverage row.


---

# Receipt: Mac updater _macCheck and an absent CFBundleVersion

Base: `d641d219` (Mac updater: require the canonical Share extension, check the Camera one).
Branch: `t3-maccheck-tagless`. Worktree: `~/orca/tmp/t3-maccheck-tagless`.

## Rule

`shared/selfupdate.js` `_macCheck`, for the canonical owned fork flavor (`CFBundleIdentifier`
`io.github.alexfoxtm.twindesk`):

- `CFBundleVersion` is read only when the release tag names a build. A no-tag (debug) or
  marketing-only flow does not read or require it, so a genuinely absent key is accepted there,
  exactly as an absent build was allowed before the exact-build rule. The marketing field is still
  read from every bundle, so a malformed or unreadable plist is still a refusal, never a skip.
- A fork tag that names a build keeps the exact, canonical comparison: decimal, 1..9999, no leading
  zero, and a higher or lower build is another release.
- Unchanged: the signature and designated-requirement checks, the app identifier, the required
  MacShareShare extension in `Contents/PlugIns`, every installed `.appex`, and the Camera system
  extension. The installed Camera inventory is discovered by PATH (this TwinDesk's
  `Contents/Library/SystemExtensions`); the staged Camera's `CFBundleIdentifier` is validated as
  TwinDesk Camera when it is present, and its version fields are checked like every other bundle.
- Broadcast is not a Mac requirement.

## Fixture

`shared/test/selfupdate-mac-check.js` drives the real `_macCheck` with fake codesign/plutil and
disposable named bundles. The no-build cases remove the key entirely (`setField(dir,
'CFBundleVersion', undefined)`) on the app and on MacShareShare as separate cases, for both the
marketing-only and no-tag flows, alongside the present-empty and malformed-plist cases. No disk
image is mounted, signed, downloaded or installed.

## Cases and exits

Green: `node shared/test/selfupdate-mac-check.js` -> exit 0, 33 ok. `node
shared/test/selfupdate-mac-version.js` -> exit 0; it adds a `build: false` reader that throws if
`CFBundleVersion` is read.

Red: `SELFUPDATE_JS=<d641d219:shared/selfupdate.js> node shared/test/selfupdate-mac-check.js` ->
exit 1, 29 ok, 4 refused-by-nothing: the app and MacShareShare with the key omitted, on the
marketing-only and no-tag flows. The present-empty cases passed on the base, which is why they did
not catch this.

Other checks, all exit 0: `selfupdate-started`, `selfupdate-download`, `updates`,
`updates-install-race`, `mac/test/fork-identity.js`, and `node --check` on the changed files.

No real package, update, installation, network, push or merge was used.

---

# Rollback display-status receipt

- **Worktree:** `/Users/AleksandrSlobodanyuk/orca/tmp/t3-rollback-exit` (isolated successor of `624b7c9c`)
- **Branch:** `t3-rollback-exit`
- **Changed:** `tools/build/rollback-check.sh`, `tools/build/rollback-check.test.sh`, `docs/tests.md`
- **Read-only:** no install, device, signing, packaging, deletion, push, merge or version bump; no shared or active checkout touched.

## What changed

`rollback-check.sh` reads the exit status of the `codesign -dvvv` display before it reads any CDHash. stdout and stderr are captured separately, so a CDHash buffered on stdout cannot pass while the error sits on stderr. A nonzero status is refused as `codesign --display exited N: <first error line>` even when the printed CDHash matches the record. An exit 0 display with no CDHash is still refused as `no CDHash from codesign`. The `--verify` seal check, missing artifact, wrong version/build and hash mismatch refusals are unchanged.

The fixtures' `codesign` stub gained `CODESIGN_DISPLAY`: `fail-with-hash` prints the recorded CDHash and then exits 1 with an error on stderr, `silent` exits 0 with no output, and the default still prints the CDHash. The new cases are refused, and the normal stub still passes the intact Mac app. The fixture is red against `624b7c9c` (`OK mac app ...`, red-exit=1) and green now.

Bundle and Team identity are **not** assumed from display text. They are verified independently for the real release; this check only compares the recorded CDHash after a successful, exit-0 display.

## Exits

- `bash tools/build/rollback-check.test.sh` → `rollback check fixtures passed`, `test-exit=0`
- Same fixture against the `624b7c9c` checker → `expected exit 1, got 0: OK mac app ...`, `red-exit=1`
- `bash -n` on both scripts → exit 0

---

# Shared network cache lease audit

Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-network-lease`
Branch: `t3-network-lease`
Base/head SHA: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`

Scope: `network/build.sh` lock section, `mac/test/network-cache.js`, `tools/build/local-build.sh`
cache lease. All fixtures use stub toolchains and a `mkdtemp` cache; no real cache was read,
written or deleted, and no product build, device, signing, CI or version was touched.

## Windows found (base line numbers)

1. **Owner line is unauthenticated.** `network/build.sh:288-289` writes `<pid> <RANDOM>`;
   `:296-299`, `:278`, `:306` trust only `kill -0` on the pid. Any process that can write the
   cache can write a live pid (or `0`/`-1`) into an abandoned lock and hold every build for the
   full wait. `$RANDOM` is not a capability.
2. **`kill -0` failure is read as death, but it also means EPERM.** `:278`, `:299`, `:306`.
   Interleaving: build A of user u1 holds `.lock.KEY`; build B of user u2 reads the owner, gets
   EPERM, claims and runs `rm -rf "$lockdir"` at `:279` while A is live. Both publish, and one
   can `rm -f "$cached"` at `:321` after the other published. **Fixed.**
3. **PID reuse.** `:278`, `:299`, `:306`. A dead owner's pid reused by a long-lived process
   makes the lock look live for ever (`kill -0` succeeds), so every build waits and fails. The
   reverse reuse between the read and the check delays a reclaim. Residual.
4. **Ownerless lock is deleted while its live creator is between mkdir and the owner write.**
   `:287` mkdir, `:289` owner write, `:297-298` two-second grace, `:303` claim, `:277-279`
   delete. A creator preempted >2 s resumes and writes its owner into the lock another build
   just booked. **Partly fixed:** the booking write is now no-clobber (`:289`), so the late
   writer cannot overwrite a booked owner; the 2 s grace steal itself remains by design.
5. **Check-then-delete in `claim_stale`.** `:277-279`. Once the claim can be removed by a third
   process (next item), a claimer preempted between the owner re-read and `rm -rf "$lockdir"`
   can delete a lock re-booked meanwhile. Residual.
6. **Stale claim removal is a stale read.** `:305-307`. B reads claimer C; C removes its claim
   and exits; D creates a new claim before writing its owner; B reads C as dead and deletes
   D's live claim. **Mitigated:** a live-but-unsignalable claimer is no longer dead
   (`process_alive`), and a claim whose owner write failed is not acted on. The stale-read
   delete of a *new* claim remains.
7. **Ownerless claim wedges the lock for ever.** `:272` mkdir, `:276` owner write. A claimer
   killed in between leaves `claim/` with no owner; `:305-310` only removes a claim with a
   non-empty dead owner, so every build sleeps until the wait expires and fails. **Fixed** with
   a grace, then `rmdir` (fails if an owner line appeared meanwhile).
8. **Claim owner PID reuse/EPERM.** Same as 2 and 3 for `:306`. EPERM **fixed**; reuse residual.
9. **`kill -0` accepts `0` and negative pids.** An owner line of `0` or `-1` signals a process
   group and always "succeeds". Spoof variant of 1; residual.

### `tools/build/local-build.sh` cache lease

- **Compile slot has no stale recovery.** `:38-44` mkdir then token write; a kill in between
  leaves an ownerless slot that every later run waits out and fails on. Wedge, not a steal.
- **Lease creation and cache deletion are check-then-act.** `:166-169` leases only if the cache
  exists; `:109-130` re-checks owner (`:115`), leases (`:115`), then scans links (`:120`) and
  `rm -rf` (`:129`). Within this tool the compile slot serializes the two, but a concurrent
  direct `network/build.sh` run takes no lease and publishes no link until after compiling: its
  stage and lock live under the cache while cleanup can prove the cache unlinked and delete it.
- **Lease name collision.** `:167` `$$.$RANDOM`: same pid and RANDOM (subshell/cloned env)
  shares one path; one cleanup `rm -f`s the other's lease, so `cache_has_user` can miss it.
- **Stale leases leak the cache for ever** (`:96-99` treats any lease as a user) and the owner
  marker (`:159`, `:88-91`) is plain `$ROOT` text, spoofable by anything that can write the
  cache. Both are conservative in the safe direction except the marker.

## Fixtures added (`mac/test/network-cache.js`)

- `a live owner this user may not signal is not stolen` - pid 1 (live, EPERM for non-root)
  stands in for another user's build. Before: build exits 0 and takes the lock. After: exits 1
  with `Another build holds`, owner line untouched.
- `an ownerless claim does not wedge two reclaimers` - dead owner `999999`, `claim/` without
  an owner, two builds. Before: both exit 1 `Another build holds`. After: both exit 0, the
  entry resolves, no lock left.
- `a late booking never overwrites a live owner` - a stubbed `mkdir` delays the first lock
  creation after mkdir, a stubbed `sleep` holds the second build's ownerless grace until
  released, and a stubbed `ln` keeps the first owner booked after the second books. Before:
  `a live owner's line was replaced: 41018 ... -> 40794 ...`. After: no replacement, both
  exit 0, entry resolves, no lock left.

## Exits

Before the fix (final tests, original `build.sh`): 3 tests, 0 pass, 3 fail.
After the fix: 3 tests, 3 pass. Full file: 9 tests, 9 pass, 0 fail (69 s).
The pre-existing six tests also pass on the base tree (41 s).

## Fixes kept in `network/build.sh`

1. `process_alive`: `kill -0`, else `ps -p` (a live process we may not signal is alive).
2. Booking writes the owner with `noclobber` and books only on success.
3. A claim whose owner write fails is abandoned; an ownerless claim is dropped after the same
   grace, with `rmdir` so an owner line that appeared meanwhile is never deleted.

Residual windows above are left documented, not silently claimed fixed: PID reuse, the 2 s
ownerless grace, the claim stale-read delete, `0`/`-1` owner lines, and the `local-build.sh`
lease/slot items.

---

# Receipt: cache lease/removal ordering

- Worktree: `~/orca/tmp/t3-cache-lease-lock2`
- Branch: `t3-cache-lease-lock2`
- Base: `local/release-168-integrated` at `c29b69c9`

## Hole

`tools/build/local-build.sh` removed a cache by checking leases, scanning links,
then deleting, while lease acquisition took no lock. A lease created during the
scan was deleted with the cache. A re-check alone only narrows that window.

## Fix

One per-cache critical section: a `mkdir` lock beside the cache
(`<cache>.lock`, never inside the directory removal deletes), with a bounded
wait (`TWINDESK_CACHE_LOCK_WAIT_SECONDS`, default 300, 1s retries) and release
on exit.

- Lease acquisition takes the lock, re-checks the cache still exists, writes
  the lease, releases.
- Removal takes the lock around every existing proof: owner marker, leases,
  link scan, and a final lease re-check after the scan, then deletes.
- Every existing refusal is unchanged: caller-owned, foreign, unmarked, linked
  or unscannable caches are still never removed.
- A busy lock keeps the cache (removal) or stops the run before it uses an
  unleased cache (lease acquisition). A signal while the lock is held releases
  it and keeps the cache instead of re-entering the section.

## Test

`tools/build/cache-retention.test.sh`: a stub `find` asserts the lock is held,
writes a lease into the cache on its first scan call, then execs the real
`find`; the ios platform runs the route's `local-build.sh` and the cache and
lease must survive.

- Before the fix (base script): `FAIL: lease written during the scan was
  removed with the cache`, exit 1.
- After the fix: `cache retention fixtures passed`, exit 0.
- `bash tools/build/local-build.test.sh`: `local build contract fixtures
  passed` and `ios cache ownership fixtures passed`, exit 0.

`docs/tests.md` has no row for these two build-route scripts, so no doc line
became false; nothing under `docs/` changed.

No real cache removal, build, device, signing, install or push was performed.
Fixture caches live in disposable `mktemp` directories.

---

# t3-liveness-bytes

Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-liveness-bytes`
Branch: `t3-liveness-bytes`
Base: `c795552eb0c24cb85c84a69caf4f5eb34d5328c4` (reject an ambiguous successful probe)

## The tightened contract

`process_state` accepts absence only from a probe that exits 0, writes **nothing** to
stderr, and prints exactly one typed line for the same validated pid: `absent PID`
(ESRCH), ended by exactly one newline and nothing else. Any stderr text, extra output, a
partial answer, a non-zero exit, `alive`, `denied` (EPERM) or any other errno is Unknown
and keeps the lock or claim.

## How the bytes are validated

The base captured stdout with `answer=$(...)`. Command substitution trims **every**
trailing newline, so `absent PID\n\n` (an empty extra line) and `absent PID` (no terminal
newline) both read back as the same `absent PID` receipt. The fixed function redirects the
probe's stdout to a temp file and compares that file byte for byte with `cmp -s` against
`printf 'alive %s\n' "$pid"` and `printf 'absent %s\n' "$pid"`. Only the exact bytes
return 0 (alive) or 1 (absent); anything else returns 2 (Unknown, keep).

Reproduction with the exact base `process_state`, a fake interpreter only, stdout
`absent 12345\n\n`, exit 0, clean stderr: base returned 1 (absent); fixed returns 2.
The same with no terminal newline: base 1, fixed 2.

## Cases (`mac/test/network-cache.js`, fake interpreter/observer only, temp cache)

- exact `absent PID\n` -> recovered.
- extra trailing blank line (`absent PID\n\n`) -> kept.
- no terminal newline (`absent PID`) -> kept.
- another pid's answer -> kept.
- a diagnostic after the answer -> kept.
- live owner -> kept.
- ownerless lock -> grace, then taken.

Each defect case fails on `c795552e` for its reason: the two newline defects are accepted
as absence there (the build reclaims the lock and exits 0), so `keptFor` fails on
`notEqual(r.status, 0)`. On the base test copy the extra-blank case fails first, and with
it removed the no-terminal-newline case fails next. Wrong pid, diagnostic and live were
already kept on the base.

## Exits

- Base `c795552e` build.sh with the new test: exit 1 (1 fail: extra trailing blank; then
  1 fail: no terminal newline when run alone).
- Fixed tree: `node --test mac/test/network-cache.js` -> exit 0, 36 pass / 0 fail.

No real process probes beyond `deadPid()`, no live cache, shared checkout, device,
signing or release was used. The shared checkout was not modified; the work is in the
isolated worktree.

---

# Release-matrix validator receipt

- Worktree: `~/orca/tmp/t3-release-matrix`
- Branch: `t3-release-matrix`
- Base: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80` (`local/release-168-integrated`)
- Work head: `af17a9bd` (this receipt is the only change after it)
- Read-only: no build, sign, stage, install, tag, push or release. No version or routing file changed.

## Version sources (file:line)

| Source | Line | Value |
|---|---|---|
| `mac/package.json` | 4 | `"version": "3.3.4"` |
| `ios/project.yml` | 14 | `MARKETING_VERSION: "3.3.4"` |
| `ios/ForkBuild.xcconfig` | 4 | `CURRENT_PROJECT_VERSION = 168` |
| `android/app/build.gradle.kts` | 25, 26 | `versionCode = 100_000 + forkBuild` (100168), `versionName = "3.3.4"` |
| `android-tv/app/build.gradle.kts` | 37, 38 | `versionCode = 100_000 + forkBuild` (100168), `versionName = "3.3.4"` |
| `shared/about.js` | 52, 63 | `forkBuild()` and `versionLine()` render `3.3.4 (168)`; they are not a source |
| `web/` | `web/sw.js:11` | no version constant; `twindesk-shell-v1` is a cache name |
| `altstore.json` | 33, 34 | latest entry `version 3.3.4`, `buildVersion 126` (older entries at 42, 43 and 51, 52) |

`altstore.json` still records the upstream IPA (build 126, upstream URLs), below the fork's 168. It is distribution metadata, not a shipped target, so the validator does not gate on it; the owner should decide whether it moves.

## Validator

`tools/build/release-matrix.sh <commit> <record> [--artifacts DIR]` is a dry run. It reads the sources with `git show` and the record, and refuses:

1. A shipped platform with no row, or a row whose platform has no source at that commit. Web is checked only when a row declares it.
2. A user-visible version that differs between platforms, or from the record's `version`.
3. A native build id that differs from the sources (Apple = `forkBuild`, Android = `100000 + forkBuild`, and the gradle `versionCode` must be exactly `100_000 + forkBuild`), that duplicates another target in its id space, that gives one target two ids, or that is not above the record's `previous` build for its id space.
4. A signing identity that is not the platform's: `apple-development:86RNYWFF97:5H4D7574Z4` for Mac and iOS, `android-debug` for Android and Android TV, `none` for web.
5. A missing artifact, a malformed digest, or a sha256 that differs from the record.

It accepts distinct valid counters: Apple 168 with Android 100168, and Apple 169 with Android 100169.

## Record

`tools/build/release-matrix.record` maps commit `c29b69c9`, version 3.3.4, previous builds 167 / 100167, and one row per artifact: Mac arm64 and x64 DMGs, the IPA, the standard and full phone APKs, the TV APK, with the expected signer and native id. Web is a commented example. Digests are `sha256:PENDING` because nothing was built or signed here; the validator refuses them until staging fills them in.

## Fixtures and exits

`bash tools/build/release-matrix.test.sh` (also under `/bin/bash` 3.2):

```
accepted (exit 0): valid matrix; distinct Apple 168 and Android 100168 counters; web included
refused (exit 1): shipped platform android-tv missing from the matrix -- missing platform in the matrix: android-tv
refused (exit 1): iPhone user-visible version differs from the Mac -- ios version 3.3.5 differs from 3.3.4
accepted (exit 0): distinct valid counters accepted: iOS 169 and Android 100169
refused (exit 1): duplicate build in one id space: TV shares the phone app id -- duplicate build 100168 in io.github.alexfoxtm.twindesk.android: android and android-tv
refused (exit 1): artifact digest differs from the record -- ios: digest mismatch for ios/dist/TwinDesk.ipa: record sha256:0000000000000000000000000000000000000000000000000000000000000000, file sha256:8e98d08544b03fad70290032b18eb52b028aa26e36bed413889357313e80c827
refused (exit 1): Android TV signed as Apple -- android-tv: signing identity apple-development:86RNYWFF97:5H4D7574Z4, expected android-debug for android-tv
refused (exit 1): iOS build is not above the previous release -- ios: build 168 is not above the previous apple-ios build 168
release matrix fixtures passed
```

The gate is not wired into CI (`test.yml` is routing); `docs/tests.md` records it as a new row.

---

# Release-verification receipt

- Worktree: `~/orca/tmp/t3-release-verify`
- Branch: `t3-release-verify`
- Base: `1932e425` (`Add the release-matrix receipt`; that receipt stays in this branch's history)
- Read-only: no build, sign, stage, install, tag, push, publish or device. No published feed edited.

## Draft matrix gate vs package verification

| Half | What it checks | What it does not check |
|---|---|---|
| `tools/build/release-matrix.sh` — **draft matrix gate** | The record's **DECLARED** values (version, native build, signing identity) against the commit's sources, and the sha256 of the **SUPPLIED** artifact bytes | It opens no package: no embedded metadata, no **ACTUAL** signer |
| `tools/build/release-verify.sh` — **package verification** | The version and build **EMBEDDED** in the artifact (`Info.plist` via `plutil`, APK via `aapt dump badging`) and the **ACTUAL** signer read from the artifact (`codesign -dvv`, `apksigner verify --print-certs`) | It does not build, sign, stage or decide distribution |

The distinction is in both script headers and in this receipt. The matrix gate's signer refusal now says `declared signing identity`.

## Contract

`tools/build/release-verify.sh ipa|app|apk <artifact> --version V --build N [--signer CLAIM]`

Denies when:

1. The embedded version metadata is missing (no `CFBundleShortVersionString`, no `versionName`).
2. The embedded version or build differs from the declared one.
3. A claimed signer has no actual signer readable from the artifact, or the actual signer differs.

Verifiable claims: `apple-development:<CERTID>:<TEAMID>`, `developer-id:<CERTID>:<TEAMID>`, `android-sha256:<64 hex>`. `android-debug` names a keystore, not an identity the artifact carries, so it is refused.

## AltStore coverage decision

- `altstore.json` is a source description with upstream `InukaAsith/TwinDesk` download URLs, icons and screenshots; its newest entry is 3.3.4 build 126. `docs/tests.md:350` already records that it deliberately describes the upstream IPA, not the fork release.
- Nothing in packaging or CI reads or publishes it. `.github/workflows/build-ios.yml` builds an unsigned IPA for sideloading; AltStore and SideStore are install paths the docs recommend, not feeds the fork ships.
- Verdict: AltStore is **not shipped by the fork**. Release coverage stays with the IPA row in the matrix plus `release-verify.sh ipa` on the artifact. `altstore.json` is not gated and was not edited; whether it moves is the owner's call.

## Cases and exits

`bash tools/build/release-verify.test.sh` (synthetic packages; stub `codesign`, `aapt`, `apksigner`; temp root abbreviated as `$WORK`):

```
accepted (exit 0): consistent synthetic IPA: 3.3.4 (168), actual signer matches the claim
refused (exit 1): IPA without CFBundleShortVersionString -- $WORK/artifacts/nometa.ipa: missing version metadata
refused (exit 1): IPA embeds 3.3.5 beside the declared 3.3.4 -- $WORK/artifacts/mismatch.ipa: embedded version 3.3.5 does not match declared 3.3.4
accepted (exit 0): consistent synthetic app: 3.3.4 (168), actual signer matches the claim
refused (exit 1): app claims a signer but codesign reads none -- $WORK/artifacts/TwinDesk.app: claimed signer apple-development:86RNYWFF97:5H4D7574Z4 but no actual signer could be read from the artifact
refused (exit 1): app claims another team than the artifact carries -- $WORK/artifacts/TwinDesk.app: claimed signer apple-development:86RNYWFF97:AAAAAAAAAA does not match actual apple-development:86RNYWFF97:5H4D7574Z4
accepted (exit 0): consistent synthetic APK: 3.3.4 (100168), certificate digest matches the claim
refused (exit 1): APK without versionName -- $WORK/artifacts/TwinDesk.apk: missing version metadata
refused (exit 1): APK claims a keystore name, not an identity read from the artifact -- $WORK/artifacts/TwinDesk.apk: claimed signer android-debug does not match actual android-sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
accepted (exit 0): the draft matrix gate still passes its own fixtures
release verification fixtures passed
```

Exit: `0`.

`bash tools/build/release-matrix.test.sh` still passes its own record (exit `0`), ending `release matrix fixtures passed`.

`docs/tests.md` gains a Release verification row beside Release matrix.

---

# Receipt — lane S (writer FIX, round 1/3)

- Read `AGENTS.md` in the coordinator repo first.
- Worktree: `git worktree add -b t3-mesh-ref-fix ~/orca/tmp/t3-mesh-ref-fix local/release-168-integrated`.
- No push, no upstream contact, no installs, no devices. `ws` came from the coordinator repo's
  `node_modules` via `NODE_PATH`; nothing was installed into this worktree.

## Bug and root cause

`mac/mesh/test/phones.test.js` failed with `ReferenceError: installedVersion is not defined` at
`mac/mesh/main.js:1509`. This is not a production defect. `mac/mesh/main.js` imports
`installedVersion` from `shared/updates.js` at module scope (line 89), so the real app is fine.

The test runs a *slice* of `main.js` (from `svc.nowPlaying =` onward) in a fresh VM context and
lists every global that slice needs. Commit `a82d8563` ("Compare Mac updates by the installed fork
build") changed the updater line to `installedVersion(app.getVersion(), forkBuild())` and updated
`mac/test/fork-isolation.js`, but did not add `installedVersion` (or `forkBuild`, the next
ReferenceError) to the `phones.test.js` sandbox. The sandbox already stubbed `Updates`, which hid
the gap until the constructor argument was evaluated.

`mac/test/fork-isolation.js` pins the exact source text `current: installedVersion(app.getVersion(),
forkBuild())` in both entry points, so the source is correct as written and the fix belongs in the
test harness, not in `main.js`.

## Fix

`mac/mesh/test/phones.test.js`: added the two globals the slice references, using the real
functions:

- `installedVersion: require('../../../shared/updates.js').installedVersion`
- `forkBuild: require('../../../shared/about.js').forkBuild`

No assertion changed. The existing test already pins the path: it executes the updater line and
asserts startup emits no `MaxListenersExceededWarning` and that the route's `closed` listener count
equals its max. Before the fix it failed at that line; after it, it passes.

## Results (`NODE_PATH=<coordinator>/node_modules node mac/mesh/test/<file>.test.js`)

| File | Exit | Passed | Failed |
|---|---|---|---|
| `phones.test.js` | 0 | 6 | 0 |
| `autojoin.test.js` | 0 | 6 | 0 |
| `kvm-portals.test.js` | 0 | 4 | 0 |
| `kvm-portal-return.test.js` | 0 | 18 | 0 |

Baseline before the fix (lane N): phones 5/1, autojoin 6/0, kvm-portals 4/0, kvm-portal-return 18/0.

Committed on branch `t3-mesh-ref-fix`, not pushed.

---

# Receipt — lane U round 1/3: .dmg build verification (writer FIX)

- Worktree: `~/orca/tmp/t3-dmg-verify-fix`
- Branch: `t3-dmg-verify-fix`, base `local/release-168-integrated` (`c29b69c9`)
- Files: `mac/test/candidate-evidence.js` (fix + fixture), `mac/test/candidate-evidence-dmg-gap.js` (lane R's test, tightened), this receipt.
- Credit: the regression fixture is lane R's (`t3-dmg-gap-test`, head `92663623`). Its `mac/test/candidate-evidence-dmg-gap.js` was imported from that branch, and its two gap proofs became refusal assertions; a consistent-DMG case was added.

## What changed

`inspectMacImage` no longer trusts the record. After `hdiutil imageinfo` it attaches the image read-only to a private mountpoint, reads the one top-level `.app`'s `Contents/Info.plist`, and detaches in a `finally`. It sets the embedded `CFBundleIdentifier` and numeric `CFBundleVersion`, so `verifyTarget`'s build comparison now runs: the claimed build must equal the embedded one and `ios/ForkBuild.xcconfig`. A missing app, missing plist, or missing/non-numeric build is a problem, so a `.dmg` never reaches `verifyTarget` with `build` null and no problem: the old `inspected.build !== null` skip can no longer accept an image. A wrong bundle id is refused by the existing id check. The variant stays a note (`variant not verified: a .dmg app has no flavor suffix`). No non-DMG parser or target changed.

The existing fixture now builds its DMG with `TwinDesk.app/Contents/Info.plist` at 168 (accepted) and adds a 167 image (refused, `metadata build 167`).

## Runs

Before the fix (base verifier): `node --test mac/test/candidate-evidence-dmg-gap.js` exit `1`, tests 3, pass 0, fail 3.

After the fix:

- `node --test mac/test/candidate-evidence-dmg-gap.js` exit `0`: tests 3, pass 3, fail 0, skipped 0.
- `node mac/test/candidate-evidence.js` exit `0` (`candidate-evidence: ok`): 36 synthetic record checks, including the new stale-DMG refusal; IPA/APK cases unchanged and passing (aapt2 and android.jar present).

No push, no build, no install, no device. `hdiutil attach` is read-only and every mount was detached (checked: none left in `hdiutil info`).

---

# Lane E (writer, round 1/3, docs-only) — receipt

Branch `t3-docs-rows` on worktree `~/orca/tmp/t3-docs-rows` (base `local/release-168-integrated`).
Touched only `docs/tests.md` (28 added rows) and this receipt. No code, no test files, no push.

Added Existing-coverage rows for every test file in `git diff --name-only 81a70dae HEAD`
whose basename had no row, each describing only what the test asserts (read in full).

Intentionally rowless (helpers, not asserting tests — no coverage claim per AGENTS.md):
`ios/test/replaykit-stub.swift` (substituted ReplayKit module),
`ios/test/run-broadcast-session.py` (runner, named in the broadcast-session row),
`mac/test/route-copy/fork-install.sh` (installer under test, named in the auto-target row),
`.github/workflows/test.yml` and `docs/tests.md` (not tests).

---

# Receipt — lane P (writer, round 1/3, docs-only one-liner)

- Scope: docs-only one-liner in `docs/architecture.md` (line 25) + this receipt.
- Change: line 25 named only the phone gradle file; added the
  `android-tv/app/build.gradle.kts` reference in the same link style and
  noted the `100000 + forkBuild` `versionCode` rule covers phone and TV.
- Drift source: lane H audit, branch `t3-tv-android-audit`, commit 59a36e43 —
  phone `android/app/build.gradle.kts:25-26` and TV
  `android-tv/app/build.gradle.kts:37-38` share the rule.
- No code touched. No push, no upstream.

---

# Receipt — lane W round 2/3: DMG-tightening row and gap-row update

- Worktree: `~/orca/tmp/t3-docs-new-fixtures-2`
- Branch: `t3-docs-new-fixtures-2`, base `1bdd1805` (successor of lane W round 1)
- Changed: `docs/tests.md` (one row updated, one added in Existing coverage), this receipt. No other file.
- Integration-risk probe (coordinator repo): `t3-dmg-verify-fix`, `t3-mesh-ref-fix` and `t3-updater-precedence-test` are all visible; `t3-dmg-verify-fix` and `64df928f` both resolve to `64df928f fix(mac): verify the .dmg's embedded app build`. Lane U's work is present, so this does not block lane A's merges. Round 1's receipt said that branch had no commits beyond the base; that was wrong.
- Read from `64df928f`: `mac/test/candidate-evidence-dmg-gap.js` (tightened), `mac/test/candidate-evidence.js` (fix and stale-DMG fixture case), and the commit message.

## Rows

1. **DMG build trust** (updated, `existing`): now describes the tightened test's current assertions. A stale embedded build (167 against a record's 168) is refused naming `metadata build 167`, a bare image is refused for `has no .app bundle`, and a consistent image is accepted with only the variant left as a note. It no longer "fails on purpose"; it is a regression test.
2. **DMG embedded build** (added, `existing`): the fix attaches the image read-only, reads the one app's `Info.plist`, detaches it, and compares the record's build with the image's own. The main fixture refuses a 167 image for a 168 record, accepts a consistent one with only `variant not verified`, and still refuses text renamed to a `.dmg`.

## Run

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `scope: docs - 26 files, 26 reachable, 0 not`


---

# Lane Y receipt: iOS About links name the fork

- Worktree: `~/orca/tmp/t3-ios-about-fork`
- Branch: `t3-ios-about-fork`
- Base: `local/release-168-integrated` at `c29b69c9`
- Head: this commit (one commit on the base)
- Lane: Y, writer SubQ Savant, round 1/3, severity High

## Bug

`ios/TwinDesk/UI/Pages.swift` `AboutView` opened `github.com/InukaAsith/TwinDesk`
(upstream) for Source code, Releases and Report a problem, while the Android handset
About already names the fork. Fork installs come from `github.com/alexfoxtm/TwinDesk`
(AGENTS.md § 1.5).

## URLs changed

| Row | Before | After |
|---|---|---|
| Source code link | `https://github.com/InukaAsith/TwinDesk` | `https://github.com/alexfoxtm/TwinDesk` |
| Releases link | `https://github.com/InukaAsith/TwinDesk/releases` | `https://github.com/alexfoxtm/TwinDesk/releases` |
| Report a problem link | `https://github.com/InukaAsith/TwinDesk/issues` | `https://github.com/alexfoxtm/TwinDesk/issues` |
| Source code hint text | `github.com/InukaAsith/TwinDesk` | `github.com/alexfoxtm/TwinDesk` |

Kept upstream on purpose, as on the Mac (`shared/about.js`) and the handset: the
credited portfolio (`inukaasith.vercel.app`) and the licence (`.../blob/main/LICENSE`).

## Fixture

`mac/test/about-fork-link.js` `facts()` now reads the iOS `AboutView` and the handset
`AboutPage`, and `check()` refuses any upstream GitHub URL there except the credited ones.

- iOS About GitHub URLs: 4, upstream 1 (licence only)
- Handset About GitHub URLs: 4, upstream 2 (upstream releases row + licence)
- TV About upstream: 0

Before the fix (Pages.swift stashed): `node mac/test/about-fork-link.js` -> exit 1,
`AssertionError: iOS About source link names the fork` (actual upstream, expected fork).
After: `about-fork-link: ok` -> exit 0.

## Extensions

`ios/Share` and `ios/Broadcast` carry no About text and no project URL (only Apple's
plist DTD). Nothing to fix there.

## Observed, out of lane

`ios/tools/altstore-entry.sh` still downloads the IPA from `InukaAsith/TwinDesk`
(upstream). That is a distribution tool, not About UI, so it is left for its own lane.

---

# Lane receipt: Web download card, About and updater fallback name the fork

- Worktree: `~/orca/tmp/t3-web-fork-links`
- Branch: `t3-web-fork-links`
- Base: `local/release-168-integrated` at `c29b69c9`
- Head: this commit (one commit on the base)
- Lane: Web writer fix, round 1/3, likely High

## Bug

TwinDesk Web's download card and About page handed out upstream
(`InukaAsith/TwinDesk`) links and binaries: the IPA lookup, the macOS DMG /
Intel DMG / Android APK rows, the Android app offer, the Source code and
Report a problem rows, and the updater modal's fallback.

## URLs changed

| Place | Before | After |
|---|---|---|
| Download card base | `https://github.com/InukaAsith/TwinDesk/releases` | `https://github.com/alexfoxtm/TwinDesk/releases` |
| IPA lookup (`latestIpa`) | `https://api.github.com/repos/InukaAsith/TwinDesk/releases?per_page=15` | `https://api.github.com/repos/alexfoxtm/TwinDesk/releases?per_page=15` |
| Android app offer | `https://github.com/InukaAsith/TwinDesk/releases/latest` | `https://github.com/alexfoxtm/TwinDesk/releases/latest` |
| About Source code | `github.com/InukaAsith/TwinDesk` | `github.com/alexfoxtm/TwinDesk` |
| About Report a problem | `https://github.com/InukaAsith/TwinDesk/issues` | `https://github.com/alexfoxtm/TwinDesk/issues` |
| Updater modal fallback | `https://github.com/InukaAsith/TwinDesk/releases` | `https://github.com/alexfoxtm/TwinDesk/releases` |

The download card's platform rows now open the fork's releases page instead
of building asset URLs: the fork publishes source releases under tags with a
build number (`v3.3.4-168`) that this page does not know (it has only the
marketing version), so `releases/download/v3.3.4/...` would be a dead link.
This is the Mac/TV About convention, a releases row rather than guessed
assets. The IPA row still asks the API for the newest release with an IPA,
now only the fork's; an IPA cached before this change is not reused.

Kept upstream on purpose, as on the Mac, iOS and handset About: the credited
portfolio (`inukaasith.vercel.app`) and the upstream licence
(`.../blob/main/LICENSE`).

## iOS check (lane Y)

Lane Y (`t3-ios-about-fork`, `2362f144`) already fixed everything actionable
in `ios/TwinDesk/UI/Pages.swift`: the `github`, `releases` and `issues`
constants (963-965) and the Source code hint text (983). What remains at
966 and 1032-1033 is the credited upstream licence, deliberately kept by
the Mac/TV convention, and the All releases hint copy (986-987,
"TwinDesk for macOS, Windows and Linux") that is not a URL. Nothing was
changed here, so the two lanes do not fight over the same file.

## Fixture

New `shared/test/web-fork-links.js`, run with `node shared/test/web-fork-links.js`
(it joins the hosted `shared/test/*.js` loop). It pins the IPA lookup, the
cached IPA guard, the download card base, the Android app offer, the About
Source code text and link, the Report a problem link, the credited licence
and the updater fallback, scans every GitHub URL in the page, and proves an
upstream mutant of each route fails.

- Before the fix (changes stashed): exit 1.
- After: `web-fork-links: ok`, exit 0.
- `shared/test/web-send.js`, `shared/test/web-i18n.js` and
  `shared/test/page-scripts.js`: exit 0.
- `docs/tests.md`: new coverage row.

Observed, out of lane: `shared/web/webpush.js:24` still uses the upstream URL
as the VAPID subject (not a download or About link). No push, build, install,
device work or version bump was done.

---

# Lane Y receipt: handset About fork links pinned

- Worktree: `~/orca/tmp/t3-handset-about`
- Branch: `t3-handset-about`
- Base: `local/release-168-integrated` at `c29b69c9`
- Head: this commit (one commit on the base)
- Lane: Y, writer SubQ Savant, round 2/3 (follow-up)

## Finding

`android/app/src/main/java/com/twindesk/android/MainActivity.kt` `AboutPage`
(line 2937 area) has 4 GitHub URLs, 2 of them upstream. The source and releases
rows already name the fork:

| Row | URL |
|---|---|
| Source code | `https://github.com/alexfoxtm/TwinDesk` |
| Releases | `https://github.com/alexfoxtm/TwinDesk/releases` |
| Upstream releases | `https://github.com/InukaAsith/TwinDesk/releases` |
| Licence | `https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE` |

The upstream releases row says it is a different app and is not installed as an
update, matching the Mac `upstream` key. The licence stays on the upstream
repository that owns the text, as on the Mac. No Kotlin URL changed.

## Fixture

`mac/test/about-fork-link.js` did not read the handset, so it could not catch a
regression there. `facts()` now pins `handsetSourceText` and `handsetAbout`, and
`check()` refuses any handset About GitHub URL other than the four above, pins
each row's opened URL, and keeps the expected upstream count at 2. Mutants prove
an upstream source, releases or licence link fails.

## Evidence

- Before: `node mac/test/about-fork-link.js` -> `about-fork-link: ok`, exit 0.
- With the handset source row changed to upstream in place: exit 1,
  `AssertionError: handset About Source code row shows the fork`.
- File restored, final: `about-fork-link: ok`, exit 0.
- No push, no install, no device work.

---

# Receipt — SubQ writer docs, round 1/3: About fork links and iOS translations

- Worktree: `~/orca/tmp/t3-docs-about-rows`
- Branch: `t3-docs-about-rows`, base `742fb1fc`
- Changed: `docs/tests.md` (two rows added in Existing coverage), this receipt. No other file.

## Read

- `2362f144` on `t3-ios-about-fork`: `mac/test/about-fork-link.js` and `ios/TwinDesk/UI/Pages.swift`, plus the commit message and its receipt.
- `28c3e6dd` on `t3-ios-i18n-fix`: `ios/Broadcast/SampleHandler.swift` and the `shared/test/ios-i18n.js` scanner, plus the commit message.

## Rows

1. **About fork links** (added, `existing`): the extended fixture now also reads the iOS `AboutView` and the Android handset `AboutPage`. It requires the iOS source, releases and issues links, and the Source code hint, to be the fork; keeps only the credited upstream licence upstream; and refuses any other upstream GitHub URL in the iOS About. It requires the handset Source code row to be the fork and allows upstream only for the different-app releases row and the credited licence. It also checks the Mac and TV About, and has a failing case for an upstream Mac, TV, iOS or handset link.
2. **iOS translations** (added, `existing`): the `tr()` fix puts each Broadcast end message back as a visible `tr("…")` literal at its call site and passes the translated string to the `NSError`. The row describes what `ios-i18n.js` asserts: every `tr()` text in TwinDesk, Share, Broadcast and the web pages has a translation in each of the 8 catalogs, with the same placeholders and no extra entry, plus the picker, the extensions' catalogs, the lproj strings and the Hebrew checks.

## Run

- `node mac/test/about-fork-link.js` in a `2362f144` tree: `about-fork-link: ok`, exit 0.
- `node shared/test/ios-i18n.js` in a `28c3e6dd` tree: `ios-i18n: 1193 texts in 8 languages, placeholders checked`, exit 0.
- The 17 sibling i18n suites (`shared/test/i18n*.js`, `android-i18n.js`, `web-i18n.js`): 17 pass, 0 fail.

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `scope: docs - 26 files, 26 reachable, 0 not`

---

# Receipt — SubQ writer docs micro-lane, round 1/3: Release matrix row

- Worktree: `~/orca/tmp/t3-docs-validator-row`
- Branch: `t3-docs-validator-row`, base `41ab8ae8` (round-5 integration receipt)
- Changed: `docs/tests.md` (Release matrix row updated), this receipt. No other file.
- Closes round-5 M5: the row no longer describes the pre-hardening fixture.

## Read

- `23350a9f` (`t3-matrix-harden` head), `tools/build/release-matrix.test.sh` in full (209 lines). The same file at `71ad2de5` and at the base `41ab8ae8` is byte-identical (`diff` clean), so the row describes the code in this tree. `71ad2de5`'s commit message and its own `docs/tests.md` hunk were read; the row below was written from the test file, not copied.

## Row

**Release matrix** (updated, `new`): the rule now also says a .app bundle is identified by CDHash and a file by sha256. The assertion text keeps the accepted 168/100168 matrix (web included) and the accepted 169/100169 counters, and adds the accepted space path in double quotes and with backslash escapes. It records the .app bundle accepted through codesign's CDHash, and the refusals: a sha256 identity on a bundle, a differing CDHash, an unsigned bundle, a CDHash on a regular file, and a missing bundle. The older refusals stay: missing android-tv platform, iPhone 3.3.5 beside the Mac's 3.3.4, a TV build duplicating the phone app's id space, a changed IPA digest, an Android TV row signed as Apple, and an iOS build equal to the previous release. An unterminated quote is added. The kind names the codesign stub.

## Run

`bash tools/build/release-matrix.test.sh` -> exit 0, `release matrix fixtures passed` (17 fixtures: 5 accepted, 12 refused). The new ones, quoted:

- `accepted (exit 0): artifact path with a space, written in double quotes`
- `accepted (exit 0): artifact path with a space, escaped by backslashes`
- `accepted (exit 0): .app bundle verified by CDHash via codesign; path with a space`

Each new refusal is its own class with its own message: `bundle missing: ...Ghost.app`, `a .app bundle is identified by cdhash, not: sha256:...`, `a regular file is identified by sha256, not cdhash`, `codesign cannot read the bundle: ...Broken.app`, `CDHash mismatch for ios/dist/TwinDesk Fork.app: record cdhash:00000000..., bundle cdhash:c0b70d54...`, and `record line 3: unterminated " quote`. The fixture asserts the nonzero exit; the messages were read from this run.

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `scope: docs - 26 files, 26 reachable, 0 not`

No push, no build, no install, no device.

---

# Receipt: mesh control wiring for the phone's preinstalled apps

Gap 2 from the t3-port-coverage audit (4c44d9a2): the `sysApps` and `textBackup` control
wiring in `mac/mesh/ipc.js` and `mac/mesh/preload-control.js` (ported in 03b41228 and
52cf91fc) had no module test.

Base: `af6eaabd`.

## What was added

`mac/mesh/test/phone-apps-wire.test.js` — loads the real `mac/mesh/ipc.js` and
`mac/mesh/preload-control.js` against a fake Electron (a collecting `ipcMain`, a
dispatching `ipcRenderer`, a `contextBridge` that keeps the exposed API) and a fake phone
bridge whose `adb.run` answers as a real one would. No sockets, no device.

It pins:

- Route registration: `sysApps` and `textBackup` are handled, and the preload exposes both.
- Dispatch: `sysApps` lists all/installed/disabled packages, sends
  `pm uninstall -k --user 0 <pkg>` for `remove` and
  `cmd package install-existing --user 0 <pkg>` for `restore` to the active serial, and a
  package the phone needs never reaches adb.
- Call-time bridge read: with the bridge off the handler answers the wireless-debugging
  sentence and runs no adb command; once ready it uses the new serial.
- `textBackup` reaches the active phone's hub and returns its answer; the preload sends no
  argument, while `sysApps` passes its request through unchanged.

## Exits

- `node mac/mesh/test/phone-apps-wire.test.js` → exit 0 (4 passed).
- Mutant A (`if (a === 'remove')` dispatches `restore` in ipc.js) → exit 1, fails
  "sysApps dispatches list, remove and restore over the phone bridge".
- Mutant B (preload `sysApps` drops its argument) → exit 1, same test.
- Mutant C (`textBackup` route removed) → exit 1, fails "both routes are registered and the
  preload exposes them".
- Source restored, test green again → exit 0.

No push, no device, no build.

---

# Receipt: pin the iOS viewer key-modifier mapping

- Round 1/3 of the SubQ writer test. Worktree `~/orca/tmp/t3-ios-keys-pin`, branch `t3-ios-keys-pin`, base `af6eaabd`.
- Gap 1 from the port-coverage audit (`t3-port-coverage` @ `4c44d9a2`, `PORT-COVERAGE-AUDIT-R1.md`):
  iOS viewer key modifiers (port `c7d886b4` of upstream `9683e3cf`) had no pinning test; only the
  Android half was covered by `shared/test/viewer-viewport.js`.
- New test: `shared/test/viewer-key-mods-parity.js`. It reads each source as written and fails on
  drift, a missing or duplicated modifier, or a shared bit.

## Mapping pinned

| Modifier | Android `viewer.js` `modBits` | iOS `Screen.swift` `Keys.mods` | iOS `TextFocus.swift` `HeldKeys.modifiers` | Mac `viewer-keys.js` `mods` |
|---|---|---|---|---|
| Shift | `shiftKey` → 1 | `.shift` → 1 | `ShiftLeft`/`ShiftRight` → 1 | `shift` → 1 |
| Control | `ctrlKey` → 2 | `.control` → 2 | `ControlLeft`/`ControlRight` → 2 | `control` → 2 |
| Alt/Option | `altKey` → 4 | `.alternate` → 4 | `AltLeft`/`AltRight` → 4 | `alt` → 4 |
| Command/Meta | `metaKey` → 8 | `.command` → 8 | `MetaLeft`/`MetaRight` → 8 | `meta` → 8 |

## Exits

- `node --check shared/test/viewer-key-mods-parity.js` → 0.
- `node shared/test/viewer-key-mods-parity.js` → 0
  (`viewer-key-mods-parity: iOS and Mac modifier bits match the Android viewer`).
- Mutant: `Keys.mods` `.command ? 8 : 0` changed to `? 4 : 0` in `Screen.swift` →
  `node shared/test/viewer-key-mods-parity.js` exit 1 (`AssertionError: Keys.mods is the Android
  viewer's mapping`, `meta: 4` vs `8`). Source restored with `git checkout --`; mutant not committed.
- `node shared/test/viewer-viewport.js` → 0 (the existing Android pin still passes).

## Scope

- Files: the new test and this receipt only. No product code, no docs (the task's file scope), no
  push, no devices.
- Unresolved: the test pins the bit mappings, not the UIKit event wiring
  (`KeyProxy.pressesBegan`/`pressesEnded` → `onKey` → `key()`); that still needs a simulator or device.

---

# Receipt: docs pins for the port-coverage, version, bundle, i18n and recv-link lanes (SubQ writer docs, round 1/3)

- worktree: `~/orca/tmp/t3-docs-pins-2`, branch `t3-docs-pins-2`, base `962b448f`.
- Scope: `docs/tests.md` and this receipt only. No push.
- Suites were read from their lane branches: `t3-gaps-456` (a880c245), `t3-gaps-789` (e8af6ea8) with the gap 7 hardening (86da6307), `t3-vercode-pin` (5907544e), `t3-bundle-pin` (64f47e30), `t3-mac-trscan` (5aed05bc), `t3-port-recvlink` (c2752580).

## Rows added to docs/tests.md

| Row | Source suite(s) |
|---|---|
| Mac phone camera without wireless debugging | `mac/test/phoneview-camera-no-adb.js` |
| iOS signer app list and Refresh all | `ios/test/run-signer-view.py` |
| Phone notification settings in the gear (hardened at 86da6307) | `mac/test/notif-gear-settings.js` · `shared/test/search-opens-gear.js` |
| Recent double-click copy | `shared/test/ui-feed-dblclick.js` |
| Glass update banner | `shared/test/ui-glass-updater-banner.js` |
| Android version code contract | `shared/test/version-code.js` |
| Fork bundle and package ids | `mac/test/fork-bundle-ids.js` |
| Mac translations | `shared/test/mac-i18n.js` |

Two existing rows were extended for `t3-port-recvlink`: Mac received filenames (`shared/test/drop-async.js`), and Received names (`shared/test/web-upload.js` · `shared/test/drop.js`).

Each row describes what its suite asserts, read from the lane branch, not from its receipt.

## Reachability

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` exit 0:

`scope: docs - 26 files, 26 reachable, 0 not`

No test was run here: this is a docs-only tree, and the lane receipts hold the suite exits.
