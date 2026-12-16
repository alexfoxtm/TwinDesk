# Receipt: the pointer never follows a private mirror

- Branch: `t3/pointer-privacy-fix` (from fork main `74c79590`)
- Code head: `d295e83712a9a965840e228fc9f66d3b129ffd9b`
- This receipt commit is on top; code diff vs `74c79590` is two files only.

## Why

Astra settle HOLD named this the single remaining REAL High: `PointerScreen`
did not propagate `Display.FLAG_PRIVATE`, so `pointerDisplay()` built its
`ScreenState` with `appWindow` only and neither the panel choice nor either
fallback excluded a screen-share mirror (private virtual display, `AUTO_MIRROR`
alone, `STATE_ON` while running). With the inner panel off, the mirror could
take the pointer and the Mac was told the mirror's scaled size.

## What changed (code commit `d295e837`)

`android/app/src/main/java/com/twindesk/android/PointerDisplay.kt` (+17/−6):

- `PointerScreen.virtual` (default `false`).
- `Display.madeByApp()` = `FLAG_PRIVATE` set or the scrcpy app-window name.
- `Display.pointerScreen()` sets `virtual = madeByApp()`; `activeDisplay()`
  maps with `madeByApp()` and falls back past app-made displays.
- `pointerDisplay()` maps with `it.virtual`, active fallback is
  `firstOrNull{id} ?: firstOrNull{!virtual} ?: first()`, DeX pick adds
  `&& !virtual`.
- `activeDisplayId`, `displayChangeMatters`, `ShareDisplay`/`following`
  untouched: `followId` behavior preserved.

`android/app/src/test/java/com/twindesk/android/PointerDisplayTest.kt` (+48):

- `aVirtualDisplayIsNeverThePointerTargetEvenWhenOn` (private mirror before
  cover, private-only mirror-first fallback, scrcpy window, DeX
  private-presentation without monitor).
- `aPrivateMirrorDisplayIsNotThePointer` (real `ShadowDisplayManager` display
  with `FLAG_PRIVATE` + `STATE_ON`).
- Default-panel-off was already covered by
  `thePointerFollowsTheCoverDisplayWhenTheInnerPanelIsOff`, kept as is.

## Tests

| Suite | Command (from `android/`) | Result |
|---|---|---|
| `PointerDisplayTest` | `./gradlew :app:testFullDebugUnitTest --tests 'com.twindesk.android.PointerDisplayTest' --tests 'com.twindesk.android.PointerTest' --tests 'com.twindesk.android.PointerFrameTest' --offline` | 12 + 11 + 4 = 27/27, 0 failures, 0 errors |
| Mutation | source fix reverted | both new tests fail (writer-checked) |
| Astra 6.3 re-verify | independent, `--rerun` 12/12 | **PASS — mergeable**, no scope creep, no secrets/signing/owner-blocked items |

## Push

- FF check: `origin/main` (`74c79590`) is an ancestor of this branch; push is
  `git push origin t3/pointer-privacy-fix` (new ref, no force, no tag moves).
- Keychain lane (`t3/macos-keychain-prompt`, Astra HOLD on missing helper
  entitlements + migration-write abort risk) stays parked, untouched.

---

# Integration receipt: t3-integrated-final2 (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-final2`
- branch: `t3-integrated-final2`, base `a7ce89d5` (`alexfoxtm/main`, verified with `git ls-remote alexfoxtm refs/heads/main`)
- head: this commit (the receipt is committed with it)
- direction: merge only the coordinator's cleared items, after checking each tip exists and its commit message matches the reviewed fix. No push, no upstream, no install, no device.
- the earlier attempt at this path is kept as branch `t3-integrated-final2-round0` (`1a7cf04c`); it predates the current main, so this round starts from main.

## Merge table

| # | Lane | SHA | Result | Verdict basis |
|---|---|---|---|---|
| 1 | socket-fix3 `t3-socket-fix3` | `d88f342c` | merged `58ade9fd`. `web/app.js` conflict: kept the lane's `lostSocket()` refactor and main's viewer-preserving branch inside it; `docs/tests.md` auto-merged | tip subject `web: reconnect at once when a silent socket is dropped` matches the reviewed fix |
| 2 | android-unicode-3 `t3-android-unicode-3` | `20fa34b3` | merged `d293d20e`. `receipt.md` unioned; `docs/tests.md` and `viewer.js` auto-merged | tip subject `fix(android): join Thai and Lao AM vowels to the preceding consonant` |
| 3 | view-reconnect `t3-viewer-reconnect` | `9c9719f8` | already in main (ancestor check) | tip in `a7ce89d5` |
| 4 | transport-tile `t3-transport-tile` | `83f987fb` | already in main | tip in `a7ce89d5` |
| 5 | mesh-wire `t3-mesh-wire-pin` | `d9cc0a7b` | already in main | the brief's `d9c90a7b` does not exist here (typo); `d9cc0a7b` is the real tip and is in `a7ce89d5` |
| 6 | vercode `t3-vercode-pin` | `5907544e` | already in main | tip in `a7ce89d5` |
| 7 | keys `t3-ios-keys-pin` | `4ff0d2fd` | already in main | tip in `a7ce89d5` |
| 8 | iphone-keyboard `t3-kb-unicode` | `c8ca0310` | already in main (iOS/Mac part; the diff touches no Android file) | tip in `a7ce89d5` |
| 9 | turn-race `t3-turn-race-fix` | `d9c90ceb` | already in main | tip in `a7ce89d5` |
| 10 | headless-test `t3-headless-contract` | `811f3ec9` | already in main | tip in `a7ce89d5` |
| 11 | headless-fix `t3-headless-fix2` | `0360a9ff` | already in main | tip in `a7ce89d5` |
| 12 | buildapp-guard `t3-buildapp-node` | `d27cf178` | already in main | tip in `a7ce89d5` |
| 13 | toolchain-pin `t3-toolchain-check` | `7187c8d6` | already in main | tip in `a7ce89d5` |
| 14 | installer-live `t3-installer-live` | `711621ef` | already in main | tip in `a7ce89d5` |
| 15 | installer-cleanup `t3-installer-cleanup` | `a6ed4115` | already in main | tip in `a7ce89d5` |
| 16 | gaps-789 `t3-gaps-789` | `e8af6ea8` | already in main | tip in `a7ce89d5` |
| 17 | gaps-789-hardening `t3-gap7-harden` | `86da6307` | already in main | tip in `a7ce89d5` |
| 18 | bundle `t3-bundle-pin` | `64f47e30` | already in main | tip in `a7ce89d5` |
| 19 | screen-row `t3-screen-row` | `90fb0c95` | already in main | tip in `a7ce89d5` |
| 20 | sharedrev `t3-sharedrev-pin` | `78653adf` | already in main | tip in `a7ce89d5` |
| 21 | recvlink `t3-port-recvlink` | `0c572e05` | already in main | tip in `a7ce89d5` |
| 22 | wfd `t3-wfd-listener` | `9db66384` | already in main | tip in `a7ce89d5` |
| 23 | coldstart `t3-perf-coldstart` | `a16f29ec` | merged `eb07e78b`. `docs/tests.md` conflict unioned (Web viewer reconnect + Startup order rows); `receipt.md` unioned; `mac/main.js` auto-merged | tip subject `perf(mac): start the control window before the rest of the wiring` |
| 24 | pushopt-2 `t3-perf-push-2` | `4e614b47` | merged `dfc4218d`. `receipt.md` unioned only | tip subject `perf(desktop): send the ping alone in Mesh too, and keep the phone's cable` |
| 25 | nospec-sweep | — | skipped: no such lane or branch exists in this repository | searched every ref for `nospec`: none |
| 26 | trackpad-2 `t3-trackpad-fix2` | `107798cf` | already in main | tip in `a7ce89d5` |
| 27 | longpress `t3-longpress-drag` | `2bdd7150` | merged `914852ab` (clean) | tip subject `Viewer: a hold keeps the right button down, so a slide right-drags` |
| 28 | multifinger `t3-multifinger` | `08658026` | merged `172ff45b`. `viewer.js`, `viewer-viewport.js`, `docs/tests.md`, `receipt.md` conflicts unioned; `viewer-viewport.js` runs green (exit 0) | tip subject `viewer: two/three-finger taps click as Remote does` |
| 29 | a11y-switches2 `t3-a11y-switches-2` | `b3d02ed2` | merged `6ac2cdff`. `receipt.md` unioned; brings the same lane's round-1 commit `e07d294f` | tip subject `t3-a11y: keep a ToggleRow's detail in its screen-reader name` |
| 30 | a11y-transport `t3-a11y-transport` | `e34a0583` | already in main | tip in `a7ce89d5` |
| 31 | gaps re-run heads | see Unresolved | skipped as duplicates: the only gaps branches not in main are `t3-installer-gaps` `bfda19fc` and `t3-installer-gaps-2` `5f3cbe7e`, analysis-doc commits not identical to merged content (`git cherry` shows them unmerged); the merged gaps heads `e8af6ea8`/`86da6307` are already ancestors | content comparison, not just names |

All 29 requested tips are ancestors of this branch (`git merge-base --is-ancestor`, checked after the merges).

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0, the `.node-version` pin); `NODE_PATH` pointed at the coordinator worktree's `node_modules` (ws 8.x; no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| Shared fixtures | every `shared/test/*.js` except `movebench.js` (374 files) | 0 each |
| Mac suites | every `mac/test/*.js` except the two Electron ones (`mirror-toolbar-electron.js`, `wake-watch.js`), split as in `test.yml` | 0 each |
| Mac gate | `fork-identity`, `fork-links`, `fork-isolation`, `fork-ssh-isolation`, `input-pen`, `phoneview-minimized`, `phoneview-fold` (--test), `menu-bar-title` (--test), `direct-pairing` (--test) | 0 each |
| Mesh gate | `mac/mesh/test/phones.test.js`, `mac/mesh/test/autojoin.test.js` | 0 each |
| Local API Debug client | `node tools/twindesk-mcp/test.js` | 0 |
| Build contract fixtures | `bash tools/build/release-guard.test.sh`, `bash tools/build/local-build.test.sh` | 0 each |
| Go network tests | `go test -tags 'ts_omit_logtail ts_omit_portmapper' -count=1 ./...` with `TWINDESK_NETWORK_TEST_ROOT` | 0 |
| Syntax | `node --check` on every tracked `*.js` outside `web/` and `node_modules` | 0 each |
| Switch labels (Swift) | `xcrun swiftc -o ... ios/test/switch-labels.swift && switch-labels .` | 0 (`7 Toggle calls, 56 ToggleRow calls, 54 ToggleRow labels, 0 unnamed`) |
| Switch labels (Android) | `./gradlew --no-daemon :app:testFullDebugUnitTest --tests '*SwitchRowSemanticsTest' --tests '*SwitchLabelTest' --offline` in the compile slot | 0 (`BUILD SUCCESSFUL`; SwitchRowSemanticsTest 3 tests, SwitchLabelTest 2 tests, 0 failures) |

Whole sweep: 504 passed, 3 failed. Of the 3:

| Suite | Exit | Cause | Base `a7ce89d5` |
|---|---|---|---|
| `mac/mesh/test/mesh-5.test.js` | 1 | `Cannot find module 'electron'` (no `mac/node_modules` here) | same exit 1, same error |
| `mac/mesh/test/pooled.test.js` | 1 | `Cannot find module 'electron'` | same exit 1, same error |
| `mac/mesh/test/switch.test.js` | 1 | **integration gap**, not environmental: coldstart defers `mac/link.js` into `loadLater()`, which runs inside `app.whenReady()`, and this test's Electron stub deliberately never runs it, so its `mac/link.js` assertion failed. The test now asserts only the entry (`mac/main.js`); the deferred order is checked by `mac/test/startup-order.js` | base passes (exit 0) because main loads everything eagerly |

After that one test edit, `node mac/mesh/test/switch.test.js` exits 0 (3 passed). No ws flake needed a `NODE_PATH` re-run.

## Unresolved

- `nospec-sweep`: no such lane or branch.
- gaps re-run heads: the unmerged `t3-installer-gaps` heads are analysis documents, not identical to merged content; skipped as duplicates per the rule.
- Two mesh suites fail here only because Electron is not installed in this worktree; they fail identically on base.
- Nothing is pushed.
# Receipt: switch test drives whenReady, round 1/3 (SubQ writer FIX)

- Worktree: `~/orca/tmp/t3-switchtest-fix`
- Branch: `t3-switchtest-fix`, base `168e7ee6` (perf batch head; the coldstart change `a16f29ec` is merged in)
- Files: `mac/mesh/test/switch.test.js`, this receipt. No product code, no push, no device.

## Finding

After the reviewed coldstart change (`a16f29ec`), `mac/link.js` loads in `loadLater()` inside the `whenReady` callback. `switch.test.js` stubbed `whenReady().then` to never call its callback, so `mac/link.js` stayed unloaded and "the one-to-one app loaded" failed. It fails the same at `a16f29ec` alone and passes at the base.

## Fix (the test, not the coldstart change)

`start()` now records the `whenReady` callback and, by default, runs it, returning the module graph before and after (`before`, `after`, `error`). The off cases assert `mac/link.js` is absent at startup and present once ready, and keep the no-mesh checks on the startup graph. The on case passes `ready: false`, since `mesh/main.js` owns its own callback. The child exits after the snapshot, as startup leaves timers and listeners.

## Exits (read from the log)

`NODE_PATH` pointed at a Mac checkout's `mac/node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| Green | `node mac/mesh/test/switch.test.js` | 0 (3 passed) |
| Mutant: original test restored | the same | 1 (`the one-to-one app loaded`) |

---

# Integration receipt: t3-integrated-perf (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-perf`
- branch: `t3-integrated-perf`, base `a7ce89d5` (`alexfoxtm/main`, verified with `git ls-remote alexfoxtm refs/heads/main`)
- head: this commit (the receipt is committed with it)
- direction: merge only the two coordinator-cleared perf items. No push, no upstream, no install, no device.

## Merge table

| # | Lane | SHA | Result | Verdict basis |
|---|---|---|---|---|
| 1 | `t3-perf-coldstart` | `a16f29ec` | merged `8cae7eac`. `receipt.md` unioned; `docs/tests.md` kept both sides' rows | The brief tip exists and its commit message is the reviewed fix (start the control window before the rest of the wiring) |
| 2 | `t3-perf-push-2` | `4e614b47` | merged `28bf500e`. `receipt.md` unioned; `docs/tests.md` and the rest auto-merged | The brief tip exists and its commit message is the reviewed fix (send the ping alone in Mesh too, keep the phone's cable). The branch tip also carries its round-1 parent `17bb5d47` |

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` at the main checkout's `mac/node_modules` and the coordinator worktree's `node_modules`. Logs in `~/orca/tmp/t3-integrated-perf-logs`.

| Check | Command | Exit |
|---|---|---|
| Startup order | `node mac/test/startup-order.js` | 0 |
| Window visibility | `node mac/test/win-visible.js` | 0 |
| Mesh ping push | `node mac/mesh/test/rtt-push.test.js` | 0 |
| Ping send and rtt wiring | `node mac/test/rtt-send.js` | 0 |
| pcs tile ping | `node mac/test/pcs-rtt.js` | 0 |
| Mac features render | `node shared/test/i18n-mac-features.js` | 0 |
| Direct and Mesh shells first run | `node shared/test/ui-mac-shell-first-run.js` | 0 |
| Full Mac suite glob (CI exclusions: `mirror-toolbar-electron.js`, `wake-watch.js`) | 88 files | 0 (88 pass) |
| Full Mesh suite glob | 40 files | 39 pass; `switch.test.js` fails (see Unresolved) |
| Syntax | `node --check` on the 30 changed `.js` | 0 each |
| Release matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (26 reachable, 0 not) |

## Unresolved

- `mac/mesh/test/switch.test.js` fails after merge 1: its stub never runs `whenReady`, so `mac/link.js`, now loaded by `loadLater()`, is absent. It fails the same at `a16f29ec` alone and passes at the base `a7ce89d5`. It is a coldstart-lane finding the lane's review did not run; no fix was applied to a reviewed commit. Owner/reviewer decides whether the test or the eager require moves.
- The `t3-perf-push-2` tip carries round 1 (`17bb5d47`), so both rounds' changes are in.
- The rtt-push benchmark was not rerun here; no build or device ran, and nothing is pushed.

---

# Integration receipt: t3-integrated-consol (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-consol`
- branch: `t3-integrated-consol`, base `3f174670` (`alexfoxtm/main`)
- head: this commit (the receipt is committed with it)
- direction: merge only the coordinator's Grok-cleared items. No push, no upstream, no install, no device.

## Merge table

| # | Lane | SHA | Result | Verdict basis |
|---|---|---|---|---|
| 1 | `t3-orient-race` | `cc46e5ed` | merged `f5468fef`. `receipt.md` unioned; `docs/tests.md`, `DeckView.swift`, `Pages.swift` auto-merged | Grok verdict in the coordinator thread. Brief SHA `cc46e5bd` missing; tip used after its commit message and diff matched the reviewed fix in the lane receipt (rollback of a refused mask, widened to the window, refusal count ends the Deck wait) |
| 2 | `t3-installer-live` | `711621ef` | merged. `docs/tests.md` auto-merged; no `receipt.md` conflict | Grok verdict in the coordinator thread |
| 3 | `t3-installer-cleanup` | `a6ed4115` | merged. Removed `mac/install-targeting.patch` and `mac/installer-gaps.patch` | Grok verdict in the coordinator thread |
| 4 | `t3-kb-unicode` | `c8ca0310` | merged `144c205b`. `receipt.md` unioned; `docs/tests.md` auto-merged | Grok verdict in the coordinator thread; iOS/Mac part only, and the diff touches no Android file |
# Integration receipt: t3-integrated-mopup-2 (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-mopup-2`
- branch: `t3-integrated-mopup-2`, base `e414413d` (Mop-up round-1/3 head)
- head: this commit (the receipt is committed with it)
- direction: the two Grok-cleared lanes the mop-up round left MISSING. No push, no upstream, no install, no device.
- supersedes the mop-up round-1 MISSING rows for coldstart and mesh-wire.

## Merge table

| # | Lane | SHA-or-tip | Result |
|---|---|---|---|
| 1 | coldstart `t3-perf-coldstart` | `a16f29ec` (verified tip) | merged `--no-ff` (`77eaa06b`). Conflicts: `receipt.md` (union: the mop-up stack kept, the coldstart receipt appended once) and `docs/tests.md` (union: the five existing rows kept, the Startup order row added). `mac/main.js` auto-merged; `mac/test/startup-order.js` added |
| 2 | mesh-wire `t3-mesh-wire-pin` | `d9cc0a7b` (verified tip) | already-in: the tip is an ancestor of the base (merged earlier into candidate 8a, `b5c24861`), so `--no-ff` reported "Already up to date"; its receipt is already in the union |

Both tips matched the SHAs the brief expects, and each tip's commit message names the reviewed fix (coldstart: window before the wiring; mesh-wire: the sysApps/textBackup control wiring test).

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree). Logs in `~/orca/tmp/mopup2-logs`.

| Check | Command | Exit |
|---|---|---|
| Startup order | `node mac/test/startup-order.js` | 0 |
| Affected Mac suites | `node mac/test/control-visible.js`, `win-visible`, `page-idle`, `wake-pace`, `pushstate-headless` | 0 each |
| Mesh wire | `node mac/mesh/test/phone-apps-wire.test.js` | 0 |
| Mac gate | `fork-identity`, `fork-links`, `fork-isolation`, `fork-ssh-isolation.test`, `input-pen`, `phoneview-minimized`, `phoneview-fold`, `menu-bar-title.test`, `phones`, `autojoin`, `twindesk-mcp/test`, `direct-pairing` | 0 each |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Unresolved

None. Nothing is pushed.

# Integration receipt: t3-integrated-mopup (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-mopup`
- branch: `t3-integrated-mopup`, base `3f174670` (`alexfoxtm/main`)
- head: this commit (the receipt is committed with it)
- direction: the coordinator's candidate list, in its order. No push, no upstream, no install, no device.

## Merge table

| # | Lane | SHA-or-tip | Result |
|---|---|---|---|
| 1 | coldstart | `a5a9eef1` | **MISSING**: not in this repository (`git cat-file -e` fails, and no ref contains it). `t3-perf-coldstart`'s tip is `a16f29ec`; the brief gives no fallback, so nothing was merged |
| 2 | push-opt round2 | `4e614b47` | merged (`--no-ff`). 31 files; `receipt.md` unioned (the lane's two P2 ping-push receipts appended once) |
| 3 | trackpad-fix2 | `107798cf` | already-in: ancestor of the base |
| 4 | orient | `cc46e5bd` → `cc46e5ed` | listed SHA **MISSING**; merged the `t3-orient-race` tip `cc46e5ed` (`fix(ios): roll back the orientation mask a window refuses`), whose message is the reviewed fix. 6 files; `receipt.md` unioned |
| 5 | socket-timeout | `00159ce1` → `00159ce8` | listed SHA **MISSING**; resolved `t3-socket-timeout` to `00159ce8` (`web: declare a silently dead socket after missed heartbeats`), the reviewed fix. 3 files; no conflict |
| 6 | cover-display | `b7987b08` | merged. 7 files; `receipt.md` unioned |
| 7 | kb-unicode | `c8ca0310` | merged. 14 files; `receipt.md` unioned |
| 8 | android-unicode | `46212531` | merged. 4 files; `receipt.md` unioned |
| 9 | view-reconnect | `9c9719f8` | already-in: ancestor of the base |
| 10 | transport-tile | `83f987fb` | already-in: ancestor of the base |
| 11 | mesh-wire | `d9c90a7b` | **MISSING**: not in this repository. `t3-mesh-wire-pin`'s tip is `d9cc0a7b`; the brief gives no fallback, so nothing was merged |
| 12 | longpress | `2bdd7150` | merged. 3 files |
| 13 | multifinger | `08658026` | merged. 4 files; conflicts resolved as the union: `viewer.js` keeps `releaseOne()` beside the multi-finger tap and `cancelInput()` does both; `docs/tests.md` keeps every row and adds the multi-finger row; `receipt.md` unioned; `viewer-viewport.js` runs both suites |
| 14 | a11y-switches-2 | `b3d02ed2` | merged. 12 files; `receipt.md` unioned |
| 15 | a11y-transport | `e34a0583` | already-in: ancestor of the base |
| 16 | docs-pins-2 | `93088e38` | already-in: ancestor of the base |
| 17 | docs-headless | `a189a168` | already-in: ancestor of the base |
| 18 | gaps-789 | `e8af6ea8` | already-in: ancestor of the base |
| 19 | gaps-789-hardening | `86da6307` | already-in: ancestor of the base |
| 20 | bundle-pin | `64f47e30` | already-in: ancestor of the base |
| 21 | screen-row | `90fb0c95` | already-in: ancestor of the base |
| 22 | shared-reverse | `78653adf` | already-in: ancestor of the base |
| 23 | vercode | `5907544e` | already-in: ancestor of the base |
| 24 | keys-i18n | `4ff0d2fd` | already-in: ancestor of the base |
| 25 | M8e | `3e6c4573` | already-in: ancestor of the base (content check: `git diff` vs base is empty) |
| 26 | M12d | `14c0fb9c` | already-in: ancestor of the base (content check: `git diff` vs base is empty) |

Exclusions: `52f0b101` (unknown; absent from the repository) and `t3-pin-updater` `00715fee` (excluded; it is already an ancestor of the base) were not merged. No record draft and no unlisted integration branch was merged. No merged lane touches iOS signing, product identity or bundle ids beyond the reviewed test files.

`receipt.md` is the union of the merged lane receipts, each once, plus this table.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| Full shared sweep | every `shared/test/*.js` except `movebench.js` (374 files) | 0 (374 runs, 0 failures; log `~/orca/tmp/mopup-shared-sweep.log`) |
| Mac gate | `fork-identity`, `fork-links`, `fork-isolation`, `fork-ssh-isolation.test`, `input-pen`, `phoneview-minimized`, `phoneview-fold`, `menu-bar-title.test`, `phones`, `autojoin`, `twindesk-mcp/test`, `direct-pairing` | 0 each |
| Affected Mac suites | `rtt-send`, `pcs-rtt`, `pushstate-headless`, `win-visible`, `mesh/rtt-push.test`, `control-visible`, `page-idle`, `wake-pace`, `input-text`, `mesh/streams.test` | 0 each |
| Web socket liveness | `node shared/test/web-socket-liveness.js` | 0 |
| Viewer viewport and hold-drag | `node shared/test/viewer-viewport.js`, `node shared/test/viewer-hold-drag.js` | 0 each |
| Orientation ask | `xcrun swiftc ios/TwinDesk/UI/OrientationAsk.swift ios/test/orientation-ask.swift && run` | 0 (`a refused turn rolls the mask back and ends the wait`) |
| Soft keys | `xcrun swiftc ios/TwinDesk/Core/SoftKeys.swift ios/test/soft-keys.swift && run` | 0 (`soft-keys: ok`) |
| Embedded screen | `xcrun swiftc ios/TwinDesk/Core/Proto.swift ios/TwinDesk/Core/EmbeddedScreen.swift ios/test/embedded-screen.swift && run` | 0 |
| Switch labels | `xcrun swiftc ios/test/switch-labels.swift && switch-labels .` | 0 (`7 Toggle calls, 56 ToggleRow calls, 54 ToggleRow labels, 0 unnamed`) |
| Android affected (compile slot held, then released) | from `android/`: `./gradlew :app:testFullDebugUnitTest --tests '*PointerDisplayTest' --tests '*SwitchLabelTest' --tests '*SwitchRowSemanticsTest' --offline` | 0 (`BUILD SUCCESSFUL`; 9 + 2 + 3 tests, 0 failures) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 |

## Unresolved

- coldstart: `a5a9eef1` is not in the repository. The `t3-perf-coldstart` tip is `a16f29ec`; no fallback was authorized, so the lane waits on the coordinator.
- mesh-wire: `d9c90a7b` is not in the repository. The `t3-mesh-wire-pin` tip is `d9cc0a7b`; no fallback was authorized, so the lane waits on the coordinator.
- orient and socket-timeout were merged from their branch tips, each one hex digit off the listed SHA; both tip messages name the reviewed fix. Confirm if the listed SHAs were typos.
- Nothing is pushed.

# Receipt: viewer multi-finger taps (SubQ writer FIX, round 1/3)

- worktree: `~/orca/tmp/t3-multifinger`
- branch: `t3-multifinger`, base `eef91d92` (integrated candidate 13)
- head: this commit (the receipt is committed with it)
- finding (audit `t3-audit-input`): two- and three-finger taps did nothing in the screen viewer, though the Remote page maps them to right and middle click.
- files: `android/app/src/main/assets/web/viewer.js`, `shared/test/viewer-viewport.js`, `docs/tests.md`, this receipt. No push, no device, no build.

Skipped: `socket-timeout` `00159ce1` and `mesh-wire` `d9c90a7b` do not exist in this repository (see Unresolved).

Already in `alexfoxtm/main` (ancestor check, not re-merged): trackpad2 `107798cf`, guest-retry `66aacd9f`, i18n-cleanup `9c2057f1`, backfill `0f78a948`, wfd-listener `7aa11433`, recvlink `0c572e05`, headless-test `811f3ec9`, headless-fix `0360a9ff`, buildapp-guard `d27cf178`, toolchain-pin `7187c8d6`, turn-race `d9c90ceb`, view-reconnect `9c9719f8`, transport-tile `83f987fb`, vercode `5907544e`, keys-i18n `4ff0d2fd`, pin-updater `00715fee`.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules`.

| Check | Command | Exit |
|---|---|---|
| iOS orientation ask | `xcrun swiftc ... OrientationAsk.swift ios/test/orientation-ask.swift && orientation-ask` | 0 (`a refused turn rolls the mask back and ends the wait`) |
| Soft keys | `xcrun swiftc ... SoftKeys.swift ios/test/soft-keys.swift && soft-keys` | 0 (`soft-keys: ok`) |
| Embedded screen | `xcrun swiftc ... EmbeddedScreen.swift ios/test/embedded-screen.swift && embedded-screen` | 0 (`embedded-screen: ok`) |
| Helper parse | `xcrun swiftc -parse mac-helper/Sources/macshare-helper/Inject.swift` | 0 |
| Mac text input | `node mac/test/input-text.js` | 0 (`mac text input ok`) |
| Mac mods input | `node mac/test/input-mods.js` | 0 (`mac mods input ok`) |
| Mesh streams | `node mac/mesh/test/streams.test.js` | 0 (40 passed, 0 failed) |
| Fork install route gaps | `node mac/test/fork-install-route-gaps.js` | 0 (`fork-install route gaps: ok`) |
| Fork install targeting | `node mac/test/fork-install-targeting.js` | 0 (`fork-install targeting: ok`) |
| Fork install | `node mac/test/fork-install.js` | 0 (`fork-install: ok`) |
| Standard Node sweep | every `shared/test/*.js` except `movebench.js` | 0 (372 files run, 0 failed; log `~/orca/tmp/consol-logs/shared-sweep.log`) |
| Syntax | `node --check` on the 7 changed `.js` | 0 each |

## Unresolved

- `socket-timeout`: `00159ce1` is not in this repository. The `t3-socket-timeout` tip is `00159ce8` (one hex digit off) and is not in main; not merged without confirmation.
- `mesh-wire`: `d9c90a7b` is not in this repository. `t3-mesh-wire-pin` `d9cc0a7b` is already an ancestor of main, so its content is in.
- No iOS app build ran here; the changed model is compiled by the fixture and the two UI files are parse-checked only.
- Nothing is pushed.
`viewer.js` tracks a multi-finger tap beside the existing one/two-finger state. On the second finger down it records the time and every finger's start point; a third finger raises `n`; a move past `SLOP`, a committed scroll, or a latched pinch/scroll/pan marks it moved; when the last finger lifts within 350 ms without movement it sends `in.md`+`in.mu` with b 1 (right) for two fingers or b 2 (middle) for three. It runs before the mode branches, so Touch and Touchpad are covered, with and without Mac view gestures; the click lands on the touchpad cursor or at the lifted point. A cancel or pen proximity drops it without a click.

## Tests

`shared/test/viewer-viewport.js` gains `multiFingerTaps()`: for [pad, direct] × [view gestures off, on], a two-finger tap is a right click, three fingers a middle click, a moved two-finger gesture clicks nothing and a 400 ms hold clicks nothing; plus the Touch click point (0.6, 0.5), the Touchpad click on its cursor, a cancelled multi-touch with no click, and a one-finger tap still left. `docs/tests.md` gains the Viewer multi-finger taps row.

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| viewer viewport | `node shared/test/viewer-viewport.js` (Node 22.24.0) | 0 |
| related viewer suites | `viewer-zoom-detail`, `viewer-es2019`, `viewer-key-mods-parity`, `trackpad-cue`, `viewer-metrics`, `viewer-lock-revocation`, `viewer-pointer`, `viewer-capture-unavailable` | 0 each |
| syntax | `node --check` on both changed JS files | 0 each |
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Mutants (each applied alone, run, then reverted; all exit 1)

| Mutant | Caught by |
|---|---|
| the multi click removed (`if (!tap) return;` → `return;`) | `pad (view gestures false): a two-finger tap is a right click` |
| `multi.n >= 3 ? B.MIDDLE : B.RIGHT` → `B.RIGHT` | `pad (view gestures false): a three-finger tap is a middle click` |
| `!multi.moved &&` removed | `pinch sends no wheel or click, including on lift` |
| the `MULTI_TAP_MS` check removed | `pad (view gestures false): a held two-finger touch is not a tap` |

## Unresolved

None. The mapping is asserted only in the web page's fixture, not on a device (none touched).

---

# Integration receipt: t3-integrated-mergefinal (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-mergefinal`
- branch: `t3-integrated-mergefinal`, base `dc39d1e2` (pushed main)
- merged: `t3-integrated-final` `6275b350`
- head: this commit (the receipt is committed with it)
- round 1/3. No push, no upstream, no install, no device.

## Merge

| # | Item | SHA | Result |
|---|---|---|---|
| 1 | `t3-integrated-final` | `6275b350` | merged (`--no-ff`). Conflicts: `receipt.md` (union of both stacks, rebuilt section by section) and `docs/tests.md` (union: the Web viewer reconnect row added; the Trackpad on the Remote touchpad row auto-merged). `web/app.js` auto-merged: main did not touch it since the merge base `8416e20f`, so it carries the branch's viewer-reconnect change unchanged |

The three files `t3-integrated-final` lacks that `dc39d1e2` added (`DiscoveryLanBlockedTest.kt`, `mac/test/displays-config-id.js`, `shared/test/ble-serve.js`) stay: they are main's additions after the merge base, so the merge keeps them.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| Remote trackpad | `node shared/test/remote-trackpad.js` | 0 (`hover, wheel and touch passed`) |
| Web viewer reconnect | `node shared/test/web-viewer-reconnect.js` | 0 (survives a flap, closes on a deliberate stop) |
| Media transport labels | `node shared/test/a11y-transport-labels.js` | 0 (`ok`) |
| Mac guest sleep pause | `node --test mac/test/link-asleep.test.js` | 0 (3 pass) |
| Web suites (7) | `shared/test/web-fork-links.js`, `web-i18n`, `web-send`, `web-upload`, `web-usbc`, `web-viewer-reconnect`, `web-windows` | 0 each |
| Full shared fixture | every `shared/test/*.js` except `movebench.js` | 0 (`372 files run, 0 failed`; log `~/orca/tmp/mergefinal-shared-fixture.log`) |
| Mac gate | `fork-identity`, `fork-links`, `fork-isolation`, `fork-ssh-isolation`, `input-pen`, `phoneview-minimized`, `phoneview-fold`, `menu-bar-title`, `phones`, `autojoin`, `twindesk-mcp`, `direct-pairing` | 0 each |
| Syntax | `node --check` on the 12 changed `.js` | 0 each |

## Unresolved

- The Android Gradle tests were not run here; this merge changes `VoiceNote.kt` and `VoiceNoteTest.kt`, and the lane receipt recorded `BUILD SUCCESSFUL`. No Android device or build.
- Nothing is pushed.
# Integration receipt: t3-integrated-final (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-final`
- branch: `t3-integrated-final`, base `17c2f1c6` (`alexfoxtm/main`, M15 / integrated candidate 15)
- head: this commit (the receipt is committed with it)
- direction: merge the coordinator's Grok-cleared items only. No push, no upstream, no install, no device.

## Merge table

| # | Item | SHA | Result |
|---|---|---|---|
| 1 | M14 `t3-docs-turn` | `6ca88946` | merged. `receipt.md` unioned; `docs/tests.md` auto-merged |
| 2 | M16 `t3-docs-crashpath` | `f93cb514` | merged. `receipt.md` unioned; `docs/tests.md` auto-merged |
| 3 | `t3-docs-applog` | `8416e20f` | merged. `receipt.md` and `docs/tests.md` unioned; App log files and Main-thread watchdog rows, no duplicates |
| 4 | `t3-trackpad-fix2` (trackpad-2) | `107798cf` | merged. `receipt.md` unioned; `docs/tests.md` auto-merged |
| 5 | socket-timeout | `00159ce1` | **skipped: commit missing**. The `t3-socket-timeout` tip is `00159ce8` (one hex digit off); not merged without confirmation |
| 6 | `t3-guest-retry` | `66aacd9f` | merged. `receipt.md` and `docs/tests.md` auto-merged |
| 7 | `t3-voicenote-rotate` | `adb25432` | merged. `receipt.md` unioned |
| 8 | `t3-transport-tile` | `83f987fb` | merged. `receipt.md` unioned; `docs/tests.md` auto-merged |
| 9 | `t3-viewer-reconnect` | `9c9719f8` | merged. `receipt.md` and `docs/tests.md` unioned; Web viewer reconnect row, no duplicates |
| 10 | orient | `cc46e5bd` | **skipped: commit missing**. The `t3-orient-race` tip is `cc46e5ed`, which the brief explicitly excludes |
| 11 | M15 | `17c2f1c6` | already in: it is the base |

`receipt.md` is the union of every merged lane receipt, deduplicated line-wise. `docs/tests.md` gained one row per merged docs item; the two pre-existing duplicate first-column names (`Phone update asset`, `Photo thumbnails on disconnect`) are on main already and were left alone.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| applog | `node shared/test/applog.js` | 0 (`applog: ok`) |
| watchdog | `node shared/test/watchdog.js` | 0 (`watchdog: ok`) |
| embedded control and TURN | `node --test mac/test/embedded-tailnet.test.js` | 0 (6 pass) |
| Remote trackpad | `node shared/test/remote-trackpad.js` | 0 (`hover, wheel and touch passed`) |
| Media transport labels | `node shared/test/a11y-transport-labels.js` | 0 (`ok`) |
| Web viewer reconnect | `node shared/test/web-viewer-reconnect.js` | 0 (survives a flap, closes on a deliberate stop) |
| Mac guest sleep pause | `node --test mac/test/link-asleep.test.js` | 0 (3 pass) |
| Android voice note | `./gradlew :app:testFullDebugUnitTest --tests '*VoiceNoteTest' --offline` (from `android/`) | 0 (`BUILD SUCCESSFUL`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

## Unresolved

- socket-timeout: `00159ce1` is not in this repository. The branch tip `00159ce8` is the only candidate; the coordinator should confirm.
- orient: `cc46e5bd` is not in this repository. The branch tip `cc46e5ed` is real but the brief says not to merge it.
- Nothing is pushed.

# Integration receipt: SubQ integrator (round 1/3, t3-integrated-next)

- worktree: `~/orca/tmp/t3-integrated-next`
- branch: `t3-integrated-next`, base `eef91d92` (pushed main, candidate 13 head)
- head: this commit (the receipt is committed with it)
- round 1/3. No push, no upstream, no install, no device.

## Merge table

| # | Lane | SHA | Merge commit | Verdict source | Exits |
|---|---|---|---|---|---|
| 1 | `t3-integrated-candidate-14` (M14; contains `t3-docs-turn` `7c45015e`) | `6ca88946` | `e18c599b` | Grok review "Review TURN row fix": "Verdict: pass. No High finding."; M14 receipt: "one Grok-cleared lane" | embedded tailnet 0, reachability 0 (candidate receipt) |
| 2 | `t3-integrated-candidate-15` (M15; contains `t3-crashpath-test` `34f2a25d`) | `17c2f1c6` | `0af61ded` | Grok review "Review crash-path test": "Verdict: Pass. No High finding."; M15 receipt: "one Grok-reviewed lane" | applog 0, watchdog 0, peer logs 0, release matrix 0 (candidate receipt) |
| 3 | `t3-integrated-candidate-16` (M16; contains `t3-docs-crashpath` `906f9cde`) | `f93cb514` | `60d4e2b2` | Grok review "Review crash docs row": "Verdict: accurate. No real High finding."; M16 receipt: "one Grok-cleared docs lane" | reachability 0, applog 0 (candidate receipt) |
| 4 | `t3-docs-applog` | `8416e20f` | `9144abdb` | Grok review "Review applog docs rows": "Verdict: pass. No REAL High finding." | applog 0, watchdog 0, reachability 0 (lane receipt) |
| 5 | `t3-display-pin` | `2055dfc9` | `5c480e2f` | Grok review "Review display pin": "Verdict: no REAL High." | displays-config-id 0 (2 pass), mutants 1 (lane receipt) |
| 6 | `t3-ble-serve-pin` | `5c8380cd` | `9805a667` | Grok review "Review BLE pin": "Verdict: pass. No High." | ble-serve 0, mutant 1, revert 0, node --check 0 (lane receipt) |
| 7 | `t3-eperm-pin` | `b5323588` | `66ed3fd5` | Grok review "Review EPERM pin": "Verdict: Accept. High: none." | Gradle 0 (BUILD SUCCESSFUL, 3 tests 0 failures), mutant red 1 (lane receipt) |

Ancestry: `git merge-base --is-ancestor <lane> eef91d92` -> 1 for every row before merging (none was already in main), and each lane's merge base with `eef91d92` is exactly `eef91d92`.

Scope: every merged lane changes only test files, `docs/tests.md` and `receipt.md`; no product code. The one receipt conflict that was not just `receipt.md` was `docs/tests.md` in row 4, resolved as the union (the Crash report row kept, the App log files and Main-thread watchdog rows added). Every `receipt.md` conflict was resolved to ours and the union is rebuilt in this receipt (the lane sections follow, each once).

Note: M14/M15/M16 lane receipts state "Grok-cleared"/"Grok-reviewed"; the four pins' receipts do not state the verdict, so the completed Grok review thread is quoted above as the verdict source.

## Re-run on the integrated tree

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules`.

| Check | Command | Exit |
|---|---|---|
| applog | `node shared/test/applog.js` | 0 (`applog: ok`) |
| watchdog | `node shared/test/watchdog.js` | 0 (`watchdog: ok`) |
| peer logs | `node shared/test/peerlogs.test.js` | 0 (`peerlogs: all passed`) |
| display config id | `node mac/test/displays-config-id.js` | 0 (2 pass, 0 fail) |
| BLE serve pin | `node shared/test/ble-serve.js` | 0 (`ble-serve: ok (22 mutants caught, 2 reordered controls pass)`) |
| embedded tailnet | `node --test mac/test/embedded-tailnet.test.js` | 0 (6 tests, 6 pass, 0 fail, 0 cancelled) |
| EPERM (Gradle, compile slot held) | from `android/`: `./gradlew :app:testFullDebugUnitTest --tests '*DiscoveryLanBlockedTest' --offline` | 0 (`BUILD SUCCESSFUL in 23s`) |
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Blocked

- `t3-trackpad-remote` `300ce5f9` - changes product code (`android/app/src/main/assets/web/remote.js`) beyond tests/docs, and its Grok review ("Review trackpad fix") was still running. Stopped.
- `t3-kb-unicode` `cba0a6fc`, `t3-a11y-switches` `e07d294f`, `t3-a11y-transport` `eef91d92`, `t3-orient-race` `eef91d92`, `t3-perf-coldstart` `eef91d92`, `t3-perf-push` `eef91d92`, `t3-perf-timers` `e54d8374` - fix lanes still in flight; no Grok review recorded.
- `t3-audit-a11y` `5cb61a49` - audit deliverable (`audit-172-a11y.md`); no Grok review recorded.
- `t3-port-cover-old` `25867c74` - read-only port-coverage audit; no Grok review recorded.
- `t3-flake-verify` `6ada3d61` - verification record; no Grok review recorded.
- `t3-x64-assess` `3f08d37e`, `t3-release-dossier` `6c6826a4`, `t3-tailnet-flake` `9350588b`, `t3-stage-172-ipa-resync` `161b1057`, `t3-gate12-closeout` `aed8915a` - analysis/record lanes; no Grok review recorded.
- `t3-record-final-2` `9590b085`, `t3-record-final-3` `36e6c226` - record drafts, out-of-tree by design; never merged.
- `t3-upstream-diff-10`, `-11`, `-12` `eef91d92` - upstream intake refs; never merged.
- `t3-docs-turn` `7c45015e`, `t3-crashpath-test` `34f2a25d`, `t3-docs-crashpath` `906f9cde` - already ancestors once rows 1-3 merged; not merged separately.
- No owner-gated item (installer, updater, CLI, plugin, transfer, tag, TV signing, 168 rollback) was merged.

Open precondition carried: gate-20 (M15 push gate) had not returned a verdict; nothing here pushes.

# Integration receipt: SubQ writer (round 1/3, integrated candidate 15)

- worktree: `~/orca/tmp/t3-integrated-candidate-15`
- branch: `t3-integrated-candidate-15`, base `eef91d92` (pushed main, candidate 13 head)
- head: this commit (the receipt is committed with it)
- direction: one Grok-reviewed lane, `t3-crashpath-test` `34f2a25d`. No push, no upstream, no install, no device.

## Merge table

| # | Source | SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-crashpath-test` | `34f2a25d` | this commit | none (auto-merged; the base is the candidate-13 head). `receipt.md` auto-resolved to the lane's 45-line receipt and dropped the prior stack, so the union is rebuilt by hand: this receipt, the crashpath receipt once, then the full candidate-13 stack. `shared/test/applog.js` auto-merged |

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| applog | `node shared/test/applog.js` | 0 (`applog: ok`) |
| watchdog | `node shared/test/watchdog.js` | 0 (`watchdog: ok`) |
| peer logs | `node shared/test/peerlogs.test.js` | 0 (`peerlogs: all passed`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

## Unresolved

None from this merge. The applog test now asserts the helper-process crash branch; `docs/tests.md` still has no applog or watchdog row (the lane receipt says so). The candidate-13 unresolved items are inherited in the stack below.

# Receipt: crash-report path test-check, round 1/3 (SubQ writer)

- Worktree: `~/orca/tmp/t3-crashpath-test`
- Branch: `t3-crashpath-test`, base `eef91d92` (integrated candidate 13)
- Files: `shared/test/applog.js`, this receipt. No push, no device, no build.

## What was checked

| Path | Test | Verdict |
|---|---|---|
| `render-process-gone` -> `crash.log` | `shared/test/applog.js` | covered |
| `child-process-gone` non-clean (helper crash) -> `crash.log` | none | **not covered** |
| `child-process-gone` clean exit -> no line | `shared/test/applog.js` | covered |
| watchdog stall -> `crash.log` fields | `shared/test/watchdog.js` | covered |
| peer copies `crash.log` | `shared/test/peerlogs.test.js` | covered |
| `DebugLocal.files()` lists `crash.log` | none | not covered (listing only, not the report) |

The renderer crash was asserted, but the helper branch of the same handler was only
asserted as the clean-exit negative. `docs/tests.md` has no row for applog or watchdog
crash reports at all.

## Change

`shared/test/applog.js`: assert `crash.log` exists, keep the renderer assertion with its
`[crash]` prefix, and emit a synthetic `child-process-gone` (`Utility`, `Network Service`,
`crashed`, exit 9) and assert the kind, process name, reason and exit code are in the line.
Nothing crashes for real; both events are `app.emit`.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0).

| Tree | Command | Exit |
|---|---|---|
| Pre-change | `node shared/test/applog.js` | 0 (`applog: ok`) |
| With the new assertions | `node shared/test/applog.js` | 0 (`applog: ok`) |
| Mutant: `child-process-gone` handler always returns | `node shared/test/applog.js` | 1 (`AssertionError: a helper crash: ...`) |
| Mutant reverted | `node shared/test/applog.js` | 0 (`applog: ok`) |
| Adjacent | `node shared/test/watchdog.js` | 0 (`watchdog: ok`) |
| Adjacent | `node shared/test/peerlogs.test.js` | 0 (`peerlogs: all passed`) |

## Unresolved

`docs/tests.md` has no crash-report row; a row covering applog and watchdog would make the
map match the tree. Left out of this round because no new test file was added.
| 1 | `t3-docs-turn` | `7c45015e` | this commit | none; the lane touches only `docs/tests.md` (the Embedded session attach row: a `/embedded/turn` dial is destroyed for a non-media peer, and a two-part TURN binding request gets the real worker's `0x0101` reply with the request transaction id). `docs/tests.md` auto-merged; no `receipt.md` change in the lane |

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0) prepended to PATH; the host node is 26.15.0. `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| embedded-tailnet | `node --test mac/test/embedded-tailnet.test.js` | 0 (6 tests, 6 pass, 0 fail, 0 cancelled) |
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Unresolved

None from this merge. The candidate-13 stack's unresolved items are inherited below.
| 1 | `t3-docs-crashpath` | `906f9cde` | `f7a0868c` | `docs/tests.md` and `receipt.md` (content); union. `docs/tests.md` keeps the candidate rows (Pairing time limits, Peer logs, Tailnet address choice) and appends the Crash report row once. `receipt.md` keeps the candidate-13 stack and appends the crashpath receipt once |

Lane ancestry: `git merge-base --is-ancestor 906f9cde HEAD` -> 0. The lane's diff from its merge base is `docs/tests.md` (+1 row) and `receipt.md` only.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); the host node is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |
| applog | `node shared/test/applog.js` | 0 (`applog: ok`) |

## Unresolved

None from this merge.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 16)

- worktree: `~/orca/tmp/t3-integrated-candidate-16`
- branch: `t3-integrated-candidate-16`, base `eef91d92` (pushed main)
- head: `f7a0868c` before this receipt (this receipt is the commit after it)
- direction: one Grok-cleared docs lane, `t3-docs-crashpath` `906f9cde`. Docs + receipt only. No push, no upstream, no install, no device.

## Merge table

| # | Source | SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-docs-crashpath` | `906f9cde` | `f7a0868c` | `docs/tests.md` and `receipt.md` (content); union. `docs/tests.md` keeps the candidate rows (Pairing time limits, Peer logs, Tailnet address choice) and appends the Crash report row once. `receipt.md` keeps the candidate-13 stack and appends the crashpath receipt once |

Lane ancestry: `git merge-base --is-ancestor 906f9cde HEAD` -> 0. The lane's diff from its merge base is `docs/tests.md` (+1 row) and `receipt.md` only.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); the host node is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |
| applog | `node shared/test/applog.js` | 0 (`applog: ok`) |

## Unresolved

None from this merge.

---

# Receipt: crash-report row, round 1/3 (SubQ writer docs)

- Worktree: `~/orca/tmp/t3-docs-crashpath`
- Branch: `t3-docs-crashpath`, base `8bc38b07106e92347babcf3846695338b1d9c528` (integrated main, candidate 12f)
- Read: lane `t3-crashpath-test` head `34f2a25d` (`test(applog): a helper process crash is in crash.log too`)
- Files: `docs/tests.md`, this receipt. No push, no device, no build.

## Row added

`Crash report` at the end of the Existing coverage table: the renderer line
`[crash] render-process-gone: crashed (exit 11) file:///app.html`, a synthetic crashed
utility process (`Utility`, `Network Service`, reason `crashed`, exit 9) writing
`[crash] child-process-gone: Utility Network Service: crashed (exit 9)`, `crash.log`
existing, the uncaught-exception stack and unhandled rejection, no GPU text for a clean
exit, and the mutant: with the `child-process-gone` handler returning early the
helper-crash assertion fails.

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| applog at the lane head | `~/orca/tmp/node-22.24.0/bin/node shared/test/applog.js` in `~/orca/tmp/t3-crashpath-test` | 0 (`applog: ok`) |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

The mutant exit (1, `AssertionError: a helper crash`) is quoted from the lane receipt at
`34f2a25d`; this docs-only lane did not rerun it.

# Receipt: app log and watchdog coverage rows (SubQ writer docs, round 1/3)

- worktree: `~/orca/tmp/t3-docs-applog`
- branch: `t3-docs-applog`, base `eef91d92` (integrated candidate 13)
- files: `docs/tests.md`, this receipt. No push, no device, no build.
- head: this commit (the receipt is committed with it)

## Rows added (2)

Both appended to the Existing coverage table, each written from a full read of the test in this tree:

| Row | Test | Asserted, not more |
|---|---|---|
| App log files | `shared/test/applog.js` | the start line; formatted log and warn; a 150-time repeat written once, counted at 10/100, and the total on the next line; exact three-file rotation over the cap; crash.log gets the uncaught-exception stack, the rejection and a renderer-gone line but no clean-exit GPU; a repeated crash counted at milestones, a new one stacked; crash.log capped with one older file; EPIPE written once then silent; the link line only in link-stats.log while connected, none after, never in TwinDesk.log |
| Main-thread watchdog | `shared/test/watchdog.js` | Judge decisions for held/near miss/stuck/report-once and the asleep tick, the start rules (nothing before the first beat, a 6 s start said once, 4x the limit stuck), and the real worker: crash.log and TwinDesk.log lines, pid/uptime, process metrics (`Browser ... there`, `GPU ... gone`), the dry-run line, and the console near miss |

## Not claimed

`t3-crashpath-test` `34f2a25d` adds a crashed Utility child-process assertion to `shared/test/applog.js`, but it is not an ancestor of this base (`git merge-base --is-ancestor 34f2a25d HEAD` -> 1). The applog row describes only this tree; merge that lane before the docs claim the helper-process crash.

## Exits (read from the log, pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin`)

| Check | Exit |
|---|---|
| `node shared/test/applog.js` | 0 (`applog: ok`) |
| `node shared/test/watchdog.js` | 0 (`watchdog: ok`) |
| `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`entries: AGENTS.md, CLAUDE.md`, `scope: docs - 26 files, 26 reachable, 0 not`) |

---

# Receipt: port-coverage gap 1/3 - iOS BLE server (BleServe.swift)

- Worktree: `~/orca/tmp/t3-ble-serve-pin`
- Branch: `t3-ble-serve-pin`, base `eef91d92` (pushed main, candidate 13)
- Files: `shared/test/ble-serve.js` (new), this receipt. No product code changed, no push, no device, no build.
- Gap source: `PORT-COVERAGE-AUDIT-OLD-R1.md` in `~/orca/tmp/t3-port-cover-old`, gap #1 (`2100c2fc`, upstream `b6e2ba03`, `4c7b776b`, `e5a8a39c`, `098bb62e`).

## What is pinned

Only the shared `blepipe` half was pinned. `ios/TwinDesk/Core/BleServe.swift` (the 351-line GATT
server the iPhone advertises when a computer can't) had nothing. The new Node test reads the
sources and holds the iOS server to `P.BLE` in `shared/protocol.js`, to the Android sibling
(`BleServe.kt`, the same protocol per its header), and to what `BlePhones` consumes:

| Contract | Assertions |
|---|---|
| GATT identity | `phoneService`/`PHONE_SERVICE` and `Ble.infoId/ctrlId/upId/downId`/`Ble.INFO..DOWN` equal `P.BLE.PHONE_SERVICE/INFO/CTRL/UP/DOWN`; the advertisement and the served `CBMutableService`/`BluetoothGattService` use that phone service |
| Served shape | exactly INFO (read), CTRL (write+notify), UP (write+writeWithoutResponse), DOWN (notify) are added to the service, on both phones |
| CTRL vocabulary | handles exactly `hello`, `open`, `close`; notifies exactly `want`, `closed`; hello `id` cut at 64, `name` at 100, empty name `"Computer"` |
| Frame format | INFO and CTRL are JSON (`JSONSerialization`/`JSONObject`), UP and DOWN stay raw bytes; INFO carries `id`, `name`, `os`, and `os` is `ios` on iOS, `android` on Android |
| Pipe framing | chunk clamp `20..512` of the MTU, 64 queued notifications, 1 MiB held before the socket |

## Mutants

The test carries 22 in-memory mutants of the real sources (changed service UUID on either phone,
dropped `notify`, an unserved DOWN, a renamed CTRL op, a dropped `os`, caps 32/1024/128/2 MiB, ...);
each must make `check()` report a problem, and two reordered-property controls must still pass. A
real-file mutant was also run: `B7F30006` -> `B7F30005` in `BleServe.swift` turned the test red,
and `git checkout` restored it.
# Receipt: SubQ writer FIX, round 3/3 (TwinDesk foldable display) — ACCEPT-WITH-LIMITATION

- Worktree: `~/orca/tmp/t3-cover-display-3`
- Branch: `t3-cover-display-3`, base `4ea166b7` (round 2)
- Head: this commit (the receipt is committed with it)
- Files: `android/.../PointerDisplay.kt`, `Mirror.kt`, `PeerScreen.kt`, `PointerDisplayTest.kt`, `docs/tests.md`, this receipt. No push, no device, no install.

## Verdict

ACCEPT-WITH-LIMITATION. Re-creating the virtual display to retarget another panel is
not possible for an app; the boundary is documented in code and pinned by a test.

## Why re-creation cannot retarget (the exact boundary)

Grok: `createVirtualDisplay` calls `setDisplayIdToMirror(mDisplayId)` once and never
updates it. This is the platform's own code, not ours, and re-creating does not change it:

- AOSP `MediaProjection` (main) has `private final int mDisplayId`, set once in the
  constructor (the projection service's display id when `mediaProjectionConnectedDisplay`
  is on, else `getMainDisplayIdAssignedToUser()` / `DEFAULT_DISPLAY`). Every
  `createVirtualDisplay(name, w, h, dpi, flags, surface, callback, handler)` ends with
  `builder.setDisplayIdToMirror(mDisplayId)`. A new `VirtualDisplay` from the same
  projection therefore mirrors the same display again.
- In Android 14 (`android-14.0.0_r1`) the client sets no mirror id at all; the
  DisplayManager mirrors the default display. Also fixed for the grant's life.
- The public API cannot move it. `VirtualDisplay` exposes only
  `getDisplay/getSurface/release/resize/setRotation/setSurface`; `VirtualDisplayConfig.Builder`
  has no public `setDisplayIdToMirror` (it is `@hide`, and hidden-API checks block it at
  targetSdk 36). A plain `DisplayManager` mirror without the projection token needs
  `CAPTURE_VIDEO_OUTPUT` (a signature permission) per
  `DisplayManagerService.createVirtualDisplayInternal`.
- Android 14+ refuses a second recording on one grant (`MediaProjection.createVirtualDisplay`
  throws `SecurityException` after a recording was taken and `stop()` was not invoked),
  so tearing the display down and making another would end the session, not retarget it.
- The only path that could mirror another panel is a new user consent for a new
  projection, which ends the current session. Not done.

So a fold can update the virtual display's size, density, surface and the stream's
session metadata, but the mirrored pixels stay the display the grant was made on.

## What changed

- `Mirror.kt` / `PeerScreen.kt`: the display is created once and only resized; the
  comments state the AOSP boundary above and why there is no recreate step.
- `PointerDisplay.kt`: `ShareDisplay(virtualId, mirrorId, followId)` and
  `following(screens)`: the panel in use is followed, the virtual display and the
  grant's mirror are kept. Guards stay the round-2 ones (`madeByApp()` keeps private
  or scrcpy displays out; `activeDisplayId` falls back to the default). With no
  recreate path, a target vanishing mid-recreate cannot arise.
- `PointerDisplayTest.kt`: `aFoldFollowsTheCoverMetadataButNotTheGrantsMirrorOrItsDisplay`
  (a faked fold: follow id inner 0 -> cover 1, mirror stays 0, virtual display stays 7).
- `docs/tests.md`: the Foldable row states the boundary.

## Exits (read from the log)

| Check | Exit |
|---|---|
| `node shared/test/ble-serve.js` (Node 22.24.0, the pin) | 0 (`ble-serve: ok (22 mutants caught, 2 reordered controls pass)`) |
| the same with `phoneService` mutated to `...0005` | 1 (`BleServe.phoneService is b7f30005-..., not P.BLE.PHONE_SERVICE (b7f30006-...)`) |
| the same after reverting | 0 |
| `node --check shared/test/ble-serve.js` (both Node 22.24.0 and 26.15.0) | 0 |

## Not done

No `docs/tests.md` row: this round was limited to the new test file and this receipt. The
coordinator should add one (e.g. "Phone BLE server contract - `shared/test/ble-serve.js`"). No
push, as asked.

---

---

# Receipt: Android 17 EPERM path pin (SubQ writer, round 1/3)

- Worktree: `~/orca/tmp/t3-eperm-pin`
- Branch: `t3-eperm-pin`, base `eef91d92` (pushed main)
- Files: `android/app/src/test/java/com/twindesk/android/DiscoveryLanBlockedTest.kt` (new), this receipt section. No push, no device, no Gradle assemble.
- Gap 3 of the port-coverage audit (`t3-port-cover-old`): the EPERM path ported in `f992ba05` (upstream `d419ad22`) had only its manifest permission contract pinned by `shared/test/android-lnp.js`.

## What is pinned

`Discovery.beacon()` is driven with a fake `DatagramSocket` whose `send` throws, so the whole ported chain runs: exception -> `refusedByAndroid` -> `Sent.REFUSED` -> `blocked()` -> `lanBlocked`. `lanBlocked` is what shows `LanBlockedNote` and swaps the Nearby devices grant for "Open permissions" (`MainActivity.kt:834`, `:1042`, `:2679-2686`).

| Test | Asserts |
|---|---|
| `epermIsAndroidRefusingInEveryShapeItArrives` | EPERM as `ErrnoException.errno`, inside the message, and as a wrapped cause all raise `lanBlocked` |
| `otherSendErrorsAreNotAndroidRefusing` | `ENETUNREACH`, `EACCES`, "Network is unreachable", and a wrapped `ENETUNREACH` do not |
| `aRefusalShowsTheNoteOnceAndADeliveredPacketClearsIt` | the refusal sets `lanBlocked` and fires `onChange` once (a repeat fires none), and a delivered packet clears it with a second redraw |

## Exits (read from the log)

| Run | Command | Exit |
|---|---|---|
| Green | from `android/`: `./gradlew :app:testFullDebugUnitTest --tests '*DiscoveryLanBlockedTest' --offline` | 0 (`BUILD SUCCESSFUL`; XML `tests="3" skipped="0" failures="0" errors="0"`) |
| Mutant red | same, with `Discovery.kt:362` `OsConstants.EPERM` temporarily changed to `ENETUNREACH` (reverted after) | 1 (`1 failed`: `otherSendErrorsAreNotAndroidRefusing`, `3 tests completed, 1 failed`) |

Both Gradle runs held `~/orca/tmp/twindesk-compile-slot` and released it on exit.

## Unresolved

- `docs/tests.md` has no row for this test: the brief limits the change to the new test file and this receipt. The row is still owed.
- The "Open permissions" tap itself is inside a file-private composable, so this pins the state it branches on, not the click.

# Integration receipt: SubQ writer (round 1/3, integrated candidate 14)

- worktree: `~/orca/tmp/t3-integrated-candidate-14`
- branch: `t3-integrated-candidate-14`, base `eef91d92` (pushed main, candidate 13 head)
- head: this commit (the receipt is committed with it)
- direction: one Grok-cleared lane, `t3-docs-turn` `7c45015e`. No push, no upstream, no install, no device.

## Merge table

| # | Source | SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-docs-turn` | `7c45015e` | this commit | none; the lane touches only `docs/tests.md` (the Embedded session attach row: a `/embedded/turn` dial is destroyed for a non-media peer, and a two-part TURN binding request gets the real worker's `0x0101` reply with the request transaction id). `docs/tests.md` auto-merged; no `receipt.md` change in the lane |

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0) prepended to PATH; the host node is 26.15.0. `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| embedded-tailnet | `node --test mac/test/embedded-tailnet.test.js` | 0 (6 tests, 6 pass, 0 fail, 0 cancelled) |
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Unresolved

None from this merge. The candidate-13 stack's unresolved items are inherited below.
# Receipt: orientation mask race, round 1/3 (SubQ writer fix)

- Worktree: `~/orca/tmp/t3-orient-race`
- Branch: `t3-orient-race`, base `eef91d92` (integrated candidate 13)
- Files: `ios/TwinDesk/UI/OrientationAsk.swift` (new), `ios/TwinDesk/UI/Pages.swift`, `ios/TwinDesk/UI/DeckView.swift`, `ios/test/orientation-ask.swift` (new), `docs/tests.md`, this receipt. No push, no device.

## Finding fixed

SM-2 (audit `t3-audit-ipad`): `Orientation.request` committed the allowed mask before `requestGeometryUpdate`, whose error handler was `{ _ in }`, and `DeckView.turn` waited the full 1.5 s for a turn that then never came. Stage Manager and Split View can refuse a forced orientation, so the Deck, the gamepad, or the viewer with Auto-rotate off could lock the app the wrong way up, and the Deck held its loading state for the whole wait.

## Fix

- `OrientationAsk` (new, no imports): the ask hands the target to the window first; a refusal restores the mask from before the ask, widened to allow the orientation the window actually has, and counts the refusal. A taken turn returns nil and keeps the mask.
- `Orientation.request` skips `requestGeometryUpdate` when the wanted mask already contains the window's orientation. Its error handler rolls the mask back, tells every controller again, and lays out. A newer ask owns the answer, and a window that turned anyway is not rolled back.
- `DeckView.turn` records `Orientation.refusals` before asking and stops its 1.5 s wait when the count moves, so a refused turn shows the tiles at once instead of after the full wait.

## Test (green, and red under two mutants)

```sh
orientation_test_dir=$(mktemp -d "$HOME/orca/tmp/twindesk-orientation.XXXXXX")
xcrun swiftc -o "$orientation_test_dir/orientation-ask" ios/TwinDesk/UI/OrientationAsk.swift ios/test/orientation-ask.swift &&
  "$orientation_test_dir/orientation-ask"
```

| Check | Exit |
|---|---|
| green: `orientation-ask` | 0 (`orientation-ask: a refused turn rolls the mask back and ends the wait`) |
| mutant 1: the rollback removed (`_ = now`) | 133 (`Precondition failed`, line 27: a refused turn stayed committed) |
| mutant 2: the union removed (`now.map { _ in before }`) | 133 (`Precondition failed`, line 35: the refusal locked out the window's orientation) |

The mutants were compiled from copies in a scratch dir; the tree keeps the fix. `swiftc -parse` on the four Swift files exits 0.

## Unresolved

- No iOS app build ran here: `ios/Vendor` (the network XCFramework) is not in this worktree, and a full `local-build.sh ios` candidate build waits on the shared compile slot. The changed model is compiled by the fixture; the two UI files are parse-checked only.

---
# Receipt: cold start, P1 (SubQ writer FIX, round 1/3)

- Worktree: `~/orca/tmp/t3-perf-coldstart`
- Branch: `t3-perf-coldstart`, base `eef91d92` (candidate 13)
- Files: `mac/main.js`, `mac/test/startup-order.js` (new), `docs/tests.md` (one row), this receipt. No push, no build, no device.
- Finding: `PERF-AUDIT-172.md` P1 in `~/orca/tmp/t3-audit-perf` (129 eager main requires, 57 blocking renderer scripts, all before `createWindow()`).

## Change (main process)

1. `createWindow()` now runs right after the identity/state setup, before the rest of the `whenReady` wiring (server, discovery, services, net, hub, web, IPC, timers). That wiring is unchanged and still runs synchronously in the same turn, so nothing the renderer sends can be handled differently: IPC is a queue answered only when the loop turns, and `pushState` is `setImmediate`. The renderer starts loading ~60 ms earlier while main finishes.
2. The modules only that later wiring uses (`P`, `Server`, `Peer`, `Link`, `Pairing`, `startServices`, `setupIpc`, `Hud`, `Phone*`, `PhoneViews`, `PhoneDrive`, `Updates`, `BleHost`, `NetLink`, `wakePace`, ...) moved from top-level `const` requires into `loadLater()`, called right after the window. `wifiQuiet` stays eager: a module-level line reads it at load. A `let` in its TDZ throws on any use before the load, so a missed move fails loudly instead of reading undefined.
3. Not changed: `control.html`. The 57 blocking scripts must run in order before `ui-start.js`; `modload.js` writes the 40 module scripts with `document.write` during parsing, so a blanket `defer` either reorders them or breaks the writes after parse, and `en.js` is read when i18n loads. Trimming page scripts needs a lazy tab registry. Next round's lane.

## Test (fails before the fix)

`mac/test/startup-order.js`: static scan of `mac/main.js`. It checks that the window call precedes the server, discovery, services, net and IPC setup, that `loadLater()` follows it, that no module it loads is also required before it, and that the declaration and load list agree. Three mutants must fail it: the window created after the wiring, `NetLink` required eagerly again, `NetLink` never loaded. The `NetLink`-eager mutant is the exact `wifiQuiet` regression found while building this.

## Exits (read from the logs, pinned Node 22.24.0)

| Check | Exit |
|---|---|
| `node mac/test/startup-order.js` | 0 (`startup-order: ok`) |
| Related Mac suites (35 total, each `node mac/test/<file>.js`): build-app-stale, call-pause-owner, control-visible, file-shelf-receipts, focus-quit, fork-identity, fork-install*, fork-isolation, fork-links, fx2-session, hud-idle, identity-storage.test, notif-launch.test, notif-open-app.test, notif-reply.test, page-idle, permission-reset-entrypoints, pushstate-headless, quit-no-revive, space-look-demand, startup-order, stream-capture, stream-retry, wake-pace, win-chrome, win-idle, win-visible, clipboard-history.test, otp-privacy.test, phoneview-profile.test, menu-bar-title.test, and `shared/test/traymenu.js` | 0 each (35 pass, 0 fail) |
| `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 |

## Measurement (dev app, Electron 44.10.1, same machine)

Method: the real `mac/` app with a disposable profile, temporary timing marks (not committed) at main start, top-level requires, window creation, and `ready-to-show`, plus the renderer's paint entries. 5 interleaved before/after pairs (same session, same profile); paired median. Machine load average was 18-44 during the runs (other work), so absolute times are inflated; the pairing is what compares.

| Metric (ms) | Before | After | Paired delta |
|---|---|---|---|
| Top-level requires | 29.7 | 9.0 | -21.0 |
| Window created (main) | 245.8 | 183.3 | **-62.5** (5/5 pairs) |
| Renderer first contentful paint, absolute | 357.8 | 343.4 | -11.1 |
| `ready-to-show` (first frame) | 492.9 | 472.4 | +2.9 |

What it says: the window is created 41-187 ms earlier in every pair, and 21 ms less work runs before it. End-to-end first frame did not improve on this machine: the renderer's script evaluation now overlaps main's remaining wiring, and on a CPU-saturated host it slows by about the amount the window moved early, so the two cancel. On an idle host the renderer would not slow, and the gain should be the window move; that was not verifiable here and stays open.

## Unresolved

1. Renderer half (57 scripts, ~1.0 MB): blocked by `modload.js`'s `document.write` ordering and i18n's eager `en.js`; needs the lazy tab registry.
2. Idle-machine end-to-end confirmation of the ~60 ms main gain (this host was loaded).

# Integration receipt: SubQ writer (round 1/3, integrated candidate 13)

- worktree: `~/orca/tmp/t3-integrated-candidate-13`
- branch: `t3-integrated-candidate-13`, base `8bc38b07` (pushed main, candidate 12f head)
- head: this commit (the receipt is committed with it)
- direction: two Grok-cleared lanes, `t3-turn-race-fix` `d9c90ceb` and `t3-pairing-row-fix` `42b6e140`. No push, no upstream, no install, no device.

## Merge table

| # | Source | SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-turn-race-fix` | `d9c90ceb` | `c120bb80` | `receipt.md` only; union keeps the full 12f stack and appends the turn-race receipt once. `shared/turn.js` auto-merged |
| 2 | `t3-pairing-row-fix` | `42b6e140` | this commit | `receipt.md` only; union keeps the candidate-13 receipt and appends the pairing-row and docs-gaps receipts. `docs/tests.md` auto-merged |

Lane ancestry: `t3-turn-race-fix` branched at `9db270e0` (build counter 172), which the base descends from; after merge 1 `git merge-base --is-ancestor d9c90ceb HEAD` -> 0. `t3-pairing-row-fix` includes `t3-docs-gaps` `6d3cea3e`; `git merge-base --is-ancestor 6d3cea3e 42b6e140` -> 0 (verified), and its only diff from the merge base `8bc38b07` is `docs/tests.md` and `receipt.md`.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0) prepended to PATH; the host node is 26.15.0. `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| embedded-tailnet | `node --test mac/test/embedded-tailnet.test.js` | 0 (6 tests, 6 pass, 0 fail, 0 cancelled) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |

After merge 2, re-run on the merged tree with the same pinned interpreter:

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |
| pairing time limits | `node shared/test/pairlimit.js` | 0 (`pairlimit: ok`) |
| peer logs | `node shared/test/peerlogs.test.js` | 0 (`peerlogs: all passed`) |
| tailnet address choice | `node shared/test/tailnet.js` | 0 (`tailnet: addresses, the alternate attempt and every app wired`) |

## Unresolved

None from these merges. The turn fix defers `unref` to readiness (message, error and exit), so `start()` stays alive until it answers and the worker still never keeps the app from quitting; Grok review PASS with no High. The pairing-row fix closed its Grok High by dropping the unasserted older-host case from the row. The 12f unresolved items are inherited in the stack below.

# Receipt: test-map gaps, round 2/3 (SubQ writer docs)

- Worktree: `~/orca/tmp/t3-pairing-row-fix`
- Branch: `t3-pairing-row-fix`, base `6d3cea3e` (round 1/3)
- Files: `docs/tests.md` (the Pairing time limits row only), this receipt. No push, no device, no build.

## Review finding fixed

Grok review (High): the row said "an older one says to update the other side", but that assert is `shared/test/pairlimit.js:17`, guarded by `if (P.PROTOCOL_VERSION > 1)`, and `shared/protocol.js:10` sets `PROTOCOL_VERSION: 1`. So `node shared/test/pairlimit.js` never checks the older-host string. The newer-host (`PROTOCOL_VERSION + 1`) and both null cases do run (lines 16, 18, 19), as do the reason texts and the fake-timer behaviour.

The row now says only what the test checks: "A host speaking a newer protocol says to update this TwinDesk, and other or absent text gives null."

## Exits (read from the log)

| Check | Exit |
|---|---|
| `node shared/test/pairlimit.js` | 0 (`pairlimit: ok`) |
| `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

---

# Receipt: test-map gaps, round 1/3 (SubQ writer docs)

- Worktree: `~/orca/tmp/t3-docs-gaps`
- Branch: `t3-docs-gaps`, base `8bc38b07106e92347babcf3846695338b1d9c528` (integrated main, candidate 12f)
- Files: `docs/tests.md`, this receipt. No push, no device, no build.

## Verified-uncovered tests (the audit's top 3)

The audit is `docs-coverage-audit.md` in `~/orca/tmp/t3-docs-coverage-2`. For each of its first three names I searched every table row of `docs/tests.md` (not only the basename) and read the test:

| Test | Row? | Nearest existing rows | Verdict |
|---|---|---|---|
| `shared/test/pairlimit.js` | none | Pairing lockout (`shared/test/pairfail.js`: five failures lock an address) | uncovered: time limits and version messages, not failure lockout |
| `shared/test/peerlogs.test.js` | none | none mentions peer logs (`docs/peer-logs.md` names the test, `docs/tests.md` does not) | uncovered |
| `shared/test/tailnet.js` | none | Embedded tailnet rows (`network/engine/integration_test.go`), Mac Tailscale QR, iPhone transport names | uncovered: `shared/tailnet.js` address choice and dial picking, not the embedded engine |

## Rows added (3)

Each describes the assertions in the test it cites, appended to the Existing coverage table:

- Pairing time limits - `shared/pairlimit.js` · `shared/test/pairlimit.js`
- Peer logs - `shared/peerlogs.js` · `shared/test/peerlogs.test.js` · `docs/peer-logs.md`
- Tailnet address choice - `shared/tailnet.js` · `shared/test/tailnet.js`

## Stale-row sample (5 of the 31)

| Row | Audit's test change | Verdict |
|---|---|---|
| 125 Mac packaging inputs | `build-app-stale.js` +3 +3 | **truly stale**. `53065d6f` added exact-set assertions for the packaged helper binaries, app `.lproj`s and filtered Electron locales; `2f4ab23e` replaced the stage/intermediate-app deletes with "no `.build.*` stays in `dist`". Fixed. |
| 184 Local API | `localapi.js` +7 +2 | **truly stale**. `9067148e` added GET/POST `/v1/layout`; `d5c42752` added GET `/v1/pair`/`/v1/audio`/`/v1/kvm`, POST audio and pair, pair 400, kvm POST 404, kvm 401 without key. Fixed. |
| 155 Mac clipboard pins | `clipboard-history.test.js` +16 | **truly stale**. `6d7910f5` changed the pinned recopy from moving to the front to keeping its place (`['newest','second','keep me']`). Fixed with "in its old place". |
| 120 Mac iOS signing identity | `iossign.js` +3 +1 +3 | **truly stale**. `7e769133`, `0a936c9a`, `14f83d09` (and `235114ce`) pin device binding: a released pairing owns none, another peer's is not read, an explicit binding beats a wired device and an expiry match, an absent bound device selects nothing, no binding still finds a wired one. No other row or doc covers it. Fixed. |
| 297 Dock visibility | `DockModelTest.kt` +10, `dock-model.swift` +8 | **not stale**. `5af21e30` (Keep every Multi-device display in the Dock) is a Dock *contents* change; row 295 Dock items already records the display tiles and desktops, and row 297's visibility assertions did not move. Not fixed. |

## Exits (read from the logs)

| Check | Exit |
|---|---|
| `node shared/test/pairlimit.js` | 0 (`pairlimit: ok`) |
| `node shared/test/peerlogs.test.js` | 0 (`peerlogs: all passed`) |
| `node shared/test/tailnet.js` | 0 (`tailnet: addresses, the alternate attempt and every app wired`) |

Node on this Mac is v26.15.0 (the pin is 22.24.0); these three shared tests carry no pin guard and pass under it.

## Reachability

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` -> exit 0:

> entries: AGENTS.md, CLAUDE.md
> scope: docs - 26 files, 26 reachable, 0 not

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 12f)

- worktree: `~/orca/tmp/t3-integrated-candidate-12f`
- branch: `t3-integrated-candidate-12f`, base `0851a049` (M12d2 head)
- head: this commit (the receipt is committed with it)
- direction: one Grok-cleared candidate, `t3-integrated-candidate-12e` `09496f0d` (M12e: gaps-789-hardened + shared-reverse). No push, no upstream, no install, no device.

## Merge table

| # | Source | SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-integrated-candidate-12e` | `09496f0d` | this commit | `receipt.md` only; union keeps the 12d2 receipt, the 12e receipt, the 12c stack, the screen-row receipt and the shared-reverse receipt, each once. `shared/test/i18n-extra-keys.json` auto-merged to the lane file, a strict superset of the 12d2 seed for every locale (zh-TW 47 vs 4, pt-BR 583 vs 78, he 889 vs 67); no candidate-only key |

Lane ancestry: `t3-gaps-789-hardened` `86da6307` and `t3-shared-reverse` `78653adf` are ancestors of `09496f0d`; both are ancestors of HEAD after this merge (`git merge-base --is-ancestor` -> 0 each).

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/t3-stage-172-node/node-v22.24.0-darwin-arm64/bin` (Node v22.24.0) prepended to PATH; this Mac's route node is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| gap 7a | `node mac/test/notif-gear-settings.js` | 0 (`notif-gear-settings: ok`) |
| gap 7b | `node shared/test/search-opens-gear.js` | 0 |
| gap 8 | `node shared/test/ui-feed-dblclick.js` | 0 |
| gap 9 | `node shared/test/ui-glass-updater-banner.js` | 0 |
| i18n full set (21 suites) | `node shared/test/<suite>.js` for i18n, i18n-mac, i18n-mac-features, i18n-mac-general, i18n-mac-shell, i18n-callaudio, i18n-callpop-owner, i18n-hud, i18n-phone-errors, i18n-player-owners, i18n-update-notifications, mac-i18n, lang-pick, traymenu, android-i18n, ios-i18n, web-i18n, and the four window suites | 0 each; `i18n.js` reports 3893 catalog entries; the four window suites self-skip (`run with Electron`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| about-fork-link | `node mac/test/about-fork-link.js` | 0 (`about-fork-link: ok`) |

## Unresolved

1. The gap lane leaves its `docs/tests.md` rows to the coordinating lane; not added here because the brief lists no docs task.
2. The i18n guard stays one-directional: a stale allowlist entry whose key is still in the catalog is not caught by `shared/test/i18n.js` (inherited).

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 12d2)

- worktree: `~/orca/tmp/t3-integrated-candidate-12d2`
- branch: `t3-integrated-candidate-12d2`, base `f9abcb4e` (pushed M12c head)
- head: `bce710f5` before this receipt (this receipt is the commit after it)
- direction: one Grok-cleared candidate, `t3-integrated-candidate-12d` `14c0fb9c` (M12d: bundle-pin + screen-row + already-merged docs). No push, no upstream, no install, no device.

## Merge table

| # | Source | SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-integrated-candidate-12d` | `14c0fb9c` | `bce710f5` | `receipt.md` only; union keeps the complete 12c stack (the full 12b receipt included, which 12d had truncated) plus the 12d integration receipt, the bundle-pin receipt and the screen-row receipt, each once. `docs/permissions.md` and `mac/test/fork-bundle-ids.js` auto-merged |

Lane ancestry in the base: `t3-docs-headless` `a189a168`, `t3-runbook-final` `11751131` and `t3-agents-status` `e81f78bc` were already ancestors of `f9abcb4e` (no-ops this round). Real changes: `t3-bundle-pin` `64f47e30` (new `mac/test/fork-bundle-ids.js`) and `t3-screen-row` `90fb0c95` (`docs/permissions.md`). Each is an ancestor of HEAD (`git merge-base --is-ancestor` -> 0).

## Test results (exit read from the log)

The pinned interpreter is `~/orca/tmp/t3-stage-172-node/node-v22.24.0-darwin-arm64/bin` prepended to PATH; this Mac's route `node` is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| fork bundle ids | `node mac/test/fork-bundle-ids.js` | 0 (`fork-bundle-ids: ok`) |
| headless install contract | `node shared/test/iossign-headless.js` | 0 (`iossign-headless: ok`) |
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`entries: AGENTS.md, CLAUDE.md`, `scope: docs - 26 files, 26 reachable, 0 not`) |
| ios-i18n | `node shared/test/ios-i18n.js` | 0 (`ios-i18n: 1193 texts in 8 languages, placeholders checked`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

## Unresolved

1. Accepted as-is per the brief: Android TV stays `com.twindesk.tv`, and `shared/web/webpush.js` VAPID `SUBJECT` stays the upstream URL.
2. The headless contract models `install()` rather than running the real one (needs a signed IPA, certificates and devicectl).

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 12e)

- worktree: `~/orca/tmp/t3-integrated-candidate-12e`
- branch: `t3-integrated-candidate-12e`, base `14c0fb9c` (M12d head)
- head: `c26a72fd` before this receipt (this receipt is the commit after it)
- direction: two Grok-cleared lanes, `t3-gaps-789-hardened` `86da6307` (its base `e8af6ea8` included) and `t3-shared-reverse` `78653adf`. No push, no upstream, no install, no device.
---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 12c)

- worktree: `~/orca/tmp/t3-integrated-candidate-12c`
- branch: `t3-integrated-candidate-12c`, base `8ce203a7` (pushed M12b head)
- head: `356cd7a0` before this receipt (this receipt is the commit after it)
- direction: three Grok-cleared docs lanes, `t3-docs-headless` `a189a168`, `t3-runbook-final` `11751131`, `t3-agents-status` `e81f78bc`. Docs/markdown only. No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-docs-headless` | `a189a168` | `dc58c220` | None. `docs/tests.md` and `receipt.md` auto-merged. The row's suite `shared/test/iossign-headless.js` is already in the base (`0360a9ff`) |
| 2 | `t3-runbook-final` | `11751131` | `0607f45c` | `receipt.md` only; union keeps the runbook round-3 receipt and the i18n/docs receipts once each |
| 3 | `t3-agents-status` | `e81f78bc` | `356cd7a0` | `receipt.md` only; union keeps the 17-line agents-status receipt once. `AGENTS.md` § 2.4 auto-merged (the 172 line) |

All three lane SHAs are ancestors of HEAD (`git merge-base --is-ancestor` -> 0 each).

## Test results (exit read from the log)

The pinned interpreter is `~/orca/tmp/t3-stage-172-node/node-v22.24.0-darwin-arm64/bin` prepended to PATH; this Mac's route `node` is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |
| headless install contract (the row added by lane 1) | `node shared/test/iossign-headless.js` | 0 (`iossign-headless: ok`) |

## Unresolved

1. The runbook's install and device commands stay unexecuted here; it is a document, and no device was touched.
2. Inherited from 12b: the headless contract models `install()` rather than running the real one (needs a signed IPA, certificates and devicectl).

# Integration receipt: SubQ writer (round 1/3, integrated candidate 12d)

- worktree: `~/orca/tmp/t3-integrated-candidate-12d`
- branch: `t3-integrated-candidate-12d`, base `8ce203a7` (pushed M12b head)
- head: `c10bffdf` before this receipt (this receipt is the commit after it)
- direction: five Grok-cleared lanes, in brief order: `t3-bundle-pin` `64f47e30`, `t3-screen-row` `90fb0c95`, `t3-docs-headless` `a189a168`, `t3-runbook-final` `11751131`, `t3-agents-status` `e81f78bc`. No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-bundle-pin` | `64f47e30` | `9c9afb84` | `receipt.md` only; union keeps the candidate 12b receipt intact with this lane's receipt after it. `mac/test/fork-bundle-ids.js` added |
| 2 | `t3-screen-row` | `90fb0c95` | `8ffe2b2d` | `receipt.md` only; union. `docs/permissions.md` auto-merged |
| 3 | `t3-docs-headless` | `a189a168` | `335cc0d6` | `receipt.md` only; union. `docs/tests.md` auto-merged |
| 4 | `t3-runbook-final` | `11751131` | `f38b7ae7` | `receipt.md` only; union. `install-runbook-172.md` auto-merged |
| 5 | `t3-agents-status` | `e81f78bc` | `c10bffdf` | `receipt.md` only; union. `AGENTS.md` auto-merged |

All five lane SHAs are ancestors of HEAD (`git merge-base --is-ancestor` -> 0 each). Excluded per brief: `t3-gaps-789` and `t3-shared-reverse` (reviews pending). No check was dropped.

## Test results (exit read from the log)

The pinned interpreter is `~/orca/tmp/t3-stage-172-node/node-v22.24.0-darwin-arm64/bin` prepended to PATH; this Mac's route `node` is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| fork bundle ids | `node mac/test/fork-bundle-ids.js` | 0 (`fork-bundle-ids: ok`) |
| syntax | `node --check mac/test/fork-bundle-ids.js` | 0 |
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`entries: AGENTS.md, CLAUDE.md`, `scope: docs - 26 files, 26 reachable, 0 not`) |

The other four lanes change docs only (a permissions row, a tests row, the rollout runbook, the AGENTS status line); reachability is their suite. `docs/tests.md` already carries the Fork bundle and package ids row.

## Unresolved

1. Accepted as-is per the brief: Android TV stays `com.twindesk.tv`, and `shared/web/webpush.js` VAPID `SUBJECT` stays the upstream URL. The bundle test pins the TV id exactly and leaves the SUBJECT out.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 12b)

- worktree: `~/orca/tmp/t3-integrated-candidate-12b`
- branch: `t3-integrated-candidate-12b`, base `a4b25ba4` (pushed main)
- head: `19a14503` before this receipt (this receipt is the commit after it)
- direction: two Grok-cleared lanes, `t3-buildapp-node` `d27cf178` (Node guard on the direct Mac build path plus test) and `t3-headless-fix2` `0360a9ff` (headless install contract test plus renewer fix; its round-1 base `811f3ec9` is included). No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-buildapp-node` | `d27cf178` | `18e89b7d` | None. `receipt.md` auto-merged (the lane receipt above the 12a stack); `docs/tests.md`, `shared/test/toolchain-pins.js`, `mac/build-app.sh`, `mac/test/build-app-stale.js` auto-merged |
| 2 | `t3-headless-fix2` | `0360a9ff` (round 1 `811f3ec9`) | `19a14503` | `receipt.md` only; union keeps both headless receipts and the buildapp/12a stack once each. `shared/test/iossign-headless.js` added once (`git ls-files` shows one entry) |

Both lane SHAs are ancestors of HEAD (`git merge-base --is-ancestor` -> 0 each).

## Test results (exit read from the log)

The pinned interpreter is `~/orca/tmp/t3-stage-172-node/node-v22.24.0-darwin-arm64/bin` prepended to PATH; this Mac's route `node` is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| toolchain pins | `node shared/test/toolchain-pins.js` (Node 22.24.0) | 0 (`ok, 34 pins, 0 warnings`) |
| toolchain self-test | `node shared/test/toolchain-pins.js --self-test` | 0 (`node-guard-match` 0, `node-guard-mismatch` 1 as expected; `self-test ok`) |
| headless install contract | `node shared/test/iossign-headless.js` | 0 (`iossign-headless: ok`) |
| build-app-stale | `node mac/test/build-app-stale.js` | 0 (`build-app-stale: ok`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

## Unresolved

1. The headless contract still models `install()` rather than running the real one (needs a signed IPA, Apple certificates and devicectl), as its lane receipt says; the host-side wiring is pinned by product mutants.

---

# Receipt: headless install contract pinned (SubQ writer, round 2/3)

- worktree: `~/orca/tmp/t3-headless-fix2`
- branch: `t3-headless-fix2`, base `811f3ec9` (round 1)
- head: this commit (the receipt is committed with the test)
- scope: `shared/test/iossign-headless.js` and this receipt only. No push, no install, no signing, no device.

## Review finding

Round 1's stand-in made `mac/ios-provision-profiles.js` return a null renewer. But production
`developerFor` (shared/iossign-host.js) always passes `...create()`, a live object, and
`install()` with `force: true` (a manual install) always calls `renew()`. So the asserted null
path never happens, and the test pinned nothing about the renewer.

## What changed

The stand-in now hands the host a renewer stub with the real contract of
`mac/ios-provision-profiles.js`: it returns `{state:'current'}` while the profiles are valid,
`{state:'account', message: SIGN_IN}` without an Xcode team, and throws when there are no
profiles. `RENEWER_CASE` picks the case. The stand-in's `install()` closes over the renewer as the
real `create()` does, asks it when `force` is set, registers and clears the profile check
(`setCheck`/`clearCheck`), reports the outcome through `onRenewal`, and models the real branching:
a blocked renewal still installs over valid cached profiles; with no cached profiles it fails
(SIGN_IN, the missing-profile message, or the scan error).

Asserted:
- **current**: exit 0, receipt has an empty renewal message, no `Sign in to Xcode` anywhere, and
  the renewer was live, asked for the exact UDID, answered current, with the check set and cleared.
- **no Xcode team**: exit 0 (cached profiles install), renewal state `account`, receipt message is
  `Sign in to Xcode › Settings › Accounts`.
- **no profiles**: exit 1 with `Xcode has no TwinDesk profiles for this device`, no install recorded.
- The live renewer is wired through the Mac developer (`accountStatus`/`watchAccount`), replacing
  round 1's impossible null-renewer assertion.

## Exits (read from the logs)

| Check | Exit |
|---|---|
| `node shared/test/iossign-headless.js` | 0 (`iossign-headless: ok`) |
| `node --check shared/test/iossign-headless.js` | 0 |

## Mutants (each applied alone, run, then reverted; all exit 1)

Product source:

| Mutant | Caught by |
|---|---|
| `developerFor` renewer -> `null` | `a current renewal needs no Apple sign-in` |
| `force: !automatic` -> `false` | `Refresh now records the profile check for the renewal` |
| `keepNewerInstalled: automatic` -> `true` | `it installs over whatever is there` |
| `requireNewer: automatic` -> `true` | strict equal |
| `minExpiry: previous?.expires \|\| 0` -> `1` | strict equal |
| `renewWithin` 3 days -> 2 | strict equal |
| UDID `{16}` -> `{15}` | malformed case's stderr match |
| `path.isAbsolute(argv[3])` -> `true` | relative `--user-data` stderr match |

The renewer model (in the test file):

| Mutant | Caught by |
|---|---|
| `signedOut` returns current | `without a team the renewer reports the account` |
| `noProfiles` returns current (no throw) | the missing-profile stderr match |
| `onRenewal` call removed | the signed-out receipt has no renewal |
| the `renew()` call removed | `force: true asked the renewer for the exact device` |
| `record.renew` removed | `force: true asked the renewer for the exact device` |

## Unresolved

The stand-in still models `install()` rather than running it: the real one needs a signed IPA,
real Apple certificates and devicectl, which this lane may not touch. The model follows
`mac/ios-developer-sign.js` lines 507-595, and the product mutants above pin the host-side wiring.

---

# Receipt: headless install contract pinned (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-headless-contract`
- branch: `t3-headless-contract`, base `9db270e0`
- head: this commit (the receipt is committed with the test)
- direction: pin the release-critical headless path `shared/iossign-host.js --install-developer` (verified by B2 and runbook reviews, no automated pin). No push, no install, no signing, no device.

## What changed

One new test, `shared/test/iossign-headless.js`, and this receipt. No product code.

The test drives the real CLI entry (`require.main` argv gate and `installFromCommand`) in child processes. The accepted run loads a stand-in through `--require`: it answers as a Mac, gives the host a fixture developer (`list`/`apps`/`install`), and makes `mac/ios-provision-profiles.js` return a null renewer. Nothing reaches devicectl, the signing helper or the network.

## Contract pinned

| Case | Pinned |
|---|---|
| Exact UDID | `00008110-0002285C02BA801E` with an absolute `--user-data` exits 0 and prints a receipt for that UDID |
| Malformed UDID | `00008110-0002285C02BA801` exits 1 with `Use --install-developer with the exact iPhone or iPad UDID on a Mac`, and installs nothing |
| `--user-data` absolute | a relative path exits 1 with the usage line, and installs nothing |
| No Apple sign-in | the host passes `renewer: null`; the Mac developer built with `renewer: null` offers no `accountStatus`/`watchAccount` |
| Manual-install defaults | `force: true`, `keepNewerInstalled: false`, `requireNewer: false`, `minExpiry: 0`, `renewWithin: 3 * 86400` |

## Exits (read from the logs)

| Check | Exit |
|---|---|
| `node shared/test/iossign-headless.js` | 0 (`iossign-headless: ok`) |

Per-case mutants, each applied alone and reverted, all red (exit 1):

| Mutant | Caught by |
|---|---|
| `force: !automatic` -> `false` | `a headless install is a manual install` |
| `keepNewerInstalled: automatic` -> `true` | `it installs over whatever is there` |
| `requireNewer: automatic` -> `true` | `requireNewer` strict equal |
| renewer `.create()` -> `{}` | `no Apple sign-in: the renewer is absent` |
| UDID `{16}` -> `{15}` | malformed case's stderr match |
| `path.isAbsolute(argv[3])` -> `true` | `a relative --user-data fails` |

## Unresolved

None. No push, no device, no build.

---

# Receipt: Node pin guard on the direct Mac build path (SubQ writer FIX, round 1/3)

- worktree: `~/orca/tmp/t3-buildapp-node`
- branch: `t3-buildapp-node`, base `a4b25ba4` (integrated candidate 12a)
- head: written in the commit message (this receipt is in the commit it describes)
- Fixes M12a: `mac/build-app.sh` had no Node-version check, so a direct `npm run dist` bypassed the `.node-version` pin that `shared/test/toolchain-pins.js` asserts.

## Change

- `mac/scripts/check-node-version.sh` (new): reads the pin from the checkout's `.node-version`, compares it to `node -p process.versions.node` exactly (the same comparison `tools/build/local-build.sh` makes), and fails with `build-app: activate Node <pin>` on stderr, exit 1.
- `mac/build-app.sh`: runs the guard right after `cd`/`ROOT`, before any build step.
- `shared/test/toolchain-pins.js`: `parseBuildAppGuard` requires `mac/build-app.sh` to run the guard (self-test mutant `buildapp-guard-removed` is red); two new self-test cases run the real guard against a fixture pin with a stub `node` — matching version green, wrong version red with the message. No build is run.
- `mac/test/build-app-stale.js`: its disposable checkout writes `.node-version` for the running node and copies the guard, so the packaging fixture still runs `build-app.sh`.
- `docs/tests.md`: Toolchain pins row describes the build-path guard.

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| toolchain pins (green) | `node shared/test/toolchain-pins.js` (Node 22.24.0) | 0 (`ok, 34 pins, 0 warnings`) |
| self-test | `node shared/test/toolchain-pins.js --self-test` | 0 (incl. `node-guard-mismatch: exit 1 (expected 1)`) |
| packaging fixture | `node mac/test/build-app-stale.js` | 0 (`build-app-stale: ok`) |
| guard under the pin | `sh mac/scripts/check-node-version.sh` | 0 |
| mutant: wrong Node | same, stub `node` printing `0.0.1` | 1 (`build-app: activate Node 22.24.0`) |

No push, no device, no install, no full build.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 12a)

- worktree: `~/orca/tmp/t3-integrated-candidate-12a`
- branch: `t3-integrated-candidate-12a`, base `d8c9bebb` (M11 head)
- head: `fadfd5d2` before this receipt (this receipt is the commit after it)
- direction: one Grok-cleared lane, `t3-toolchain-check` `7187c8d6` (toolchain-pins runtime check plus its docs row). No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-toolchain-check` | `7187c8d6` | `fadfd5d2` | `receipt.md` only; union keeps the candidate 11 receipt and the toolchain-check receipt once each. `docs/tests.md` and `shared/test/toolchain-pins.js` auto-merged |

The lane SHA is an ancestor of HEAD (`git merge-base --is-ancestor` -> 0).

## Test results (exit read from the log)

The pinned interpreter is `~/orca/tmp/t3-stage-172-node/node-v22.24.0-darwin-arm64/bin` prepended to PATH; this Mac's route `node` is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| toolchain pins | `node shared/test/toolchain-pins.js` (Node 22.24.0) | 0 (`ok, 34 pins, 0 warnings`) |
| self-test | `node shared/test/toolchain-pins.js --self-test` | 0 (8 cases, incl. `active-node-mismatch`) |
| fail loud under 26 | `node shared/test/toolchain-pins.js` (Node 26.15.0) | 1 (`running Node 26.15.0 but the pin is 22.24.0`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |
| cache-retention | `bash tools/build/cache-retention.test.sh` | 0 (`cache retention fixtures passed`) |

## Unresolved

1. `mac/build-app.sh` has no Node check, so a direct `npm run dist` still bypasses the pin (the lane's own finding; not changed, outside its test-only scope).

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 11)

- worktree: `~/orca/tmp/t3-integrated-candidate-11`
- branch: `t3-integrated-candidate-11`, base `9db270e0` (pushed main)
- head: `086f75e3` before this receipt (this receipt is the commit after it)
- direction: four Grok-cleared lanes, `t3-docs-pins-3` `f1f84602` (docs rows), `t3-allowlist-regen` `488d55f3` (test data), `t3-runbook-harden` `fc5bb1e2` (runbook, docs only) and `t3-changelog-fix` `2b425817` (CHANGELOG wording). No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-docs-pins-3` | `f1f84602` | `13b0d531` | `docs/tests.md` and `receipt.md`. The Wi-Fi Direct row conflict kept the base's newer wording (already on main); the other three rows merged cleanly. `receipt.md` union keeps the 8h receipt and the lane receipt once each |
| 2 | `t3-allowlist-regen` | `488d55f3` | `e91fc754` | `receipt.md` only; union. `shared/test/i18n-extra-keys.json` auto-merged |
| 3 | `t3-runbook-harden` | `fc5bb1e2` | `2f8be88e` | `receipt.md` only; union. `install-runbook-172.md` added |
| 4 | `t3-changelog-fix` | `2b425817` | `086f75e3` | `receipt.md` only; union. `CHANGELOG.md` auto-merged |

All four lane SHAs are ancestors of HEAD (`git merge-base --is-ancestor` -> 0 each).

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |
| i18n full set (21 suites) | `node shared/test/<suite>.js` for i18n.js, i18n-mac, i18n-mac-features, i18n-mac-general, i18n-mac-shell, i18n-callaudio, i18n-callpop-owner, i18n-hud, i18n-phone-errors, i18n-player-owners, i18n-update-notifications, mac-i18n, lang-pick, traymenu, android-i18n, ios-i18n, web-i18n, and the four window suites | 0 each; `i18n-mac-window`, `i18n-player-window`, `i18n-hud-window`, `i18n-callpop-window` self-skip (`run with Electron`, no `mac/node_modules`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

`i18n.js` reports 3893 catalog entries; android 1716, iOS 1193, web 630 texts in 8 languages.

## Unresolved

1. The docs lane's Wi-Fi Direct row text was older than main's; main's wording kept (inherited from candidate 10).
2. The i18n guard stays one-directional: a stale allowlist entry whose key is still in the catalog is not caught by `shared/test/i18n.js` (inherited).

---

# Receipt: SubQ writer (round 1/3) toolchain check

- worktree: `~/orca/tmp/t3-toolchain-check`
- branch: `t3-toolchain-check`, base `962b448f` (integrated candidate 6)
- question: does `tools/build/local-build.sh` (or CI) enforce `.node-version`, and did Node 26.x slip through a gap?

## Evidence

- `~/orca/tmp/t3-stage-172-final-receipt/summary.md`: the 172 staging build ran under Node v26.15.0, "the Mac's only Node", not the pinned 22.24.0.
- `~/orca/tmp/t3-stage-172-receipt/receipt.md`: a second 172 run fetched Node 22.24.0 and prepended it to PATH; the iOS log confirms it. The pin was respected there only because the agent chose to.
- Route `node` on this Mac is v26.15.0; `.node-version` is 22.24.0.

## Enforcement

| Path | Enforces the Node pin? |
|---|---|
| `tools/build/local-build.sh` | mac only; android/tv/ios never check Node |
| `mac/build-app.sh` / `npm run dist` | no |
| CI (`setup-node` with `node-version-file`) | yes |
| `shared/test/toolchain-pins.js` | no runtime check before this change |

The 26.x run was not a bypassed check that fired: it never reached the one check. Staging-2 ran `mac/build-app.sh` directly, so `local-build.sh` never ran.

## Change

- `shared/test/toolchain-pins.js`: added `parseActiveNode`, which errors when `process.versions.node` differs from `.node-version` (exact, as `local-build.sh` compares). Self-test fixture now uses the active version and a new `active-node-mismatch` case proves the failure.
- `docs/tests.md`: Toolchain pins row describes the runtime assertion.

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| fail loud under 26 | `node shared/test/toolchain-pins.js` (v26.15.0) | 1 (`running Node 26.15.0 but the pin is 22.24.0`) |
| green under pin | same, PATH prefixed with `~/orca/tmp/t3-stage-172-node/node-v22.24.0-darwin-arm64/bin` | 0 (`ok, 34 pins, 0 warnings`) |
| self-test 26 / 22.24.0 | `node shared/test/toolchain-pins.js --self-test` | 0 / 0 |

## Unresolved

- `mac/build-app.sh` itself has no Node check, so a direct `npm run dist` still bypasses the pin. Recommend a check there (or in every platform branch of `local-build.sh`). Not changed: outside the test-only scope.

---


# Receipt: CHANGELOG 3.3.4-172 entry (SubQ writer docs, round 2/3)

- worktree: `~/orca/tmp/t3-changelog-fix`
- branch: `t3-changelog-fix`, base `dc9f03b2` (the round-1 entry)
- head: written in the commit message (this receipt is in the commit it describes)
- Files: `CHANGELOG.md` (the 3.3.4 (172) entry only), this receipt. No push, no build, no install, no device.

## Review finding fixed

Round-1 review (Grok) found the About bullet overclaimed: it said every app opens source, releases and issues. Rewritten per platform, read from this tree:

| App | Source | Releases | Issues | Source of the links |
|---|---|---|---|---|
| iPhone, iPad | fork | fork | fork | `ios/TwinDesk/UI/Pages.swift:965-967`, `985-992` |
| TwinDesk Web | fork | fork | fork | `web/app.js:2315-2317` |
| Mac | fork | fork | none | `mac/ui-about.js:72-74` |
| Android handset | fork | fork | none | `android/app/.../MainActivity.kt:2937-2939` |
| Android TV | fork URL as inert text | none | none | `android-tv/app/.../MainActivity.kt:345` (`fact("Source", …)`, no button) |

The author's portfolio (`https://inukaasith.vercel.app`) and the upstream licence (`InukaAsith/TwinDesk/blob/main/LICENSE`) are unchanged (`shared/about.js:16-17`, and the same rows on each app). Download and update links point at the fork's releases (`shared/ui-updater-modal.js:223`, `mac/ipc.js:15`, `web/app.js:1294`).

## Omitted item added

Traditional Chinese, verified before writing:

- `f74a3287` "Traditional Chinese (zh-TW) on every app (#335): the computers, Android, iPhone and iPad, and TwinDesk Web" is in the 172 range and not in 168 (`git merge-base --is-ancestor f74a3287 2612912e` -> 0; against `e345b749` -> 1).
- The J audit `2a9303f5` (`audit-zh-tw.md`) found zh-TW present on every platform that holds the other eight languages (macOS, Android, iPhone/iPad, Web) and no missing spot; it notes Android TV has no per-language resources and is outside the nine-language claim, so the bullet lists the apps that have translations instead of saying "every app".
- This tree has `shared/lang/zh-TW.js`, `web/lang/zh-TW.js`, `ios/TwinDesk/Lang/zh-TW.json`, `android/.../assets/i18n/zh-TW.json`, `values-b+zh+Hant/strings.xml`, `ios/TwinDesk/zh-Hant.lproj/`, `mac/locales/zh-Hant.lproj/`; `android-tv/app/src/main/res/` has only `values`.

## Checks

No test run: the CHANGELOG has no suite. Reachability not run: no new file was added (the `agent-instructions` row asks for it only when a doc under `docs/` is added).

---

# Receipt: CHANGELOG 3.3.4-172 entry (SubQ writer docs, round 1/3)

- worktree: `~/orca/tmp/t3-changelog-172`
- branch: `t3-changelog-172`, base `2612912e`
- head: `2612912e` before this receipt (this receipt is in the commit after it)
- Files: `CHANGELOG.md`, this receipt. No push, no build, no install, no device.

## Convention found

Per-release entries, newest first, under `# Changelog`:
`## [TwinDesk fork X.Y.Z (N)](https://github.com/alexfoxtm/TwinDesk/releases/tag/vX.Y.Z-N)`, then
`Highlights since fork build M`, a bullet list, and the source-release line. The upstream changelog
sits below the fork entries under `## Upstream changelog`. The 168 entry was at the top, so the 172
entry is added above it.

## Scope mapping (range `e345b749..2612912e`)

| Scope item | Commits read | In the entry |
|---|---|---|
| fork About links (all platforms) | `8dd61fbd`, `1dcb5063`, `5626eea5` | yes, with the iOS row below |
| DMG verification | `64df928f` | yes |
| updater precedence pin | `ff7d03d0`, `1e9297f1` | no: test-only lane (`1e9297f1` carries the test only); no user-visible change |
| mesh harness fix | `23723a4d` | no: test sandbox only |
| iOS About fork URLs | `2362f144` | yes, in the About bullet |
| i18n scan/cleanup/backfill | `5aed05bc`, `688b7925`, `0f78a948` | no: catalog and test maintenance; the removed keys are unreferenced and the added English entries equal the fallback, so nothing changes on screen |
| signing batch refresh | `e648b91c`, `4a921bc2` | yes |
| disconnect alerts | `9fe3d68a` | yes |
| partial-file sweeps | `a437ab9a` (`sweepParts`) | yes |
| WifiP2p group-loss listener | `7aa11433` | yes |

## Run

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` -> exit 0:
`scope: docs - 26 files, 26 reachable, 0 not`

No test was run: the CHANGELOG has no suite, and the entry was written from the commit messages and
diffs of the commits in the table.

---

# Receipt: 172 rollout runbook (SubQ writer docs, round 1/3)

- Worktree: `~/orca/tmp/t3-install-runbook`
- Branch: `t3-install-runbook`, created from `2612912e` (candidate 8h)
- Deliverable: `install-runbook-172.md` (new) and this receipt. No other file.
- Sources read: lane B2 `ios-headless-install-developer.md` @ `77af854a` (branch `t3-headless-verify`);
  the 168 precheck `rollout-precheck-168.md` @ `bf25f153` (branch `t3-rollout-precheck`); the staging-1
  receipt `~/orca/tmp/t3-stage-172-receipt/receipt.md`; `mac/fork-install.sh`, `mac/build-dmg.sh`,
  `mac/scripts/stage-ios-ipa.sh` and `mac/build-app.sh` in this tree.
- Drafted: per-device Mac, Galaxy, iPhone Duo and MJ iPad sections with exact install commands
  (`shared/iossign-host.js --install-developer`, `adb install -r`, DMG install), UDIDs/serials,
  preconditions (unlock, Developer Mode, profiles to 2026-12-19, Xcode boundary 2026-12-16), a
  readback per device, and rollback to the 168 artifacts.
- Open: the four `[FINAL-SHA]` digests, the final staging path and the final checkout commit.
- Did not: execute any command, install, sign, build, touch a device, modify any existing file, or push.

---

# Receipt: 172 rollout runbook (SubQ writer docs, round 2/3)

- Worktree: `~/orca/tmp/t3-runbook-harden`
- Branch: `t3-runbook-harden`, created from `8466cd8b` (round 1/3)
- Deliverable: `install-runbook-172.md` (hardened) and this receipt. No other file.
- Sources read: lane D `rollout-readback-commands.md` @ `ec251117` (branch `t3-readback-cmds`);
  the round-1 runbook and its receipt; AGENTS.md § 1.

## Review notes fixed

1. **Pasted blocks lacked `set -e`.** Every `sh` block now starts with `set -eu`, so a failed check
   stops that block instead of falling through to the install. Two checks that only echoed were
   made fail-closed: the APK count in §5 is now `[ "$(… | wc -l)" -eq 1 ]` before `adb install`,
   and the UDID resolver's `&&` chain in §2 became one test per line. §4's install verifies the
   mounted app's `CFBundleVersion` is 172 before it moves anything.
2. **A leftover mounted volume could become the ditto source.** §4 now refuses a pre-existing
   `/Volumes/TwinDesk Fork 3.3.4` (`[ ! -e … ]`) and, after `hdiutil attach`, checks the mounted
   app is build 172 before `ditto`.
3. **`devicectl apps` columns.** Lane D's verified default table (`ec251117`) has four columns:
   name, bundle id, short version, build, e.g. `TwinDesk     io.github.alexfoxtm.twindesk.ios   3.3.4     168`
   (168 at the time). §6/§7 now use that verified command and pin the 172 row; the unverified
   `--columns '*'` is gone. The §9 row is marked pinned.

## Also

- §6 rollback: a missing 168 stamp now drops the stored 172 stamp instead of leaving a mismatched
  one beside a 168 IPA.
- §9: the iPad OS row is marked round 3 (it needs a device).

## Did not

- Execute any command, attach a DMG, install, sign, build, touch a device, or push. The four
  `[FINAL-SHA]` digests, the final staging path and the final checkout commit stay open.

---

# Receipt: 172 rollout runbook (SubQ writer docs, round 3/3)

- Worktree: `~/orca/tmp/t3-runbook-final`
- Branch: `t3-runbook-final`, created from `fc5bb1e2` (round 2/3)
- Deliverable: `install-runbook-172.md` (final) and this receipt. No other file.
- Sources read: the final staging record `~/orca/tmp/t3-stage-172-final-receipt` (`summary.md`,
  `sha256.txt`, `codesign-app.txt`, `apk-badging.txt`, `ipa-inventory.txt`); the verified
  release-record receipts `~/orca/tmp/t3-record-final`, `t3-record-verified` and `t3-record-ipa`;
  the stored IPA `~/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer/TwinDesk.ipa`
  (re-hashed); `/Applications/TwinDesk Fork.app` (`codesign -dvvv`, Info.plist, bundled APK);
  AGENTS.md § 1.

## Filled (verified actuals)

| Item | Value |
|---|---|
| Mac app CDHash | `cd4a9ac5bfb15315f210b1b1210adf30559b06d1` |
| Mac bundle-tree digest | `86d129a9fbdf64e8b6d238c747d35c1ea9186f4caa1286691f725dc11b9edf9b` |
| DMG sha256 | `ca24e051fff1f42e4ba782e167a160c999e0ef1bc416299038a092471bc2b51e` |
| Phone APK / full APK | `6906729b…2340` / `4cd4b152…f5cf`, both `versionCode 100172` |
| TV APK | `9718db98c9e94c2365a889f586bef9939dfcc73d48b5fdcc9ee11bc041fb4214`, `versionCode 100172` |
| Delivered iOS IPA | `2f2885c0…7809` (`…/ios-developer/TwinDesk.ipa` + stamp), 3.3.4 (172), unsigned |
| Device readbacks | Mac 3.3.4 (172), running; Galaxy 100172; Duo and iPad `TwinDesk io.github.alexfoxtm.twindesk.ios 3.3.4 172` by name |
| Profiles | valid to 2026-12-19 |

The round-2 device-confirmation items are marked CLOSED in §9 (`devicectl` rows verified; the iPad OS
string is not part of the install signal).

## Corrected while finalizing

- §3 and the §6 rollback: the stored IPA is now the delivered 172 copy, so it can no longer serve as the 168 backup. The 168 IPA is not on disk; the old copy would have saved the 172 IPA into the 168 rollback dir (then failed its 168 verify). Both blocks now refuse without a rebuilt 168 IPA first.
- §6 staging: the old step copied `$STAGE/artifacts/ios/TwinDesk.ipa` over the stored IPA. That copy is the stale `f921bb39` IPA, so the step is now a digest check of the delivered `2f2885c0` copy.
- §5 install names the final APK paths; the round-2 glob no longer matches the final filenames.

## Verification status

- Digests: VERIFIED. The release record carries three independent confirmations; this round re-hashed the delivered IPA and read the installed Mac app's CDHash and bundled APK locally, both matching the ledger.
- Device rows: verified by the coordinator's `devicectl` rows; this round ran no device command.
- Placeholders left: none (`[FINAL-SHA]` count 0).

## Did not

- No build, sign, install, device command, taps, or push. Only local read-only checks.

---

# Receipt: i18n extra-key allowlist regeneration (round 1/3)

- Worktree: `~/orca/tmp/t3-allowlist-regen`
- Branch: `t3-allowlist-regen`, base `2612912e` (M8h head); this receipt is part of the commit it describes
- Files: `shared/test/i18n-extra-keys.json`, this receipt.

## What changed

The allowlist was seeded before the M8h catalog backfill, so most of its entries are now real
English keys. Regenerated from the current catalogs as exactly each catalog's extra keys (present
in the catalog, absent from `shared/lang/en.js`), sorted: 1316 entries before (zh-TW 36, pt-BR 505,
he 775) -> 149 after (zh-TW 4, pt-BR 78, he 67). The 1167 dropped entries are now covered by
`en.js` (32 zh-TW, 427 pt-BR, 708 he). No key was added: every current extra was already listed.
`shared/test/i18n.js` is unchanged, including the non-vacuous guard.

## Exits (read from the log)

| Check | Exit |
|---|---|
| `node shared/test/i18n.js` | 0 (`3893 catalog entries passed`) |
| `android-i18n`, `ios-i18n`, `web-i18n`, `mac-i18n`, `lang-pick`, `i18n-callaudio`, `i18n-mac`, `i18n-mac-features`, `i18n-mac-general`, `i18n-mac-shell`, `i18n-mac-window`, `i18n-player-owners`, `i18n-player-window`, `i18n-phone-errors`, `i18n-hud`, `i18n-hud-window`, `i18n-callpop-owner`, `i18n-callpop-window`, `i18n-update-notifications`, `traymenu` | 0 each (the four window suites self-skip: `run with Electron`) |
| `node --check shared/lang/*.js` | 0 each |
| Mutant: one unlisted key appended to `shared/lang/zh-TW.js` | 1 (`zh-TW has no unlisted extra keys`); the catalog was restored |

No push, no device, no build.

---

# Receipt: docs lane, four coverage rows (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-docs-pins-3`
- branch: `t3-docs-pins-3`, base `962b448f`; the four rows and this receipt are one commit
- files: `docs/tests.md`, `receipt.md`. No push, no device, no build.

## Rows added

| Lane branch | Lane SHA | Row | Claim |
|---|---|---|---|
| `t3-wfd-listener` | `9db66384` | Wi-Fi Direct group loss | `NetlinkGroupLostTest` (4 Robolectric tests): a gone group returns `hosting`/`joined` to `idle`, one report per group, none after `unwatch()`, and a still-needed link restarts through the ask path |
| `t3-shared-reverse` | `78653adf` | Shared catalog extra keys | `shared/test/i18n.js` allows an extra catalog key only when it is listed for that locale in `i18n-extra-keys.json`; an unlisted key fails, a locale with no entry allows none, and the guard is asserted not vacuous |
| `t3-enjs-backfill` | `0f78a948` | Shared English catalog key source | Data change: en.js 3185 -> 3893 (+708), no removals or changed values; the same 708 in the five mirror catalogs, +676 zh-TW, +281 pt-BR; he.js unchanged |
| `t3-i18n-cleanup` | `9c2057f1` | Shared catalog sourceless extra keys | 203 unreferenced extras removed (11 zh-TW, 78 pt-BR, 114 he); the allowlist equals each catalog afterwards |

Read from each lane branch; no lane file was merged.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Unresolved

1. The i18n guard is one-directional: a stale allowlist entry whose key is still in the catalog is not caught by `shared/test/i18n.js` (noted in the cleanup row).

---

# Receipt — SubQ writer docs, round 1/3: AGENTS.md status for 172

- Worktree: `~/orca/tmp/t3-agents-status`
- Branch: `t3-agents-status`, base `9db270e0` (`build: bump fork build counter to 172`)
- Changed: `AGENTS.md` § 2.4 (one line added), this receipt. No other file.
- No push.

## What changed

`ios/ForkBuild.xcconfig` at the base reads `CURRENT_PROJECT_VERSION = 172`, and the 168 release line is kept. § 2.4 gains one line: `main` carries the 172 build bump, untagged, with all four devices verified on 172. No tag was cut for 172, so none is claimed.

## Run

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` -> exit 0 (`scope: docs - 26 files, 26 reachable, 0 not`).

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 8h)

- worktree: `~/orca/tmp/t3-integrated-candidate-8h`
- branch: `t3-integrated-candidate-8h`, base `bd8c2abe` (M8g head)
- head: `b9223c05` before this receipt (this receipt is the commit after it)
- direction: one already-green, Grok-reviewed lane, `t3-enjs-backfill` `0f78a948` (catalog additions). No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-enjs-backfill` | `0f78a948` | `b9223c05` | `receipt.md` only; union keeps the candidate stack and the lane's three receipts, each once. The eight catalogs auto-merged |

`0f78a948` is an ancestor of HEAD (`git merge-base --is-ancestor` -> 0).

## What carried

708 source-referenced keys backfilled into `shared/lang/en.js` and the sibling catalogs (de, es, pt-BR, ru, tr, zh-CN, zh-TW). No catalog entry was removed or changed: the one deleted line per catalog is the file's last entry gaining its trailing comma.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| i18n | `node shared/test/i18n.js` | 0 (`3893 catalog entries passed`) |
| android-i18n | `node shared/test/android-i18n.js` | 0 (`1716 texts in 8 languages`) |
| ios-i18n | `node shared/test/ios-i18n.js` | 0 (`1193 texts in 8 languages`) |
| web-i18n | `node shared/test/web-i18n.js` | 0 (`630 texts in 8 languages`) |
| lang-pick, i18n-callaudio, i18n-mac, i18n-mac-features, i18n-mac-general, i18n-mac-shell, i18n-player-owners, i18n-phone-errors, i18n-hud, i18n-callpop-owner, i18n-update-notifications, mac-i18n, traymenu | `node shared/test/<name>.js` | 0 each |
| i18n-mac-window, i18n-player-window, i18n-hud-window, i18n-callpop-window | `node shared/test/<name>.js` | 0 each, self-skipped (`run with Electron`) |
| catalogs | `node --check` on all nine `shared/lang/*.js` | 0 |
| packaging | `node shared/test/packaging.js` | 0 (`190 shared modules required, all staged`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

`mac/node_modules` is absent in this worktree, so the four Electron window suites self-skip; this lane installs nothing.

## Unresolved

None.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 8g)

- worktree: `~/orca/tmp/t3-integrated-candidate-8g`
- branch: `t3-integrated-candidate-8g`, base `de05abbe` (M8f head)
- head: `137dd317` before this receipt (this receipt is the commit after it)
- direction: one already-green, separately gated lane, `t3-integrated-candidate-8e` `3e6c4573` (M8e docs rows). No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-integrated-candidate-8e` | `3e6c4573` | `137dd317` | `receipt.md` only; union keeps the 8e integration receipt, the 8f stack, and the docs-pins-2 lane receipt, each once |

`docs/tests.md` auto-merged (the M8e rows). No code carried: the lane is docs and receipts only.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |
| version-code | `node shared/test/version-code.js` | 0 (`3.3.4 (168); phone and TV codes are 100168`) |
| notif-gear | `node mac/test/notif-gear-settings.js` | 0 (`notif-gear-settings: ok`) |
| search-opens-gear | `node shared/test/search-opens-gear.js` | 0 |
| mac-i18n | `node shared/test/mac-i18n.js` | 0 |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

`NODE_PATH` pointed at the coordinator checkout's `node_modules`; nothing was installed in this worktree.

## Unresolved

None.

---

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

# Integration receipt: SubQ writer (round 1/3, integrated candidate 8f)

- worktree: `~/orca/tmp/t3-integrated-candidate-8f`
- branch: `t3-integrated-candidate-8f`, base `8cd90aae` (M8d head)
- head: `4f91fdd3` before this receipt (this receipt is the commit after it)
- direction: two Grok-cleared lanes, `t3-wfd-listener` `9db66384` (fix `7aa11433`) and `t3-i18n-cleanup` `9c2057f1`. No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-wfd-listener` | `9db66384` (fix `7aa11433`) | `a355ac52` | `receipt.md` only; union keeps the lane receipt above the candidate stack |
| 2 | `t3-i18n-cleanup` | `9c2057f1` | `4f91fdd3` | `receipt.md` only; union keeps the lane's two i18n sections and drops its stale inherited stack |

No code conflict. Merge 1 carried `Netlink.kt`, `NetlinkGroupLostTest.kt` and `docs/tests.md`; merge 2 carried `shared/lang/he.js`, `shared/lang/pt-BR.js`, `shared/lang/zh-TW.js`, `shared/test/i18n.js` and `shared/test/i18n-extra-keys.json`.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Netlink group loss + Link reconnect group | `cd android && ./gradlew :app:testFullDebugUnitTest --tests '*NetlinkGroupLostTest' --tests '*LinkReconnectTest' --tests '*LanTest' --offline` | 0 (BUILD SUCCESSFUL; 4 / 8 / 3 tests, 0 failures) |
| i18n node suites (18) | the `node shared/test/*.js` list in `docs/i18n.md` | 0 each |
| i18n Electron windows (4) | `i18n-mac-window`, `i18n-player-window`, `i18n-hud-window`, `i18n-callpop-window`, run with another checkout's Electron because this one has no `mac/node_modules` | 0 each |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

The Gradle run held the compile slot (`~/orca/tmp/twindesk-compile-slot`) and released it after exit.

## Unresolved

None.

---

# Receipt: shared locale extra-key allowlist (round 1/3)

- Worktree: `~/orca/tmp/t3-shared-reverse`
- Branch: `t3-shared-reverse`, base `962b448f`
- Files: `shared/test/i18n.js`, `shared/test/i18n-extra-keys.json` (new), this receipt.

## What changed

The reverse assert exempted `zh-TW`, `pt-BR` and `he` wholesale, so their extra keys
(47 / 583 / 889) were allowed but never listed. `shared/test/i18n.js` now requires every
extra key to be in a per-catalog allowlist, `shared/test/i18n-extra-keys.json`, seeded
from today's catalogs (zh-TW's 47 included). A key outside the allowlist fails
(`<locale> has no unlisted extra keys`), and a catalog with no allowlist entry allows no
extra at all. The test also asserts the guard is not vacuous.

## Exits

- `node shared/test/i18n.js` -> 0 (`i18n: language selection, fallback, interpolation and 3185 catalog entries passed`)
- Mutant: one unlisted key added to `shared/lang/zh-TW.js` -> 1 (`zh-TW has no unlisted extra keys`, actual `['A mutant key nobody listed']`); the catalog was restored.

No push, no device, no build.

---

# Receipt: i18n extra-key cleanup (round 1/3)

- Worktree: `~/orca/tmp/t3-i18n-cleanup`
- Branch: `t3-i18n-cleanup`, base `962b448f`; `78653adf` (the reviewed allowlist commit) is cherry-picked as `ff0c8a37`
- head: `688b7925` before this receipt (this receipt is the commit after it)
- Files: `shared/lang/zh-TW.js`, `shared/lang/pt-BR.js`, `shared/lang/he.js`, `shared/test/i18n-extra-keys.json`, this receipt.

## What was removed

Every allowlisted extra key was searched as an exact string in all tracked sources
(excluding the catalogs and the allowlist itself). For keys with no hit, each
placeholder boundary was checked for dynamic construction (`${…}`, `' +`, `+ '`)
with at least 12 fixed characters adjacent. Near-miss fragments were read in context:

| Candidate | Fragment found | Verdict |
|---|---|---|
| `AirPlay from {device}` | `Using AirPlay from Control Center` (Pages.swift) | different sentence, no reference |
| `Then add {computer} below.` | `Then add {computer} under Biometric unlock on this computer.` | stale wording |
| `Whoever can sign in on {computer} with Windows Hello, its PIN or Touch ID …` | same sentence without `its PIN` | stale wording |
| `{name} is playing on this computer` | `What is playing on this computer, with play, pause and skip.` | different sentence |
| `Add a phone`, `Ask the phone when the lock screen opens`, `Receive AirPlay` | CHANGELOG release notes only | not source |

Removed from the catalogs and the allowlist: **11 zh-TW** (47 -> 36), **78 pt-BR**
(583 -> 505), **114 he** (889 -> 775). The 775 Hebrew extras that remain include the
live-but-not-in-`en.js` keys; none of them was touched. Most removed keys are retired
Windows and Linux strings (AppImage, `TwinDesk Setup (x64 or ARM)`, WASAPI, uinput,
polkit, Wayland, Windows Hello variants). After the edit the allowlist equals each
catalog's extras exactly (asserted by the cleanup script).

## Exits

- `node shared/test/i18n.js` -> 0 (`i18n: language selection, fallback, interpolation and 3185 catalog entries passed`)
- The other i18n suites named in `docs/i18n.md` -> 0 each: `lang-pick`, `i18n-callaudio`, `i18n-mac`, `i18n-mac-features`, `i18n-mac-general`, `i18n-mac-shell`, `i18n-player-owners`, `i18n-phone-errors`, `i18n-hud`, `i18n-callpop-owner`, `i18n-update-notifications`, `traymenu`, `packaging`, `android-i18n`, `ios-i18n`, `web-i18n`, and the four Electron window suites (`i18n-mac-window`, `i18n-player-window`, `i18n-hud-window`, `i18n-callpop-window`, run with another worktree's Electron because this one has no `mac/node_modules`).
- Mutant: one unlisted key added to `shared/lang/zh-TW.js` -> 1 (`zh-TW has no unlisted extra keys`); the catalog was restored.
- Note: the guard is one-directional. A stale allowlist entry whose key is still in the catalog is not caught (mutant exit 0); the equality is asserted here by the cleanup script only.

No push, no device, no build.

---

# Receipt: Wi-Fi Direct group-loss listener (SubQ writer, round 1/3)

- Worktree: `~/orca/tmp/t3-wfd-listener`
- Branch: `t3-wfd-listener`, from `962b448f`
- Fix commit: `7aa11433bcc1e0f91865ef84d259fab7dc9ad02f`
- Files: `android/app/src/main/java/com/twindesk/android/Netlink.kt`,
  `android/app/src/test/java/com/twindesk/android/NetlinkGroupLostTest.kt` (new), `docs/tests.md`
- Read-only: no push, no device, no signing, no build candidate. The compile slot was taken for the
  Gradle test run and released after it.

## What was added

- `Direct.watch()` / `Direct.unwatch()`: a `BroadcastReceiver` for
  `WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION`, registered once a group is up (after `host()`
  or `join()` succeeds) and unregistered by `stop()`, `down()` or the first loss. A gone group is
  read from `EXTRA_WIFI_P2P_INFO.groupFormed`, else `EXTRA_NETWORK_INFO.isConnected`; a formed group
  reports nothing.
- `Netlink.groupLost()`: from `hosting`/`joined` only, cancels the linger and deadline, returns the
  state to `idle`, and for an outstanding need (own or the peer's) re-runs `ensure()` on `core.bg`
  once that need is still there and a plan exists. This is the same path a first `net.need` takes,
  so a still-needed link starts again instead of staying stuck with no group.
- `docs/tests.md`: a Wi-Fi Direct group loss coverage row.

## Exits

| Command (from `android/`) | Exit | Result |
|---|---|---|
| `./gradlew :app:testFullDebugUnitTest --tests '*NetlinkGroupLostTest' --offline` | 0 | BUILD SUCCESSFUL, 4 tests passed |
| `./gradlew :app:testFullDebugUnitTest --tests '*NetlinkGroupLostTest' --tests '*LinkReconnectTest' --tests '*LanTest' --offline` | 0 | BUILD SUCCESSFUL, relevant suite passed |

The test is Robolectric (`@Config(sdk = [34])`), the same runner the module uses for `LinkReconnectTest`
and `LanTest`. It drives the real broadcast through `Context.sendBroadcast`: a gone group resets a
`hosting` netlink to `idle` and the queued ensure reaches `asking`; a formed group reports nothing; one
loss is reported per group and none after `unwatch()`; a loss with nothing needed queues no restart.

---

# Integration receipt: SubQ writer (round 1/3, integrated candidate 8d)

- worktree: `~/orca/tmp/t3-integrated-candidate-8d`
- branch: `t3-integrated-candidate-8d`, base `d410be30` (M8d-mini head)
- head: `1e245910` before this receipt (this receipt is the commit after it)
- direction: one Grok-reviewed lane, `t3-port-recvlink` `0c572e05` (PASS). No push, no upstream, no install, no device.

## Merge table

| # | Lane | Lane SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-port-recvlink` | `0c572e05` (tip `c2752580` is receipt-only) | `1e245910` | none; `UPSTREAMS.md` and `docs/tests.md` auto-merged |

Only the lane's seven files carried: `UPSTREAMS.md`, `docs/tests.md`, `shared/drop-host.js`, `shared/web/webhub.js`, and the tests `shared/test/drop.js`, `shared/test/drop-async.js`, `shared/test/web-upload.js`. The lane's receipt commit `c2752580` was not merged, per brief. `0c572e05` is an ancestor of HEAD (`git merge-base --is-ancestor` -> 0).

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| foldershare-links | `node shared/test/foldershare-links.js` | 0 (`foldershare-links: ok`) |
| foldershare-folders | `node shared/test/foldershare-folders.js` | 0 |
| foldershare-multiple | `node shared/test/foldershare-multiple.js` | 0 |
| foldershare-quiet | `node shared/test/foldershare-quiet.js` | 0 |
| foldermenu | `node shared/test/foldermenu.js` | 0 |
| folder-sync | `node shared/test/folder-sync.js` | 0 |
| drop | `node shared/test/drop.js` | 0 (9 tests, 9 pass, 0 fail) |
| drop-async (received filenames) | `node shared/test/drop-async.js` | 0 (`drop-async: ok`) |
| drop-routes | `node shared/test/drop-routes.js` | 0 |
| filedrop-mesh | `node shared/test/filedrop-mesh.js` | 0 |
| received-names | `node shared/test/received-names.js` | 0 (`received-names: ok`) |
| web-upload | `node shared/test/web-upload.js` | 0 (`web-upload: ok`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

`NODE_PATH` pointed at the coordinator checkout's `node_modules` (`ws`); nothing was installed in this worktree.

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

# Receipt: en.js backfill of source-referenced Hebrew catalog keys (round 1/3)

- Worktree: `~/orca/tmp/t3-enjs-backfill`
- Branch: `t3-enjs-backfill`, base `962b448f`
- Files: the eight shared catalogs that needed entries (`shared/lang/en.js`, `zh-CN`, `zh-TW`, `ru`, `tr`, `pt-BR`, `de`, `es`), this receipt. `he.js` unchanged.

## What changed

The follow-up to the `t3-shared-reverse` review: `he.js` carried 889 keys that `en.js` did not, and if `en.js` becomes the key source those live translations would be lost. `en.js` gains **708** entries whose English text is the key itself; no existing entry was removed or changed in any catalog.

For every added key every catalog must hold a non-empty value (`shared/test/i18n.js`), so the same 708 keys were added with the English text as the value (the convention in `TRANSLATIONS.md` "Adding a string") to the five catalogs that mirror `en.js` exactly (`zh-CN`, `ru`, `tr`, `de`, `es`), and to `zh-TW` (+676) and `pt-BR` (+281) where they had no translation yet; their existing translations were kept. `he.js` already had all 708.

## How the 708 were chosen

889 `he.js` keys absent from `en.js`, narrowed to those quoted in app source (excluding catalogs, `node_modules`, builds, docs and the vendored noVNC tree), then to those that reach a translation call (`t`/`tr`/`trCount`/`data-i18n`/`aria-label`/`placeholder`) or a verified indirect one (`t(m.label)` in `shared/ui-modules.js`; `t(C.text(entry.desc))` in `shared/ui-deck.js`; `tr(def.desc)` in `mac/ui-start.js`). Skipped:

- 46 keys used only by debug tooling (`shared/ui-debug.js`, `tools/twindesk-mcp/server.js`, `shared/debuglocal.js`).
- 5 keys used only in tests.
- 2 quoted literals that are never translated: the Android TV heading `Phones` (set as plain text) and a starter-layout tile label `Run`.
- `Find`, which occurs as a translated string only in the Debug page's search box (the other `Find` hits are noVNC key tables and a tile-factory argument).

A key passes only as the first argument of the call: a fragment interpolated beside a `t()` call (`' and battery'`) was checked and is itself passed to `t()`, so it stayed.

## Exits (read from the logs)

| Check | Exit |
|---|---|
| `node shared/test/i18n.js` | 0 (`3893 catalog entries passed`) |
| `lang-pick`, `i18n-callaudio`, `i18n-mac`, `i18n-mac-features`, `i18n-mac-general`, `i18n-mac-shell`, `i18n-player-owners`, `i18n-phone-errors`, `i18n-hud`, `i18n-callpop-owner`, `i18n-update-notifications`, `traymenu`, `packaging`, `android-i18n`, `ios-i18n`, `web-i18n` | 0 each |
| `node --check` on all nine catalogs | 0 |

The four Electron window suites (`i18n-mac-window`, `i18n-player-window`, `i18n-hud-window`, `i18n-callpop-window`) were not run: `mac/node_modules` is absent in this worktree and this lane installs nothing.

## Unresolved

None. No push, no device, no build.

---

# Receipt — SubQ writer docs, round 1/3: headless install contract row

- Worktree: `~/orca/tmp/t3-docs-headless`
- Branch: `t3-docs-headless`, base `9db270e0`
- Changed: `docs/tests.md` (one row added at the end of Existing coverage), this receipt. No other file. No push.

## Read

Lane `t3-headless-contract` `811f3ec9`: `shared/test/iossign-headless.js` in full (101 lines), its commit message, and its receipt entry with the six per-case mutants. The row was written from the fixture source, not from the lane's receipt.

## Row

**iPhone headless install contract** (added, `new`): the real argv gate and `installFromCommand` run in child processes with a stand-in developer and a null renewer. The exact UDID `00008110-0002285C02BA801E` with an absolute `--user-data` exits 0 and prints a receipt for it; the developer gets `renewer: null` and two IPAs; the install gets `force: true`, `keepNewerInstalled: false`, `requireNewer: false`, `minExpiry: 0` and `renewWithin: 3 days`. A malformed UDID and a relative `--user-data` exit 1 with their messages and write no install. `mac/ios-developer-sign.js.create({renewer: null})` has no `accountStatus` or `watchAccount`.

The suite is not in this base; the row describes it for the candidate that merges the lane.

## Run

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `entries: AGENTS.md, CLAUDE.md` then `scope: docs - 26 files, 26 reachable, 0 not` (exit 0).

---

# Implementation receipt: bundle-id parity pin (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-bundle-pin`
- branch: `t3-bundle-pin`, base `962b448f`
- head before this change: `962b448f`
- change: one new test file, `mac/test/fork-bundle-ids.js`, and this receipt. No product file changed, per the brief; `docs/tests.md` is not updated for the same reason. No push, no device.

## What is pinned

| Surface | Source read | Id |
|---|---|---|
| Mac app | `mac/build-app.sh` (`--app-bundle-id`) | `io.github.alexfoxtm.twindesk` |
| Mac helper | `mac/build-app.sh` (`--helper-bundle-id`) | `io.github.alexfoxtm.twindesk.helper` |
| Mac Share extension | `mac/build-app.sh` plist | `io.github.alexfoxtm.twindesk.share` |
| Mac Camera system extension | `mac/build-app.sh` plist | `io.github.alexfoxtm.twindesk.camera` |
| Mac codesign Identifier | every `codesign … -i` in `mac/build-app.sh` (3) | `io.github.alexfoxtm.twindesk` |
| Mac native helper | `mac-helper/Sources/macshare-helper/Info.plist` | `io.github.alexfoxtm.twindesk.native-helper` |
| Mac calls helper | `mac-helper/Sources/macshare-calls/Info.plist` | `io.github.alexfoxtm.twindesk.calls` |
| Android phone | `android/app/build.gradle.kts` · `shortcuts.xml` · `mac/phone-bridge.js` | `io.github.alexfoxtm.twindesk.android` |
| Android TV | `android-tv/app/build.gradle.kts` | `com.twindesk.tv` (see below) |
| iOS app | `ios/project.yml` · `ios/build.sh` | `io.github.alexfoxtm.twindesk.ios` |
| iOS Broadcast | `ios/project.yml` · `ios/build.sh` | `io.github.alexfoxtm.twindesk.ios.broadcast` |
| iOS Share | `ios/project.yml` · `ios/build.sh` | `io.github.alexfoxtm.twindesk.ios.share` |
| Web origins | `web/app.js` (IPA cache, release API, downloads, About) · `web/index.html` | `github.com/alexfoxtm/TwinDesk` |

Upstream ids the scan refuses: `org.macshare.mac*`, `com.twindesk.android*`, `com.twindesk.ios*`, `com.github.Electron`.

## Where the tree differs from the brief

- **Android TV is `com.twindesk.tv`, not `io.github.alexfoxtm.twindesk.*`.** It was introduced in the fork under that id and has no upstream app. The test pins it exactly and keeps it off the phone's id; moving it under the fork namespace is a product change the owner decides.
- **`shared/web/webpush.js` VAPID `SUBJECT` is `https://github.com/InukaAsith/TwinDesk`.** It is a push-service contact, not an origin; left unchanged and outside this test.
- **`web/app.js`'s licence row links upstream's LICENSE** (`InukaAsith/TwinDesk/blob/main/LICENSE`). GPL attribution; it is the only upstream link the web scan allows.

## Test results (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| green | `node mac/test/fork-bundle-ids.js` | 0 (`fork-bundle-ids: ok`) |
| syntax | `node --check mac/test/fork-bundle-ids.js` | 0 |
| mutant: `android/app/build.gradle.kts` `applicationId` → `org.macshare.mac.android` | `TWINDESK_ROOT=<mutated copy of the scanned files> node mac/test/fork-bundle-ids.js` | 1 (`Android phone: org.macshare.mac.android is not under io.github.alexfoxtm.twindesk`) |

## Unresolved

None for the pin. The TV id and the two web upstream references above wait on the owner.

---

# Receipt — SubQ writer docs micro-fix, round 1/3: screen-sharing row

- Worktree: `~/orca/tmp/t3-screen-row`
- Branch: `t3-screen-row`, base `962b448f`
- Changed: `docs/permissions.md` (the screen-sharing row), this receipt. No other file.

## Read

- `mac/stream.js` at the base. `restart()` (`:335`) returns on `!this.getSettings().sharing.on`: the sharing switch checks only the feature switch. `_source()` (`:218`) throws `Screen Recording permission required` when `systemPreferences.getMediaAccessStatus('screen') !== 'granted'`, and `_source()` runs at capture start (`:67`, `:379`). So the OS permission is enforced when capture starts, not at the toggle.

## Row

**Screen, input, files, clipboard, notifications** (updated, in the resource table): the Allowed cell now adds that, for a screen, the OS permission is checked at capture start, not when the switch is turned on (`mac/stream.js`). The switch, pairing and capability text are unchanged.

## Run

`python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .`

Summary line: `scope: docs - 26 files, 26 reachable, 0 not`

No push, no build, no install, no device.


---

# Receipt: SubQ writer fix, round 2/3 — TurnThread.start() race on Node 22

- Worktree: `~/orca/tmp/t3-turn-race-fix`, branch `t3-turn-race-fix`, base `9db270e0` (`build: bump fork build counter to 172`).
- Date: 2026-12-14. No push, no devices.
- Source diagnosis: `~/orca/tmp/t3-tailnet-flake/tailnet-node22-diagnosis.md` (lane `t3-tailnet-flake`, `9350588b`).

## Root cause

`shared/turn.js` `TurnThread.start()` called `w.unref()` synchronously, before the worker's
readiness message. A caller whose only pending work is `await turn.start()` (the synthetic
`EmbeddedMedia` in two `mac/test/embedded-tailnet.test.js` tests) has no ref'ed handle left,
so the event loop drains and the promise never settles. Node 22's test runner cancels the
pending tests on `beforeExit` (`cancelledByParent`); Node 26's runner added a keep-alive
interval that masks the race.

## Fix

Move `w.unref()` out of the synchronous setup and into the `message` handler before
`resolve()`, and also into the `error` and `exit` handlers. The worker now stays ref'ed
until it answers (so `start()` always settles), and is unref'ed once the relay is up or
gone, preserving "never keeps the app from quitting".

Only `shared/turn.js` changed. The test is unchanged: it correctly caught the bug.

## Test results (exit code read from the log)

Runtime: Node 22.24.0 from `~/orca/tmp/node-22.24.0/bin/node` (the pinned `.node-version`);
Node 26.15.0 is the host `node`. `ws` came from
`NODE_PATH=/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa/node_modules`
(no install in this worktree).

Command: `node --test mac/test/embedded-tailnet.test.js` from the worktree root.

| Tree | Node 22.24.0 | Node 26.15.0 |
|---|---|---|
| Pre-fix (base tree; the mutant is this tree reverted) | exit 1 — 4 pass, 2 cancelled | not run |
| Fixed | exit 0 — 6 pass, 0 fail, 0 cancelled | exit 0 — 6 pass, 0 fail, 0 cancelled |

The two cancelled tests were `:350` ("iOS screen relay requires the exact viewer…") and
`:382` ("interactive iOS viewer binds Direct input…").

## Gap 2: virtual display config round-trip (SubQ writer, round 1/3)

Audit `t3-port-cover-old`. Port `66aa8bd8` gave each added virtual display a `configId` so a
resize names the row it was drawn for, not whatever now sits in that slot.

- `mac/displays.js:521-528` — `extraConfigs` (a WeakMap keyed by the settings object) and
  `extraConfig(slot, id)`.
- `mac/mesh/ui-display.js:184-199` — `drawVirtuals` passes `v.configId` to `api.resizeVirtual`.
- `mac/mesh/ipc.js:449-459` — `resizeVirtual` looks the config up by slot **and** id, validates
  the size, replaces that entry, and applies.

No test in the tree referenced `configId` before this change.

### Test

`mac/test/displays-config-id.js`, `node --test mac/test/displays-config-id.js`. It uses a fake
`screen`, a fake helper and the real `Displays` plus the real `setupIpc` actions; no display is
created.

1. `extrasView()` registers one id per settings object; it is stable across repeated views.
   `extraConfig` finds that object, and nothing for another slot, an unregistered id, a string,
   or `undefined`.
2. `resizeVirtual` with that id resizes the entry. The resized entry is a new object, so the old
   id stops resolving and a second resize with the stale id changes nothing. An out-of-range size
   is refused. The fresh id resizes.

### Exits

- Green: `node --test mac/test/displays-config-id.js` → exit 0, 2 pass, 0 fail.
- Mutant 1 (`extraConfig` ignores the id: `find((v) => v.slot === slot)`) → exit 1, both tests fail.
- Mutant 2 (`resizeVirtual` ignores the id: `wantedExtras().find((x) => x.slot === o.slot)`) → exit 1,
  the resize test fails on "a stale row cannot resize the screen that took its place".

The source files were restored after each mutant (`git status` shows only the new test).

`docs/tests.md` is not updated; the brief limited this change to the test and this receipt.
No push, no device.
# Integration receipt: SubQ writer (round 1/3, integrated candidate 16)

- worktree: `~/orca/tmp/t3-integrated-candidate-16`
- branch: `t3-integrated-candidate-16`, base `eef91d92` (pushed main)
- head: `f7a0868c` before this receipt (this receipt is the commit after it)
- direction: one Grok-cleared docs lane, `t3-docs-crashpath` `906f9cde`. Docs + receipt only. No push, no upstream, no install, no device.

## Merge table

| # | Source | SHA | Merge commit | Conflicts / resolution |
|---|---|---|---|---|
| 1 | `t3-crashpath-test` | `34f2a25d` | this commit | none (auto-merged; the base is the candidate-13 head). `receipt.md` auto-resolved to the lane's 45-line receipt and dropped the prior stack, so the union is rebuilt by hand: this receipt, the crashpath receipt once, then the full candidate-13 stack. `shared/test/applog.js` auto-merged |

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules` (no install in this worktree).

| Check | Command | Exit |
|---|---|---|
| applog | `node shared/test/applog.js` | 0 (`applog: ok`) |
| watchdog | `node shared/test/watchdog.js` | 0 (`watchdog: ok`) |
| peer logs | `node shared/test/peerlogs.test.js` | 0 (`peerlogs: all passed`) |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

## Unresolved

None from this merge. The applog test now asserts the helper-process crash branch; `docs/tests.md` still has no applog or watchdog row (the lane receipt says so). The candidate-13 unresolved items are inherited in the stack below.

# Receipt: trackpad on the Remote touchpad, press then hover (SubQ writer FIX, round 2/3)

- worktree: `~/orca/tmp/t3-trackpad-fix2`
- branch: `t3-trackpad-fix2`, base `300ce5f9` (round 1)
- head: written in the commit message (this receipt is in the commit it describes)

## Review finding fixed

Grok (High): after a press-and-move on the pad, the next hover jumped the remote pointer by the
whole press travel. `pointerdown` stores the id in `fingers`, so the press `pointermove` takes the
touch path and never updates `hoverX`/`hoverY`; `lift` left them stale; `pointerleave` does not
fire while the press stays inside `#pad`; and the round-1 test never sent `pointerdown`.

## Change

- `android/app/src/main/assets/web/remote.js`: `hoverAt(e)` sets the hover point to the event's
  position for a `mouse` pointer, and `lift` calls it. The next hover after a press measures from
  where the press ended. A touch contact never moves the hover point (it stays on the touch path).
- `shared/test/remote-trackpad.js`: the missing case first: pointerdown → move → lift → hover
  moves by 10, not by the 110/50 press travel; plus a touch press between two hovers leaves the
  hover point alone.
- `docs/tests.md`: the Trackpad on the Remote touchpad row says both.

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| red before the fix | `node shared/test/remote-trackpad.js` | 1 (`the hover after a press resumes where the press ended`: actual `[0, 110, 50, true]`, expected `[0, 10, 0, true]`) |
| green, host Node 26.15.0 | `node shared/test/remote-trackpad.js` | 0 (`remote-trackpad: hover, wheel and touch passed`) |
| touchpad strip | `node shared/test/remote-scroll-strip.js` | 0 (2 pass, 0 fail) |
| phone remote pad | `node shared/test/phone-remote-pad.js` | 0 (`phone-remote-pad: passed`) |
| syntax | `node --check` on both changed JS files | 0 each |

## Mutant (applied alone, run, then reverted; exit 1)

| Mutant | Caught by |
|---|---|
| `hoverAt(e)` removed from `lift` | `the hover after a press resumes where the press ended` |

No push, no device, no build.

---

# Receipt: trackpad on the Remote touchpad (SubQ writer FIX, round 1/3)

- worktree: `~/orca/tmp/t3-trackpad-remote`
- branch: `t3-trackpad-remote`, base `eef91d92` (candidate 13)
- head: written in the commit message (this receipt is in the commit it describes)
- Fixes PT-2 (audit `t3-audit-ipad`): a trackpad gave no hover movement and no wheel scrolling on the Remote touchpad.

## Change

- `android/app/src/main/assets/web/remote.js`: a pointermove from a `mouse` pointer (the trackpad's hover) that is not a finger down moves the computer's pointer by its delta, 1:1 (the system already accelerates it), only with no button down; `pointerleave` forgets the last point. A `wheel` listener on the pad takes the event (`preventDefault`, `passive: false`) and feeds `scroll()`, the same path as the two-finger slide, so Reverse scrolling applies and the deltas stay pixels. The touch path is untouched: a finger still moves only while down, with the touch gain.
- `shared/test/remote-trackpad.js` (new): loads the real page in a vm with a stub DOM and dispatches faked pointer and wheel events.
- `docs/tests.md`: the Trackpad on the Remote touchpad row.

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| before the fix | `node shared/test/remote-trackpad.js` on the base `remote.js` | 1 (`a hover moves by its delta, unscaled`: actual `[]`) |
| green, host Node 26.15.0 | `node shared/test/remote-trackpad.js` | 0 (`remote-trackpad: hover, wheel and touch passed`) |
| green, pinned Node 22.24.0 | same, `~/orca/tmp/node-22.24.0/bin` first in PATH | 0 (same line) |
| touchpad strip | `node shared/test/remote-scroll-strip.js` | 0 (2 pass, 0 fail) |
| phone remote pad | `node shared/test/phone-remote-pad.js` | 0 (`phone-remote-pad: passed`) |
| syntax | `node --check` on both changed JS files | 0 each |

## Mutants (each applied alone, run, then reverted; all exit 1)

| Mutant | Caught by |
|---|---|
| the wheel listener removed | `the wheel is taken` |
| the hover block removed | `a hover moves by its delta, unscaled` |

No push, no device, no build.

# Fix receipt: SubQ writer (round 1/3, voice note rotation)

- worktree: `~/orca/tmp/t3-voicenote-rotate`, branch `t3-voicenote-rotate`, base `eef91d92`
  (candidate 13 integration).
- head: this commit (the receipt is committed with it).
- finding: F1 (High) of the fold audit, `FOLD-AUDIT-R1.md`: a recording voice note was deleted by a
  rotation or fold. A recreated `VoiceNoteActivity` finished at once, `onStop` skipped the send
  while `isChangingConfigurations`, and `onDestroy` then discarded and deleted the MediaStore
  entry. The manifest declared no `configChanges`.

## Fix

- `android/app/src/main/AndroidManifest.xml`: `.VoiceNoteActivity` declares
  `configChanges="orientation|screenSize|screenLayout|smallestScreenSize|density|keyboardHidden"`,
  so a rotation, a fold or a move between panels updates the activity in place: the dialog and the
  recorder keep running.
- `android/app/src/main/java/com/twindesk/android/VoiceNote.kt` `onDestroy`: a destroy that is a
  configuration change now keeps the note (`finishNote(send = isChangingConfigurations)`, sending
  as `onStop` does) instead of discarding it. An ordinary destroy still discards. The header
  comment says both.

## Test

`VoiceNoteTest.aConfigurationChangeMidRecordingKeepsTheNoteInsteadOfDeletingIt` records, adds a
marker, then calls Robolectric's `ActivityController.recreate()` (the configuration-change
recreate: sets `isChangingConfigurations`, pauses, stops, saves state, destroys, and creates the
new instance with that state). It asserts the audio entry is not deleted, is published, and that
the audio plus its marker text go to the computer in one batch. The existing tests still pass.

## Test results (exit read from the log)

Compile slot `~/orca/tmp/twindesk-compile-slot` taken and released around each run, by hand with
the `tools/build/local-build.sh` lock protocol (that script only builds APKs). From
`~/orca/tmp/t3-voicenote-rotate/android`:

| Check | Command | Exit |
|---|---|---|
| voice note tests (fix) | `./gradlew :app:testFullDebugUnitTest --tests '*VoiceNote*' --offline` | 0 (VoiceNoteTest: 3 tests, 0 failures, 0 errors) |
| rotation test (mutant: `onDestroy` back to `finishNote(send = false)`) | `./gradlew :app:testFullDebugUnitTest --tests '*VoiceNoteTest.aConfigurationChangeMidRecordingKeepsTheNoteInsteadOfDeletingIt' --offline` | 1 (`AssertionError` at `VoiceNoteTest.kt:244`: "the recorded note was deleted") |

Logs: `~/orca/tmp/voicenote-green.log` (the fixed tree, re-run after the mutant was restored) and
`~/orca/tmp/voicenote-mutant.log`. No push, no device, no APK build. `docs/tests.md` has no
voice-note row to correct.

# Receipt: media transport labels (SubQ writer fix, round 1/3)

- Worktree: `~/orca/tmp/t3-a11y-transport`
- Branch: `t3-a11y-transport`, base `eef91d92` (integrated candidate 13)
- Files: the iOS media transport views, the Android Deck media tile, the TV Sound volume buttons, one new source-check test, its `docs/tests.md` row, and this receipt. No push, no device, no build.

## Finding fixed

`t3-audit-a11y` P1-2: media transport controls are unlabeled on all three platforms.

| Platform | Site | What a screen reader gets now |
|---|---|---|
| iOS | `ios/TwinDesk/UI/HomeView.swift:388-393` | Previous · Pause/Play · Next track |
| iOS | `ios/TwinDesk/UI/Pages.swift:809-814` | Previous · Pause/Play · Next track |
| iOS | `ios/TwinDesk/UI/DeckView.swift:932-940` | Previous · Pause/Play · Next track (the same unlabeled class; the audit table omitted it) |
| Android | `android/app/src/main/java/com/twindesk/android/Deck.kt:987-989,1011-1013` | the clickable box's content description: Previous · Pause/Play · Next track |
| Android TV | `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt:374,376` | Volume down · Volume up |

The wording reuses strings already in the catalogs: iOS and Android already carry `Previous`, `Next track`, `Play` and `Pause`; the TV takes the phone app's `Volume down`/`Volume up`. `RoundButton` on `MediaPage.kt` already labeled its controls, so that page is unchanged.

## Test

`shared/test/a11y-transport-labels.js` reads the sources: each iOS transport Button must chain `.accessibilityLabel(tr(…))` (9 sites) and its play/pause label must name both states; the Android tile helper must put `contentDescription` on the clickable box and each of its three calls must pass a localized label; the TV button helper must keep its description and the two volume buttons must pass one.

## Exits (read from the log)

| Check | Exit |
|---|---|
| `node shared/test/a11y-transport-labels.js` | 0 (`a11y-transport-labels: ok`) |
| Mutant: iOS Next label removed | 1 (`HomeView.swift: the next transport button has no translated accessibility label`) |
| Mutant: Android `.semantics { contentDescription = label }` removed | 1 (`the transport box carries no content description`) |
| Mutant: TV `description?.let { contentDescription = it }` removed | 1 (`the TV button helper drops its description`) |
| Each mutant reverted, test again | 0 |
| `node shared/test/ios-i18n.js` | 0 (`1193 texts in 8 languages, placeholders checked`) |
| `node shared/test/android-i18n.js` | 0 (`1716 texts in 8 languages, placeholders and Android's labels checked`) |
| `node shared/test/pcnow.js` | 0 (`pcnow ok`) |
| `xcrun swiftc -parse` on the three iOS files | 0 |

Node is the host v26.15.0; the pin is 22.24.0 (`.node-version`) and these shared tests carry no pin guard. No Kotlin compile or device run: the change is static a11y props, and the audit's own method was a static read.

## Unresolved

- No VoiceOver/TalkBack run and no Kotlin build; the source check proves the names exist and are translated, not how they are announced.
- The Android Deck tile's small (non-big) form draws a play/pause glyph that is not a control; it stays decorative.

---

# Receipt: Mac guest sleep pause (SubQ writer FIX, round 1/3)

- Worktree: `~/orca/tmp/t3-guest-retry`, branch `t3-guest-retry`, base `eef91d92`.
- Finding R-2 (audit `t3-audit-reconnect`): the Mac guest retried forever at ≤3 s after the host
  reported it was asleep, in Direct (`mac/link.js`) and Mesh (`mac/mesh/link.js`).

## Fix

- `P.E.ASLEEP` in `_onError` now sets `asleep` with the message `Computer asleep` instead of
  `Closed (asleep)`.
- `_scheduleReconnect` returns while `asleep`: no timer is scheduled and `attempt` does not grow.
  The status is `stopped`, so the UI offers Connect instead of claiming it is reconnecting.
- `wake()` clears `asleep`, resets `attempt` to 0 and retries at once; `connect()` clears it too.
- Direct: the existing discovery `invite` handler calls `connect(true)`, which resumes.
- Mesh: `LinkManager.wake(id)` and `discovery.on('invite')` in `mac/mesh/main.js` resume the
  paused link when the host invites its former guests after waking.

## Test (exit read from the log)

New `mac/test/link-asleep.test.js` drives the production `_onError`/`_onClose` handlers with a
faked host state for both links: asleep stops retries and backoff growth, the wake invite retries
at once from the first delay, and a deliberate Disconnect is not resumed by an invite.

| Check | Command | Exit |
|---|---|---|
| Green | `node --test mac/test/link-asleep.test.js` | 0 (3 pass, 0 fail) |
| Mutant: asleep early return disabled in both links, then restored | `node --test mac/test/link-asleep.test.js` | 1 (3 fail) |
| Direct pairing regression | `node --test mac/test/direct-pairing.test.js` | 0 (5 pass) |
| Mesh tie-break regression | `node --test mac/mesh/test/mesh-tiebreak.test.js` | 0 (4 checks pass) |
| Mesh connect plan | `node --test mac/mesh/test/connect-plan.test.js` | 0 |
| Syntax | `node --check` on the five changed JS files | 0 |

Runtime: Node 22.24.0 from `~/orca/tmp/node-22.24.0/bin`; `ws` from the coordinator
worktree's `node_modules` via `NODE_PATH` (no install in this worktree).

Docs: `docs/tests.md` gained the "Mac guest sleep pause" row.

No push, no devices.
---

# Receipt: Deck media tile accessibility (SubQ writer fix, round 2/3)

- Worktree: `~/orca/tmp/t3-transport-tile`
- Branch: `t3-transport-tile`, base `e34a0583` (round-1 head)
- Files: `ios/TwinDesk/UI/DeckView.swift`, `shared/test/a11y-transport-labels.js`, its `docs/tests.md` row, and this receipt. No push, no device, no build.

## Finding fixed (Grok, High)

`DeckTile` applied `.accessibilityElement(children: .combine)` to every tile (`DeckView.swift:855`). The large media tile contains three working buttons, Previous, Play/Pause and Next track (`:933-939`), but the tile tap only sends `toggle` (`:799`). VoiceOver therefore got one control whose name promised Previous/Next skipping that activating it does not perform.

## Fix

`mediaBig` marks the widget media tile that is wider or taller than one cell. That tile now uses `children: .contain`, so each transport button stays its own accessible element, and it drops the `.isButton` trait, which belonged to the tile's toggle tap. Every other tile keeps `.combine` and its verified combined name. No visual or text change.

## Test

`shared/test/a11y-transport-labels.js` now reads the `DeckTile` source and requires `mediaBig` to test widget, media and the large size, and the element to be `children: mediaBig ? .contain : .combine`. The round-1 iOS, Android and TV label checks are unchanged.

## Exits (read from the log)

| Check | Exit |
|---|---|
| `node shared/test/a11y-transport-labels.js` (Node v22.24.0, the pin) | 0 (`a11y-transport-labels: ok`) |
| Mutant: `.accessibilityElement(children: .combine)` restored unconditionally | 1 (`the large media tile is combined into one VoiceOver control`) |
| Mutant reverted, test again | 0 |
| `xcrun swiftc -parse ios/TwinDesk/UI/DeckView.swift` | 0 |
| `xcrun swiftc -typecheck` on the conditional `children:` and trait expressions | 0 |

## Unresolved

- No VoiceOver run and no device; the static check proves the tile is no longer combined, not how VoiceOver groups it.
- Other widget tiles (mixer, agents, quota, build) still combine their children into one element; their inner controls have the same class of issue and were not in this finding.
---

# Receipt: SubQ writer fix, round 1/3 (web viewer reconnect)

- worktree: `~/orca/tmp/t3-viewer-reconnect`
- branch: `t3-viewer-reconnect`, base `eef91d92` (integrated candidate 13)
- head: this commit (the receipt is committed with it)
- scope: `web/app.js`, `shared/test/web-viewer-reconnect.js`, `docs/tests.md`, this receipt. No push, no device.

## Finding fixed

Reconnect audit R-3 (Medium), `web/app.js:566-577`: `sock.onclose` closed the screen viewer on
every ordinary reconnect. Only a USB-C cable move set `resumeScreen`, so a Wi-Fi blip or a
computer restart ended the picture and the person had to reopen the viewer.

## Fix

- The ordinary close branch now keeps a viewer overlay open, retires the old offer and repaints
  the bar; it sets the existing `resumeScreen` flag, which `welcome` already consumes by sending
  `screen.start` on the new socket. Other overlays still close.
- `dropCreds` closes the viewer: a removed or forgotten pairing has nothing left to reconnect to.
- Deliberate stops still close it: the viewer's Close, a 4002 disconnect, and `S.paused`.

## Tests (exit read from the log)

`node shared/test/web-viewer-reconnect.js` runs the real `web/app.js` definitions up to the
`start` marker in a VM with a faked DOM, socket and timers, drives flaps, and asserts retention,
re-offer and the deliberate closes.

| Tree | Exit | Where it failed |
|---|---|---|
| base `eef91d92`, before the fix | 1 | `an ordinary close keeps the viewer open` (actual null) |
| mutant: viewer kept but no `resumeScreen` | 1 | `the stream is asked for again on the new socket` (0 !== 1) |
| mutant: no `closeOverlay` in `dropCreds` | 1 | `a removed pairing closes the viewer` |
| fixed tree | 0 | `web-viewer-reconnect: the viewer survives an ordinary flap and closes on a deliberate stop` |

Also on the fixed tree: `node --check web/app.js` 0, `node shared/test/web-send.js` 0,
`node shared/test/web-i18n.js` 0, `node shared/test/web-fork-links.js` 0.

## Docs

`docs/tests.md` gains the Web viewer reconnect row. No other doc line described the old
behaviour.

## Unresolved

None. The USB-C move race (old socket closing before the new one is welcomed) is unchanged.

# Receipt: P2 ping push, round 1/3 (SubQ writer fix)

- Worktree: `~/orca/tmp/t3-perf-push`
- Branch: `t3-perf-push`, base `eef91d92` (candidate 13)
- Head: this commit (the receipt is committed with it)
- Finding: P2 of the performance audit (`PERF-AUDIT-172.md`): the 1 Hz whole-state push and page re-render while connected, on the main loop that times pointer work. No push, no device, no build.

## What changed

`mac/rtt-send.js` (new): `RttSend` sends `{id, client, phone, lane}` only when one of those numbers changed, and `reset()` after the window was not looking.

- `mac/main.js` and `mac/mesh/main.js`: both rtt sources (`server.on('rtt')`, `peer.on('rtt')`) now call `pushRtt(ctx)`, which sends that patch. They no longer call `pushState`, so nothing rebuilds `interfaces()`, the tray key or the state object, nothing is cloned over IPC, and no page renders.
- `mac/preload-control.js`, `mac/mesh/preload-control.js`: `onRtt` beside `onState`.
- `mac/control.js`: `UI.rttView(key, fn)` / `UI.paintRtt(state)`, the few texts that show a ping. Registered by the sidebar peer line, phone and computer tiles, the Overview link and device rows, the Direct/Share/Phone/Engines stats, and the Android/TV/PC/iPhone device cards. The full render still registers them, so a page rebuilt by a full state is covered again.
- `mac/test/pcs-rtt.js`: slices the named `paintPcsSub` function instead of a comment, and calls it.
- `docs/tests.md`: the coverage row and the benchmark command.

## Benchmark

`node mac/test/rtt-push-bench.js 10` (5 × 10 s per phase, median; state ~481 KB; the IPC clone is faked with `structuredClone`, the page render with its O(n) signatures, and the pointer wait is the real `shared/kvm-moves.js` sum with one move added at the start of each push).

| mode | full pushes/s | rtt patches/s | push p99 (ms) | pointer wait p50 / p99 / max (ms) |
|---|---|---|---|---|
| before | 1.00 | 0.00 | 1.21 | 1.22 / 1.40 / 1.40 |
| after | 0.00 | 1.00 | 0.01 | 0.08 / 0.16 / 0.16 |

The state is synthetic, so the absolute numbers are a proxy; the before/after difference is what it shows.

## Test results (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules` for the mesh socket suites.

| Check | Command | Exit |
|---|---|---|
| ping send and rtt wiring | `node --test mac/test/rtt-send.js` | 0 (2 tests) |
| pcs tile ping | `node --test mac/test/pcs-rtt.js` | 0 (1 test) |
| headless push | `node mac/test/pushstate-headless.js` | 0 |
| Direct and Mesh shells first run | `node shared/test/ui-mac-shell-first-run.js` | 0 (8 pass) |
| Mac features render | `node shared/test/i18n-mac-features.js` | 0 |
| General/About/Setup render | `node shared/test/i18n-mac-general.js` | 0 |
| window visibility | `node mac/test/control-visible.js` | 0 (4 pass) |
| page build order | `node mac/test/page-idle.js` | 0 (2 pass) |
| timer pacing | `node mac/test/wake-pace.js` | 0 (7 pass) |
| menu bar title | `node --test mac/test/menu-bar-title.test.js` | 0 |
| Mesh phone pages | `NODE_PATH=… node mac/mesh/test/phones.test.js` | 0 |
| Mesh auto-join | `NODE_PATH=… node mac/mesh/test/autojoin.test.js` | 0 |
| ping-push benchmark | `node mac/test/rtt-push-bench.js 10` | 0 |

## Unresolved

- The benchmark is synthetic and runs in Node, not on a device: no Electron or device profiling was done here.
- The tray's ping text (Mesh menu) still refreshes only when the menu is rebuilt, as before: the tray key never included rtt.
- The audit's P2 also named the O(n) page signatures; they stay in the full render, which no longer runs once a second.


# Receipt: P2 ping push, round 2/3 (SubQ writer fix)

- Worktree: `~/orca/tmp/t3-perf-push-2`
- Branch: `t3-perf-push-2`, base `17bb5d47` (round-1 head)
- Head: this commit (the receipt is committed with it)
- Round 1's benchmark claim (pointer wait p99 from 10 pushes) is superseded by the measured numbers below. No push, no device, no build.

## The three defects, fixed

1. **CI breakage.** `mac/test/win-visible.js` now tests the new contract: an rtt sends the numbers alone through `RttSend`, never `pushState`; nothing is rebuilt (no tray, screen, lock view or page state), no whole state is sent, and the `rtt` message reaches only a watched window. `mac/test/rtt-push-bench.js` moved to `mac/bench/rtt-push-bench.js`, so CI's `mac/test/*.js` glob no longer runs a benchmark as a test; `docs/tests.md` names the new path.
2. **Mesh still pushed the full state.** `mac/mesh/hub.js` no longer calls `_change()` for a server rtt; it emits one `rtt` event `{deviceId, rttMs}` and refreshes the routes. `mac/mesh/link.js`'s PONG updates the ping and emits `rtt` without `_changed()`; `mac/mesh/links.js` carries it up, and `mac/mesh/main.js` sends it with `pushRtt`. The event covers every device, not only the selected one, so the Overview rows keep their numbers.
3. **Broken Mesh Phone subtitle.** `mac/ui-phone.js`'s ping patch reads `st.phone.connected` (not `st.client`, which may be a computer) and shows the USB cable again.

## Benchmark

`node mac/bench/rtt-push-bench.js 10` (5 × 10 s per phase, median; state ~481 KB). The main-loop lag is Node's own event-loop histogram at 2 ms resolution, at least 3737 samples per run; the push work is timed directly (n = 10 pushes per run).

| mode | full pushes/s | rtt patches/s | push work p50 / max (ms) | loop lag p50 / p99 / max (ms) |
|---|---|---|---|---|
| before | 1.00 | 0.00 | 1.069 / 1.739 | 2.53 / 3.40 / 8.37 |
| after | 0.00 | 1.00 | 0.005 / 0.011 | 2.53 / 3.39 / 8.65 |

Honest reading: the synchronous stall one push adds to the loop fell about 200× (1.069 → 0.005 ms median). The overall loop-lag percentiles did not move, because the harness baseline (2.53 ms p50) is larger than one 1 ms push per second; this does not claim a loop-lag improvement. The state is synthetic, the IPC clone is faked with `structuredClone`, and the page render is faked with its O(n) signatures.

## Test results (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules`.

| Check | Command | Exit |
|---|---|---|
| window visibility and rtt path | `node mac/test/win-visible.js` | 0 (6 tests) |
| Mesh ping path | `node mac/mesh/test/rtt-push.test.js` | 0 |
| phone line and i18n render | `node shared/test/i18n-mac-features.js` | 0 |
| ping send and Direct wiring | `node --test mac/test/rtt-send.js` | 0 |
| pcs tile ping | `node --test mac/test/pcs-rtt.js` | 0 |
| headless push | `node mac/test/pushstate-headless.js` | 0 |
| Mesh phone pages | `NODE_PATH=… node mac/mesh/test/phones.test.js` | 0 |
| Mesh auto-join | `NODE_PATH=… node mac/mesh/test/autojoin.test.js` | 0 |
| Direct and Mesh shells first run | `node shared/test/ui-mac-shell-first-run.js` | 0 |
| window visibility | `node mac/test/control-visible.js` | 0 |
| page build order | `node mac/test/page-idle.js` | 0 |
| timer pacing | `node mac/test/wake-pace.js` | 0 |
| menu bar title | `node --test mac/test/menu-bar-title.test.js` | 0 |
| CI-equivalent glob: `for f in mac/test/*.js` with test.yml's exclusions | 75 files | 0 |
| full `mac/mesh/test/*.js` | 40 files | 38 pass; `pooled.test.js` and `mesh-5.test.js` fail on `Cannot find module 'electron'`, the same at base `17bb5d47` |
| ping-push benchmark | `node mac/bench/rtt-push-bench.js 10` | 0 |

Both regression tests were run against the base first: `rtt-push.test.js` failed on `a pong is not a state change` and the phone assertion failed on the USB cable, then passed with the fix.

## Unresolved

- The benchmark is synthetic and runs in Node, not on a device: no Electron or device profiling was done here.
- The two mesh suites that need `electron` stay unrun in a plain node shell, as before this change.
- The tray's ping text (Mesh menu) still refreshes only when the menu is rebuilt, as before.
- Worktree: `~/orca/tmp/t3-turn-race-fix`, branch `t3-turn-race-fix`, base `9db270e0` (`build: bump fork build counter to 172`).
- Date: 2026-12-14. No push, no devices.
- Source diagnosis: `~/orca/tmp/t3-tailnet-flake/tailnet-node22-diagnosis.md` (lane `t3-tailnet-flake`, `9350588b`).

## Root cause

`shared/turn.js` `TurnThread.start()` called `w.unref()` synchronously, before the worker's
readiness message. A caller whose only pending work is `await turn.start()` (the synthetic
`EmbeddedMedia` in two `mac/test/embedded-tailnet.test.js` tests) has no ref'ed handle left,
so the event loop drains and the promise never settles. Node 22's test runner cancels the
pending tests on `beforeExit` (`cancelledByParent`); Node 26's runner added a keep-alive
interval that masks the race.

## Fix

Move `w.unref()` out of the synchronous setup and into the `message` handler before
`resolve()`, and also into the `error` and `exit` handlers. The worker now stays ref'ed
until it answers (so `start()` always settles), and is unref'ed once the relay is up or
gone, preserving "never keeps the app from quitting".

Only `shared/turn.js` changed. The test is unchanged: it correctly caught the bug.

## Test results (exit code read from the log)

Runtime: Node 22.24.0 from `~/orca/tmp/node-22.24.0/bin/node` (the pinned `.node-version`);
Node 26.15.0 is the host `node`. `ws` came from
`NODE_PATH=/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa/node_modules`
(no install in this worktree).

Command: `node --test mac/test/embedded-tailnet.test.js` from the worktree root.

| Tree | Node 22.24.0 | Node 26.15.0 |
|---|---|---|
| Pre-fix (base tree; the mutant is this tree reverted) | exit 1 — 4 pass, 2 cancelled | not run |
| Fixed | exit 0 — 6 pass, 0 fail, 0 cancelled | exit 0 — 6 pass, 0 fail, 0 cancelled |

The two cancelled tests were `:350` ("iOS screen relay requires the exact viewer…") and
`:382` ("interactive iOS viewer binds Direct input…").

---

# Receipt: SubQ writer fix, round 1/3 — foldable cover display ignored

- Worktree: `~/orca/tmp/t3-cover-display`, branch `t3-cover-display`, base `eef91d92` (candidate 13).
- Date: 2026-12-14. No push, no install, no device, no Gradle build (only the unit test task).

## Finding F2

Mirror, peer screen and shared pointer always read `Display.DEFAULT_DISPLAY` (the inner panel),
never the cover display, and the display listeners ignored id 1
(`Mirror.kt:234-236`, `PeerScreen.kt:803-805`, `PointerDisplay.kt:37-51`, `Pointer.kt:96-113`).

## Fix

`PointerDisplay.kt` now owns the choice. `activeDisplayId` takes each display's id and whether
Android reports it on (`Display.STATE_ON`): the default display wins while it is on, another
display counts only when the default is off (folded, the cover display is on and the inner one
off), and the default is the fallback when nothing says it is on or the list is empty. Displays
the app made itself (`FLAG_PRIVATE`, the mirror's and peer screen's virtual displays) never
count. `activeDisplay(DisplayManager)` applies it to the real list.

- `Mirror.kt` and `PeerScreen.kt`: `screen()` reads the active display's real metrics, and the
  listener accepts a change for the active id or the default id (`displayChangeMatters`), so the
  fold's id 1 event re-encodes while an unrelated virtual display's does not.
- `Pointer.kt` / `PointerDisplay.kt`: `PointerScreen` carries `on`, and `pointerDisplay` follows
  the panel in use (DeX's presentation monitor still wins in DeX mode). The pointer's display
  listener already refreshed on every id, so it now moves the arrow to the cover display.

## Test results (exit code read from the log)

From `android/`: `./gradlew :app:testFullDebugUnitTest --tests '*PointerDisplayTest' --tests '*PointerTest' --offline`.

| Tree | Result |
|---|---|
| Mutant (`activeDisplayId` reverted to the old default-only rule) | exit 1 — 9 tests, 3 failed (`thePanelInUseIsTheOneAndroidReportsOnAndTheDefaultIsTheFallback`, `thePointerFollowsTheCoverDisplayWhenTheInnerPanelIsOff`, `theCoverDisplayIsUsedFromTheRealDisplayList`) |
| Fixed | exit 0 — `BUILD SUCCESSFUL`; PointerDisplayTest 9 tests 0 failures, PointerTest 11 tests 0 failures |

The fake displays come from `PointerScreen`/`ScreenState` values and from
`ShadowDisplayManager` + `ShadowDisplay.setState`: cover (id 1) on with the inner panel off
selects the cover; both off falls back to the default; the inner panel on wins over an external
one.

## Docs

`docs/tests.md`: new coverage row "Foldable display in use", and the foldable Closed pose now
says mirroring and the shared pointer use the cover display. `PointerDisplay.kt`'s header comment
was updated for the same behaviour.


# Receipt: KB-2 soft-keyboard Unicode (SubQ writer FIX, round 1/3)
## KB-2: soft-keyboard characters outside US ASCII

Finding: `ipad-audit-172.md` KB-2 (audit source `8bc38b07`; iPad Pro 13-inch M5, iPadOS 27.3).
`ios/TwinDesk/Core/Screen.swift` `Keys.forChar` returned nil for every non-ASCII character and
`typeText` silently dropped it, so Cyrillic, Hebrew, CJK and accented Latin typed on the iPad soft
keyboard never reached the Mac. No test covered `forChar`.

## Fix

- `ios/TwinDesk/Core/SoftKeys.swift` (new, pure): `SoftKeys.forChar` is the old US-key mapping;
  `SoftKeys.events(_:)` returns a US key event where a key types the character, and otherwise
  batches the characters as text (at most 64 UTF-16 units per message). Control characters with
  no key are still dropped.
- `ios/TwinDesk/Core/Screen.swift`: `typeText` sends `SoftKeys.events`. A text batch goes through
  the new `text(_:)`, which has the same guards as a key-down (keyboard open for this picture and
  grant, same session/inputEpoch, `_embeddedOffer`), so it is accepted for that viewer only.
- `shared/protocol.js`: `in.text` `{text}`.
- `mac/input.js`: `in.text` is an input type; it validates a non-empty string of at most 64
  UTF-16 units and injects `{t: 'in.text', text}`.
- `mac/mesh/streams.js`: text needs the same keyboard owner/grant as `in.kd`, and can claim one
  where an untagged key-down can. It keeps no held-key state.
- `mac-helper/Sources/macshare-helper/Inject.swift`: `in.text` calls the existing `type(_:)`,
  which posts each character as a unicode keyboard event (`keyboardSetUnicodeString`), so the
  Mac types the character whatever its layout. That is the Mac-side receiver for the same
  characters; it was already used by the KVM text path, with no `in.*` route to it.
  `mac/viewer-keys.js` only forwards `KeyboardEvent.code` from a Mac viewer window's hardware
  keys, so it has no text to carry.
- `ios/TwinDesk/Core/EmbeddedScreen.swift`: forwards `in.text` under the same viewer, offer,
  session and epoch checks.
- `docs/screen-mesh.md`, `docs/tests.md`: the keyboard paragraph and a coverage row.

## Tests and exits

| Command (from the worktree root) | Exit | Result |
|---|---|---|
| `swiftc -o /tmp/soft-keys ios/TwinDesk/Core/SoftKeys.swift ios/test/soft-keys.swift && /tmp/soft-keys` | 0 | `soft-keys: ok` |
| `node mac/test/input-text.js` | 0 | `mac text input ok` |
| `node mac/test/input-mods.js` (existing) | 0 | `mac mods input ok` |
| `swiftc ios/TwinDesk/Core/Proto.swift ios/TwinDesk/Core/EmbeddedScreen.swift ios/test/embedded-screen.swift -o /tmp/embedded-screen && /tmp/embedded-screen` | 0 | `embedded-screen: ok` |
| `NODE_PATH=<mac node_modules> node mac/mesh/test/streams.test.js` | 0 | 40 passed, 0 failed |
| `swiftc -parse mac-helper/Sources/macshare-helper/Inject.swift` | 0 | parse only; the helper was not built |

The iPad policy test covers ASCII staying on the key path, and Привет, 中文, 日本語, é, ñ, 한국어,
😀 and a combining é surviving as text, mixed order with keys, the 64-unit batching joining back,
and a control character dropped. The Mac test covers those characters reaching the helper
unchanged (plus Hebrew), the Ctrl/Cmd swap not touching text, junk/empty/over-long text dropped,
and exactly 64 units accepted. The Mesh test covers text dropped before a keyboard owner, text
typed for the granted viewer, and the embedded viewer's `in.text` allowance.

## Mutants (both reverted)

- `SoftKeys.events` drops non-ASCII again: `soft-keys` exits 1 with 11 failures (Cyrillic, CJK,
  accented, emoji, mixed, batching).
- `mac/input.js` returns before injecting `in.text`: `node mac/test/input-text.js` exits 1 with
  `AssertionError` (actual `[]`, expected the six texts).

## Not done

No push, no device, no simulator, no helper link. The UIKit wiring of `typeText`/`text(_:)` was
not compiled here (the full iOS app build was out of scope); `SoftKeys` and the Mac input path are
tested, and `Inject.swift` parses.
`EmbeddedMedia` in two `mac/test/embedded-tailnet.test.js` tests) has no ref'ed handle left,
so the event loop drains and the promise never settles. Node 22's test runner cancels the
pending tests on `beforeExit` (`cancelledByParent`); Node 26's runner added a keep-alive
interval that masks the race.

## Fix

Move `w.unref()` out of the synchronous setup and into the `message` handler before
`resolve()`, and also into the `error` and `exit` handlers. The worker now stays ref'ed
until it answers (so `start()` always settles), and is unref'ed once the relay is up or
gone, preserving "never keeps the app from quitting".

Only `shared/turn.js` changed. The test is unchanged: it correctly caught the bug.

## Test results (exit code read from the log)

Runtime: Node 22.24.0 from `~/orca/tmp/node-22.24.0/bin/node` (the pinned `.node-version`);
Node 26.15.0 is the host `node`. `ws` came from
`NODE_PATH=/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-dec11-coordinator-ba-4c6183476d125dfa/node_modules`
(no install in this worktree).

Command: `node --test mac/test/embedded-tailnet.test.js` from the worktree root.

| Tree | Node 22.24.0 | Node 26.15.0 |
|---|---|---|
| Pre-fix (base tree; the mutant is this tree reverted) | exit 1 — 4 pass, 2 cancelled | not run |
| Fixed | exit 0 — 6 pass, 0 fail, 0 cancelled | exit 0 — 6 pass, 0 fail, 0 cancelled |

The two cancelled tests were `:350` ("iOS screen relay requires the exact viewer…") and
`:382` ("interactive iOS viewer binds Direct input…").

---

# Receipt: settings switches named for the screen reader (SubQ writer, round 1/3)

- Worktree `~/orca/tmp/t3-a11y-switches`, branch `t3-a11y-switches`, base `eef91d92`.
- Finding: audit 172, P1-1 (audit worktree `~/orca/tmp/t3-audit-a11y`, `audit-172-a11y.md`).
- Deliverable: the fix, its tests and this receipt. No push, no device, no build artifact.

## Change

- Android `Ui.kt`: `MacSwitch` takes an optional `label` and sets it as the switch's `contentDescription`. `SwitchRow`'s default path passes the row's own label, so each of the 76 switches that are their own node is named in the words the row already shows. The `rowToggle` path still passes none: the row is the one toggle node and already carries the label. `PageHead`'s master switch takes the page title (2 call sites).
- Android, standalone switches: shared-folder switch (`MainActivity.kt`), Search button (`Arrange.kt`), app row (`AppCards.kt`) take the text beside them.
- iOS: `ToggleRow` applies `.accessibilityLabel(title)` (56 call sites); the Modules toggle takes `p.title`; the hidden Host toggle (`PeerViews.swift`) gets its visible row title as its label. No new copy: every label is the text already on screen.
- No visual or text change beyond accessibility properties.

## Tests

| Check | Command | Exit |
|---|---|---|
| Android semantics and source check, 5 tests | from `android/`: `./gradlew :app:testFullDebugUnitTest --tests '*SwitchRowSemanticsTest' --tests '*SwitchLabelTest' --offline` | 0 (BUILD SUCCESSFUL; 3 + 2 tests, 0 failures) |
| iOS source check, 63 switch sites | `xcrun swiftc -o <tmp>/switch-labels ios/test/switch-labels.swift && <tmp>/switch-labels .` | 0 (`7 Toggle calls, 56 ToggleRow calls, 0 unnamed`) |

- `SwitchRowSemanticsTest` now also renders the default row and `PageHead` and asserts their switch node's `ContentDescription` is the row label or page title; the existing `rowToggle` case still asserts one named node that toggles.
- `SwitchLabelTest` scans the main Kotlin sources: every `SwitchRow` label is non-empty, and every `MacSwitch` outside a toggleable row passes a non-empty label.
- `ios/test/switch-labels.swift` scans `ios/TwinDesk/UI`: every `Toggle` has a non-empty literal label or an explicit `.accessibilityLabel`, and no `ToggleRow` title is empty.

## Mutant

- iOS: removed `.accessibilityLabel(title)` from `ToggleRow` in a copy of the UI tree. The check failed: `FAIL Glass.swift:465: Toggle has no name for VoiceOver: Toggle(isOn: $on) {` (`7 Toggle calls, 56 ToggleRow calls, 1 unnamed`, exit 1).
- Android: removed `label = label` from `SwitchRow`'s default path. `SwitchRowSemanticsTest > defaultRowNamesItsSwitchFromTheRowLabel` and `SwitchLabelTest > everyStandaloneSwitchNamesItself` failed (`5 tests completed, 2 failed`, BUILD FAILED). Restored, then reran green.

## Limits

- Static and Robolectric checks only. No screen reader, device or simulator was run, so what TalkBack or VoiceOver says in a session is not measured here.
- The source checks read call sites, not rendered instances: one `SwitchRow` stands for the 76 switches it draws.

---

# Receipt: iOS switch labels, round 2/3 (SubQ writer)

- Worktree: `~/orca/tmp/t3-a11y-switches-2`
- Branch: `t3-a11y-switches-2`, base `e07d294f` (round 1/3)
- Files: `ios/TwinDesk/UI/Glass.swift`, `ios/test/switch-labels.swift`, `docs/tests.md` (the Settings switches row), this receipt. No push, no device, no build.

## Review finding fixed

Grok review (High): `ToggleRow` set `.accessibilityLabel(title)` (`Glass.swift:472`), which replaces the default label and drops `detail`. The saved-Mac rows in `SettingsView.swift` share the title "Low laptop battery" and differ only by detail ("Saved for {name}…"), so every saved Mac announced identically and the wrong Mac's alerts could be turned off.

The label now composes title and detail: `.accessibilityLabel(detail.map { "\(title), \($0)" } ?? title)`. No other `accessibilityLabel` site had a detail to drop.

## Test

`ios/test/switch-labels.swift` keeps the round-1 checks and adds: `ToggleRow`'s label argument must reference both `title` and `detail`; and no two `ToggleRow` call sites with one title and different details may announce the same label. A duplicate with the same title and detail (the photos row, drawn in two branches that never show together) is allowed.

## Exits (read from the log)

| Check | Exit |
|---|---|
| `xcrun swiftc ios/test/switch-labels.swift` then `switch-labels .` | 0 (`7 Toggle calls, 56 ToggleRow calls, 54 ToggleRow labels, 0 unnamed`) |
| Same, with the label mutant reverted to `title` | 1 (`ToggleRow's accessibility label drops the detail`, plus 3 duplicate-label failures including `Low laptop battery` with 2 different details) |

---

# Receipt: Android viewer Thai/Lao AM graphemes (SubQ writer FIX, round 3/3)

- worktree: `~/orca/tmp/t3-android-unicode-3`
- branch: `t3-android-unicode-3`, base `3e34056c` (round-2 head)
- head: this commit (this receipt travels in it)
- Review finding fixed (Grok): the UAX #29 fallback's GB9a used `\p{Mc}` only. Thai SARA AM (U+0E33) and Lao AM (U+0EB3) are `Lo` but GCB=SpacingMark: they join the consonant before them, Swift counts คำ and ຄຳ as one Character, yet the fallback counted two, so deleting the syllable sent an extra Backspace that ate the previous Mac character.

## Change

- `android/app/src/main/assets/web/viewer.js`: `SPACING` (GB9a) is `/\p{Mc}|[\u0E33\u0EB3]/u`, the whole SpacingMark set per `GraphemeBreakProperty.txt` (Mc plus exactly those two Lo). U+0E32 and U+0EB2 are GCB=Other, not SpacingMark; ICU and Swift break after them, so they stay out.
- `shared/test/viewer-viewport.js`: `deleted('คำ')` and `deleted('ຄຳ')` are exactly 1 Backspace each on both `Intl.Segmenter` and the fallback, and the Mac-field model asserts the syllable is what vanished.
- `docs/tests.md`: the Android viewer soft-keyboard text row names the Thai or Lao AM vowel.

## Exits (read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0).

| Check | Command | Exit |
|---|---|---|
| viewer fixture (green) | `node shared/test/viewer-viewport.js` | 0 (`... soft-keyboard mods and text passed`) |
| viewer parses ES2019 | `node shared/test/viewer-es2019.js` | 0 |
| key-mod parity | `node shared/test/viewer-key-mods-parity.js` | 0 |

## Mutants (each applied alone, run, reverted)

| Mutant | Caught by |
|---|---|
| `SPACING` back to `\p{Mc}` only | `fallback: a Thai SARA AM stays with its consonant` (2 !== 1); with that line removed, `fallback: a Lao AM stays with its consonant` (2 !== 1) |

The segmenter run is unaffected by the mutant (it uses `Intl.Segmenter`), so the mutant fails exactly the two new fallback assertions.

## Regression

The round-2 cases (ZWJ flag and family, England tag flag, regional flags, skin tone, Persian ZWNJ, Indic conjunct with and without ZWJ, decomposed accent, control, composition) all still pass 1-for-1 in the same green run on both segmenters.

No push, no device, no install, no build.

---

---

# Receipt: Android viewer grapheme backspaces (SubQ writer FIX, round 2/3)

- worktree: `~/orca/tmp/t3-android-unicode-2`
- branch: `t3-android-unicode-2`, base `46212531` (round-1 head)
- head: written in the commit message (this receipt is in the commit it describes)
- Review finding fixed: `backspaces()` counted code points with ad-hoc exceptions, not grapheme clusters, so the diff-delete sent a Backspace for parts of one Mac character (the England flag, 7 for 1) and missed others (Indic ZWJ, 1 short).

## Change

- `android/app/src/main/assets/web/viewer.js`
  - `clusters(s)`: `Intl.Segmenter` (`granularity: 'grapheme'`) where the WebView has it; otherwise `gcb(s)`, a UAX #29 implementation of GB3-GB13: Extend (Grapheme_Extend plus emoji modifiers) and ZWJ join; SpacingMark (Mc); Prepend; the Indic conjunct rule (GB9c, viramas as Linkers, letters in Indic blocks as consonants); Extended_Pictographic Extend* ZWJ x Extended_Pictographic; regional-indicator pairs; Hangul L/V/T/LV/LVT; CR LF and Control breaks. Data tables: Prepend and Linker sets, property regexes.
  - `deleted(chars, from)` replaces `backspaces()`: it counts the clusters from the one `from` falls in (or inside) to the end, skipping a cluster of control characters, and returns where to retype from. A prefix that ends inside a cluster (the accent deleted from a decomposed character) backs up to that cluster's start, so the Mac loses the whole cluster and gets the shorter text retyped instead of keeping the stale mark.
  - `sync()` sends `deleted()`'s count of Backspaces and retypes from its start.
  - `settle()` is unchanged. The review's sentence "`settle()` does not clear `sent` while composing, which is the path the new test drives" says where the delete path is reachable (settle clears `sent` only after a commit, so preedit diffs are what reach it). Clearing `sent` while a composition is open would be wrong: the preedit is already on the Mac, so the next change would type it a second time instead of deleting it (with `sent = ''` unconditional, the composition case fails: `a preedit replaced while composing deletes the old one`, 0 !== 1). The real defect was the count, which is fixed; the composing path is now tested.
- `shared/test/viewer-viewport.js`: `softKeyboardText(f, name)` runs twice, once with `Intl.Segmenter` and once with the fallback (`fixture(..., segments=false)` shadows `Intl.Segmenter`). It models the Mac's field (text typed, Backspace deletes one cluster) and asserts exact Backspace counts: England flag 1, ZWJ flag 1, ZWJ family 1, regional flag 1, two flags 2, skin tone 1, variation selector 1, Persian ZWNJ 5, Indic conjunct 1 with and without ZWJ, ZWJ before a non-emoji 2, decomposed accent 1 and the base retyped, control 0. A composition case replaces the preedit after settle's timeout and expects one Backspace and only the new text.
- `docs/tests.md`: the Android viewer soft-keyboard text row now states the grapheme claims and both segmenters.

## Exits (read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); the host node is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| viewer fixture (green) | `node shared/test/viewer-viewport.js` | 0 (`... soft-keyboard mods and text passed`) |
| same, host Node 26.15.0 | `node shared/test/viewer-viewport.js` | 0 |
| viewer parses ES2019 | `node shared/test/viewer-es2019.js` | 0 |
| key-mod parity | `node shared/test/viewer-key-mods-parity.js` | 0 |
| the other viewer suites | `trackpad-cue · viewer-capture-unavailable · viewer-lock-revocation · viewer-metrics · viewer-pointer · viewer-zoom-detail · viewer-login-overview` | 0 each |

## Mutants (each applied alone, run, reverted; all exit 1)

| Mutant | Caught by |
|---|---|
| `deleted()` clusters -> code points | `segmenter: a variation selector adds no Backspace` (England flag 7) |
| prefix snap removed (`retype = at`) | `segmenter: and retypes the base letter` |
| fallback GB11 disabled (ZWJ x picto) | `fallback: a ZWJ flag is one` |
| fallback Cf always Control (ZWNJ, tags) | `fallback: an England flag (tag sequence) is one` |
| fallback regional-indicator pairing disabled | `fallback: a regional-indicator flag is one` |
| fallback GB9c disabled (Indic) | `fallback: an Indic conjunct is one` |
| fallback emoji modifiers no longer Extend | `fallback: a skin tone adds no Backspace` |
| settle clears `sent` while composing | `segmenter: a preedit replaced while composing deletes the old one` (0 !== 1) |

## Unresolved

1. The 64-unit text batch can still split a ZWJ cluster across two `in.text` messages (the iOS policy keeps one Swift Character whole). Grok called this non-High; unchanged here.
2. Tab and CR are keys on iOS but text-none on Android (inherited from round 1's `keyFor`). Unchanged.

No push, no device, no install, no build.


---

# Receipt: Android viewer Thai/Lao AM graphemes (SubQ writer FIX, round 3/3)

- worktree: `~/orca/tmp/t3-android-unicode-3`
- branch: `t3-android-unicode-3`, base `3e34056c` (round-2 head)
- head: this commit (this receipt travels in it)
- Review finding fixed (Grok): the UAX #29 fallback's GB9a used `\p{Mc}` only. Thai SARA AM (U+0E33) and Lao AM (U+0EB3) are `Lo` but GCB=SpacingMark: they join the consonant before them, Swift counts คำ and ຄຳ as one Character, yet the fallback counted two, so deleting the syllable sent an extra Backspace that ate the previous Mac character.

## Change

- `android/app/src/main/assets/web/viewer.js`: `SPACING` (GB9a) is `/\p{Mc}|[\u0E33\u0EB3]/u`, the whole SpacingMark set per `GraphemeBreakProperty.txt` (Mc plus exactly those two Lo). U+0E32 and U+0EB2 are GCB=Other, not SpacingMark; ICU and Swift break after them, so they stay out.
- `shared/test/viewer-viewport.js`: `deleted('คำ')` and `deleted('ຄຳ')` are exactly 1 Backspace each on both `Intl.Segmenter` and the fallback, and the Mac-field model asserts the syllable is what vanished.
- `docs/tests.md`: the Android viewer soft-keyboard text row names the Thai or Lao AM vowel.

## Exits (read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0).
---

---

# Receipt: Android viewer soft-keyboard text (SubQ writer FIX, round 1/3)

- worktree: `~/orca/tmp/t3-android-unicode`
- branch: `t3-android-unicode`, base `eef91d92` (candidate 13)
- head: written in the commit message (this receipt is in the commit it describes)
- Completes the input-audit High on Galaxy: the Android viewer dropped every character no US key types. The iOS/Mac/Mesh path is `c8ca0310`; this lane mirrors its policy (`SoftKeys.events`: a US key where one types the character, the rest as `in.text`) in the viewer page.

## Change

- `android/app/src/main/assets/web/viewer.js`: `sync()` diffs the field against what was sent by code point (`Array.from`, so an emoji is never split), sends a Backspace for each deleted grapheme start, and plans the added text as keys plus text: `keyFor(ch)` stays `tap` (`in.kd`/`in.ku`, Latin unchanged), every other non-control character joins a pending `in.text` batch of at most 64 UTF-16 units, flushed before the next key and at the end. `backspaces()` counts one per grapheme start: a combining mark, variation selector, skin tone, what a zero-width joiner joins and the second half of a flag add none, nor does a control character that was never sent. No protocol file changed on this base: the viewer sends the literal type, and an older Mac ignores it.
- `shared/test/viewer-viewport.js`: `softKeyboardText()` types Cyrillic, Hebrew, CJK, an emoji and `café` (keys stay keys, the accent goes as text), checks a key after text arrives after it, the 64-unit split of 33 emoji joins back, deleting `a😀é` is three Backspaces, `❤️` one, and a tab none.
- `docs/tests.md`: Android viewer soft-keyboard text row.

## Exits (read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0) prepended to PATH; the host node is 26.15.0.

| Check | Command | Exit |
|---|---|---|
| viewer fixture (green) | `node shared/test/viewer-viewport.js` | 0 (`... soft-keyboard mods and text passed`) |
| viewer parses ES2019 | `node shared/test/viewer-es2019.js` | 0 |
| key-mod parity | `node shared/test/viewer-key-mods-parity.js` | 0 |

## Mutants (each applied alone, run, reverted)

| Mutant | Caught by |
|---|---|
| `SPACING` back to `\p{Mc}` only | `fallback: a Thai SARA AM stays with its consonant` (2 !== 1); with that line removed, `fallback: a Lao AM stays with its consonant` (2 !== 1) |

The segmenter run is unaffected by the mutant (it uses `Intl.Segmenter`), so the mutant fails exactly the two new fallback assertions.

## Regression

The round-2 cases (ZWJ flag and family, England tag flag, regional flags, skin tone, Persian ZWNJ, Indic conjunct with and without ZWJ, decomposed accent, control, composition) all still pass 1-for-1 in the same green run on both segmenters.

No push, no device, no install, no build.


---

# Integration receipt: t3-integrated-android (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-android`
- branch: `t3-integrated-android`, base `cc4d7d06` (`alexfoxtm/main`)
- head: this commit (the receipt is committed with it)
- direction: merge only the two Grok-cleared Android Unicode lanes, in order (r2 then r3). No push, no upstream, no install, no device.

## Merge table

| # | Lane | SHA | Result |
|---|---|---|---|
| 1 | `t3-android-unicode-2` | `3e34056c` (verified tip) | merged `--no-ff` (`6cda8643`). Conflicts: `receipt.md` (union: ours kept, the lane receipt appended once) and `shared/test/viewer-viewport.js` (union: HEAD's multi-finger tap kept beside the lane's segmenter/fallback runs). `viewer.js` and `docs/tests.md` auto-merged |
| 2 | `t3-android-unicode-3` | `20fa34b3` (verified tip) | merged `--no-ff` (`e5272e73`). Conflict: `receipt.md` (union). `viewer.js`, `docs/tests.md` and `viewer-viewport.js` auto-merged |

`t3-android-unicode-3` is stacked on `t3-android-unicode-2` (`git merge-base --is-ancestor 3e34056c 20fa34b3` -> 0); r3 supersedes r2's fallback with the verified Lo-inclusive joiner. No lane was skipped.

## Test results (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules`. Logs in `~/orca/tmp/integrated-android-logs`.

| Check | Command | Exit |
|---|---|---|
| viewer viewport | `node shared/test/viewer-viewport.js` | 0 |
| viewer parses ES2019 | `node shared/test/viewer-es2019.js` | 0 |
| key-mod parity | `node shared/test/viewer-key-mods-parity.js` | 0 |
| full i18n set (19 files) | every `shared/test/*i18n*.js` | 0 each |
| release-matrix | `bash tools/build/release-matrix.test.sh` | 0 (`release matrix fixtures passed`) |

## Unresolved

None. Nothing is pushed.
| mutant: text dropped (`pendingText += ch` removed) | same | 1 (`Cyrillic goes as one text message`) |
| restored | same | 0 |
| viewer parses ES2019 | `node shared/test/viewer-es2019.js` | 0 |
| key-mod parity | `node shared/test/viewer-key-mods-parity.js` | 0 |
| the other viewer suites | `trackpad-cue · viewer-capture-unavailable · viewer-lock-revocation · viewer-metrics · viewer-pointer · viewer-zoom-detail` | 0 each |

No push, no device, no install, no build.

---

---

# Receipt: cold start, P1 (SubQ writer FIX, round 1/3)

- Worktree: `~/orca/tmp/t3-perf-coldstart`
- Branch: `t3-perf-coldstart`, base `eef91d92` (candidate 13)
- Files: `mac/main.js`, `mac/test/startup-order.js` (new), `docs/tests.md` (one row), this receipt. No push, no build, no device.
- Finding: `PERF-AUDIT-172.md` P1 in `~/orca/tmp/t3-audit-perf` (129 eager main requires, 57 blocking renderer scripts, all before `createWindow()`).

## Change (main process)

1. `createWindow()` now runs right after the identity/state setup, before the rest of the `whenReady` wiring (server, discovery, services, net, hub, web, IPC, timers). That wiring is unchanged and still runs synchronously in the same turn, so nothing the renderer sends can be handled differently: IPC is a queue answered only when the loop turns, and `pushState` is `setImmediate`. The renderer starts loading ~60 ms earlier while main finishes.
2. The modules only that later wiring uses (`P`, `Server`, `Peer`, `Link`, `Pairing`, `startServices`, `setupIpc`, `Hud`, `Phone*`, `PhoneViews`, `PhoneDrive`, `Updates`, `BleHost`, `NetLink`, `wakePace`, ...) moved from top-level `const` requires into `loadLater()`, called right after the window. `wifiQuiet` stays eager: a module-level line reads it at load. A `let` in its TDZ throws on any use before the load, so a missed move fails loudly instead of reading undefined.
3. Not changed: `control.html`. The 57 blocking scripts must run in order before `ui-start.js`; `modload.js` writes the 40 module scripts with `document.write` during parsing, so a blanket `defer` either reorders them or breaks the writes after parse, and `en.js` is read when i18n loads. Trimming page scripts needs a lazy tab registry. Next round's lane.

## Test (fails before the fix)

`mac/test/startup-order.js`: static scan of `mac/main.js`. It checks that the window call precedes the server, discovery, services, net and IPC setup, that `loadLater()` follows it, that no module it loads is also required before it, and that the declaration and load list agree. Three mutants must fail it: the window created after the wiring, `NetLink` required eagerly again, `NetLink` never loaded. The `NetLink`-eager mutant is the exact `wifiQuiet` regression found while building this.

## Exits (read from the logs, pinned Node 22.24.0)

| Check | Exit |
|---|---|
| `node mac/test/startup-order.js` | 0 (`startup-order: ok`) |
| Related Mac suites (35 total, each `node mac/test/<file>.js`): build-app-stale, call-pause-owner, control-visible, file-shelf-receipts, focus-quit, fork-identity, fork-install*, fork-isolation, fork-links, fx2-session, hud-idle, identity-storage.test, notif-launch.test, notif-open-app.test, notif-reply.test, page-idle, permission-reset-entrypoints, pushstate-headless, quit-no-revive, space-look-demand, startup-order, stream-capture, stream-retry, wake-pace, win-chrome, win-idle, win-visible, clipboard-history.test, otp-privacy.test, phoneview-profile.test, menu-bar-title.test, and `shared/test/traymenu.js` | 0 each (35 pass, 0 fail) |
| `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 |

## Measurement (dev app, Electron 44.10.1, same machine)

Method: the real `mac/` app with a disposable profile, temporary timing marks (not committed) at main start, top-level requires, window creation, and `ready-to-show`, plus the renderer's paint entries. 5 interleaved before/after pairs (same session, same profile); paired median. Machine load average was 18-44 during the runs (other work), so absolute times are inflated; the pairing is what compares.

| Metric (ms) | Before | After | Paired delta |
|---|---|---|---|
| Top-level requires | 29.7 | 9.0 | -21.0 |
| Window created (main) | 245.8 | 183.3 | **-62.5** (5/5 pairs) |
| Renderer first contentful paint, absolute | 357.8 | 343.4 | -11.1 |
| `ready-to-show` (first frame) | 492.9 | 472.4 | +2.9 |

What it says: the window is created 41-187 ms earlier in every pair, and 21 ms less work runs before it. End-to-end first frame did not improve on this machine: the renderer's script evaluation now overlaps main's remaining wiring, and on a CPU-saturated host it slows by about the amount the window moved early, so the two cancel. On an idle host the renderer would not slow, and the gain should be the window move; that was not verifiable here and stays open.

## Unresolved

1. Renderer half (57 scripts, ~1.0 MB): blocked by `modload.js`'s `document.write` ordering and i18n's eager `en.js`; needs the lazy tab registry.
2. Idle-machine end-to-end confirmation of the ~60 ms main gain (this host was loaded).

---

# Receipt: P2 ping push, round 1/3 (SubQ writer fix)

- Worktree: `~/orca/tmp/t3-perf-push`
- Branch: `t3-perf-push`, base `eef91d92` (candidate 13)
- Head: this commit (the receipt is committed with it)
- Finding: P2 of the performance audit (`PERF-AUDIT-172.md`): the 1 Hz whole-state push and page re-render while connected, on the main loop that times pointer work. No push, no device, no build.

## What changed

`mac/rtt-send.js` (new): `RttSend` sends `{id, client, phone, lane}` only when one of those numbers changed, and `reset()` after the window was not looking.

- `mac/main.js` and `mac/mesh/main.js`: both rtt sources (`server.on('rtt')`, `peer.on('rtt')`) now call `pushRtt(ctx)`, which sends that patch. They no longer call `pushState`, so nothing rebuilds `interfaces()`, the tray key or the state object, nothing is cloned over IPC, and no page renders.
- `mac/preload-control.js`, `mac/mesh/preload-control.js`: `onRtt` beside `onState`.
- `mac/control.js`: `UI.rttView(key, fn)` / `UI.paintRtt(state)`, the few texts that show a ping. Registered by the sidebar peer line, phone and computer tiles, the Overview link and device rows, the Direct/Share/Phone/Engines stats, and the Android/TV/PC/iPhone device cards. The full render still registers them, so a page rebuilt by a full state is covered again.
- `mac/test/pcs-rtt.js`: slices the named `paintPcsSub` function instead of a comment, and calls it.
- `docs/tests.md`: the coverage row and the benchmark command.

## Benchmark

`node mac/test/rtt-push-bench.js 10` (5 × 10 s per phase, median; state ~481 KB; the IPC clone is faked with `structuredClone`, the page render with its O(n) signatures, and the pointer wait is the real `shared/kvm-moves.js` sum with one move added at the start of each push).

| mode | full pushes/s | rtt patches/s | push p99 (ms) | pointer wait p50 / p99 / max (ms) |
|---|---|---|---|---|
| before | 1.00 | 0.00 | 1.21 | 1.22 / 1.40 / 1.40 |
| after | 0.00 | 1.00 | 0.01 | 0.08 / 0.16 / 0.16 |

The state is synthetic, so the absolute numbers are a proxy; the before/after difference is what it shows.

## Test results (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules` for the mesh socket suites.

| Check | Command | Exit |
|---|---|---|
| ping send and rtt wiring | `node --test mac/test/rtt-send.js` | 0 (2 tests) |
| pcs tile ping | `node --test mac/test/pcs-rtt.js` | 0 (1 test) |
| headless push | `node mac/test/pushstate-headless.js` | 0 |
| Direct and Mesh shells first run | `node shared/test/ui-mac-shell-first-run.js` | 0 (8 pass) |
| Mac features render | `node shared/test/i18n-mac-features.js` | 0 |
| General/About/Setup render | `node shared/test/i18n-mac-general.js` | 0 |
| window visibility | `node mac/test/control-visible.js` | 0 (4 pass) |
| page build order | `node mac/test/page-idle.js` | 0 (2 pass) |
| timer pacing | `node mac/test/wake-pace.js` | 0 (7 pass) |
| menu bar title | `node --test mac/test/menu-bar-title.test.js` | 0 |
| Mesh phone pages | `NODE_PATH=… node mac/mesh/test/phones.test.js` | 0 |
| Mesh auto-join | `NODE_PATH=… node mac/mesh/test/autojoin.test.js` | 0 |
| ping-push benchmark | `node mac/test/rtt-push-bench.js 10` | 0 |

## Unresolved

- The benchmark is synthetic and runs in Node, not on a device: no Electron or device profiling was done here.
- The tray's ping text (Mesh menu) still refreshes only when the menu is rebuilt, as before: the tray key never included rtt.
- The audit's P2 also named the O(n) page signatures; they stay in the full render, which no longer runs once a second.

---

# Receipt: P2 ping push, round 2/3 (SubQ writer fix)

- Worktree: `~/orca/tmp/t3-perf-push-2`
- Branch: `t3-perf-push-2`, base `17bb5d47` (round-1 head)
- Head: this commit (the receipt is committed with it)
- Round 1's benchmark claim (pointer wait p99 from 10 pushes) is superseded by the measured numbers below. No push, no device, no build.

## The three defects, fixed

1. **CI breakage.** `mac/test/win-visible.js` now tests the new contract: an rtt sends the numbers alone through `RttSend`, never `pushState`; nothing is rebuilt (no tray, screen, lock view or page state), no whole state is sent, and the `rtt` message reaches only a watched window. `mac/test/rtt-push-bench.js` moved to `mac/bench/rtt-push-bench.js`, so CI's `mac/test/*.js` glob no longer runs a benchmark as a test; `docs/tests.md` names the new path.
2. **Mesh still pushed the full state.** `mac/mesh/hub.js` no longer calls `_change()` for a server rtt; it emits one `rtt` event `{deviceId, rttMs}` and refreshes the routes. `mac/mesh/link.js`'s PONG updates the ping and emits `rtt` without `_changed()`; `mac/mesh/links.js` carries it up, and `mac/mesh/main.js` sends it with `pushRtt`. The event covers every device, not only the selected one, so the Overview rows keep their numbers.
3. **Broken Mesh Phone subtitle.** `mac/ui-phone.js`'s ping patch reads `st.phone.connected` (not `st.client`, which may be a computer) and shows the USB cable again.

## Benchmark

`node mac/bench/rtt-push-bench.js 10` (5 × 10 s per phase, median; state ~481 KB). The main-loop lag is Node's own event-loop histogram at 2 ms resolution, at least 3737 samples per run; the push work is timed directly (n = 10 pushes per run).

| mode | full pushes/s | rtt patches/s | push work p50 / max (ms) | loop lag p50 / p99 / max (ms) |
|---|---|---|---|---|
| before | 1.00 | 0.00 | 1.069 / 1.739 | 2.53 / 3.40 / 8.37 |
| after | 0.00 | 1.00 | 0.005 / 0.011 | 2.53 / 3.39 / 8.65 |

Honest reading: the synchronous stall one push adds to the loop fell about 200× (1.069 → 0.005 ms median). The overall loop-lag percentiles did not move, because the harness baseline (2.53 ms p50) is larger than one 1 ms push per second; this does not claim a loop-lag improvement. The state is synthetic, the IPC clone is faked with `structuredClone`, and the page render is faked with its O(n) signatures.

## Test results (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0); `NODE_PATH` pointed at the coordinator worktree's `node_modules`.

| Check | Command | Exit |
|---|---|---|
| window visibility and rtt path | `node mac/test/win-visible.js` | 0 (6 tests) |
| Mesh ping path | `node mac/mesh/test/rtt-push.test.js` | 0 |
| phone line and i18n render | `node shared/test/i18n-mac-features.js` | 0 |
| ping send and Direct wiring | `node --test mac/test/rtt-send.js` | 0 |
| pcs tile ping | `node --test mac/test/pcs-rtt.js` | 0 |
| headless push | `node mac/test/pushstate-headless.js` | 0 |
| Mesh phone pages | `NODE_PATH=… node mac/mesh/test/phones.test.js` | 0 |
| Mesh auto-join | `NODE_PATH=… node mac/mesh/test/autojoin.test.js` | 0 |
| Direct and Mesh shells first run | `node shared/test/ui-mac-shell-first-run.js` | 0 |
| window visibility | `node mac/test/control-visible.js` | 0 |
| page build order | `node mac/test/page-idle.js` | 0 |
| timer pacing | `node mac/test/wake-pace.js` | 0 |
| menu bar title | `node --test mac/test/menu-bar-title.test.js` | 0 |
| CI-equivalent glob: `for f in mac/test/*.js` with test.yml's exclusions | 75 files | 0 |
| full `mac/mesh/test/*.js` | 40 files | 38 pass; `pooled.test.js` and `mesh-5.test.js` fail on `Cannot find module 'electron'`, the same at base `17bb5d47` |
| ping-push benchmark | `node mac/bench/rtt-push-bench.js 10` | 0 |

Both regression tests were run against the base first: `rtt-push.test.js` failed on `a pong is not a state change` and the phone assertion failed on the USB cable, then passed with the fix.

## Unresolved

- The benchmark is synthetic and runs in Node, not on a device: no Electron or device profiling was done here.
- The two mesh suites that need `electron` stay unrun in a plain node shell, as before this change.
- The tray's ping text (Mesh menu) still refreshes only when the menu is rebuilt, as before.

---

# Receipt: viewer multi-finger taps (SubQ writer FIX, round 1/3)

- worktree: `~/orca/tmp/t3-multifinger`
- branch: `t3-multifinger`, base `eef91d92` (integrated candidate 13)
- head: this commit (the receipt is committed with it)
- finding (audit `t3-audit-input`): two- and three-finger taps did nothing in the screen viewer, though the Remote page maps them to right and middle click.
- files: `android/app/src/main/assets/web/viewer.js`, `shared/test/viewer-viewport.js`, `docs/tests.md`, this receipt. No push, no device, no build.

## Fix

`viewer.js` tracks a multi-finger tap beside the existing one/two-finger state. On the second finger down it records the time and every finger's start point; a third finger raises `n`; a move past `SLOP`, a committed scroll, or a latched pinch/scroll/pan marks it moved; when the last finger lifts within 350 ms without movement it sends `in.md`+`in.mu` with b 1 (right) for two fingers or b 2 (middle) for three. It runs before the mode branches, so Touch and Touchpad are covered, with and without Mac view gestures; the click lands on the touchpad cursor or at the lifted point. A cancel or pen proximity drops it without a click.

## Tests

`shared/test/viewer-viewport.js` gains `multiFingerTaps()`: for [pad, direct] × [view gestures off, on], a two-finger tap is a right click, three fingers a middle click, a moved two-finger gesture clicks nothing and a 400 ms hold clicks nothing; plus the Touch click point (0.6, 0.5), the Touchpad click on its cursor, a cancelled multi-touch with no click, and a one-finger tap still left. `docs/tests.md` gains the Viewer multi-finger taps row.

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| viewer viewport | `node shared/test/viewer-viewport.js` (Node 22.24.0) | 0 |
| related viewer suites | `viewer-zoom-detail`, `viewer-es2019`, `viewer-key-mods-parity`, `trackpad-cue`, `viewer-metrics`, `viewer-lock-revocation`, `viewer-pointer`, `viewer-capture-unavailable` | 0 each |
| syntax | `node --check` on both changed JS files | 0 each |
| reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Mutants (each applied alone, run, then reverted; all exit 1)

| Mutant | Caught by |
|---|---|
| the multi click removed (`if (!tap) return;` → `return;`) | `pad (view gestures false): a two-finger tap is a right click` |
| `multi.n >= 3 ? B.MIDDLE : B.RIGHT` → `B.RIGHT` | `pad (view gestures false): a three-finger tap is a middle click` |
| `!multi.moved &&` removed | `pinch sends no wheel or click, including on lift` |
| the `MULTI_TAP_MS` check removed | `pad (view gestures false): a held two-finger touch is not a tap` |

## Unresolved

None. The mapping is asserted only in the web page's fixture, not on a device (none touched).

---

---

# Receipt: settings switches named for the screen reader (SubQ writer, round 1/3)

- Worktree `~/orca/tmp/t3-a11y-switches`, branch `t3-a11y-switches`, base `eef91d92`.
- Finding: audit 172, P1-1 (audit worktree `~/orca/tmp/t3-audit-a11y`, `audit-172-a11y.md`).
- Deliverable: the fix, its tests and this receipt. No push, no device, no build artifact.

## Change

- Android `Ui.kt`: `MacSwitch` takes an optional `label` and sets it as the switch's `contentDescription`. `SwitchRow`'s default path passes the row's own label, so each of the 76 switches that are their own node is named in the words the row already shows. The `rowToggle` path still passes none: the row is the one toggle node and already carries the label. `PageHead`'s master switch takes the page title (2 call sites).
- Android, standalone switches: shared-folder switch (`MainActivity.kt`), Search button (`Arrange.kt`), app row (`AppCards.kt`) take the text beside them.
- iOS: `ToggleRow` applies `.accessibilityLabel(title)` (56 call sites); the Modules toggle takes `p.title`; the hidden Host toggle (`PeerViews.swift`) gets its visible row title as its label. No new copy: every label is the text already on screen.
- No visual or text change beyond accessibility properties.

## Tests

| Check | Command | Exit |
|---|---|---|
| Android semantics and source check, 5 tests | from `android/`: `./gradlew :app:testFullDebugUnitTest --tests '*SwitchRowSemanticsTest' --tests '*SwitchLabelTest' --offline` | 0 (BUILD SUCCESSFUL; 3 + 2 tests, 0 failures) |
| iOS source check, 63 switch sites | `xcrun swiftc -o <tmp>/switch-labels ios/test/switch-labels.swift && <tmp>/switch-labels .` | 0 (`7 Toggle calls, 56 ToggleRow calls, 0 unnamed`) |

- `SwitchRowSemanticsTest` now also renders the default row and `PageHead` and asserts their switch node's `ContentDescription` is the row label or page title; the existing `rowToggle` case still asserts one named node that toggles.
- `SwitchLabelTest` scans the main Kotlin sources: every `SwitchRow` label is non-empty, and every `MacSwitch` outside a toggleable row passes a non-empty label.
- `ios/test/switch-labels.swift` scans `ios/TwinDesk/UI`: every `Toggle` has a non-empty literal label or an explicit `.accessibilityLabel`, and no `ToggleRow` title is empty.

## Mutant

- iOS: removed `.accessibilityLabel(title)` from `ToggleRow` in a copy of the UI tree. The check failed: `FAIL Glass.swift:465: Toggle has no name for VoiceOver: Toggle(isOn: $on) {` (`7 Toggle calls, 56 ToggleRow calls, 1 unnamed`, exit 1).
- Android: removed `label = label` from `SwitchRow`'s default path. `SwitchRowSemanticsTest > defaultRowNamesItsSwitchFromTheRowLabel` and `SwitchLabelTest > everyStandaloneSwitchNamesItself` failed (`5 tests completed, 2 failed`, BUILD FAILED). Restored, then reran green.

## Limits

- Static and Robolectric checks only. No screen reader, device or simulator was run, so what TalkBack or VoiceOver says in a session is not measured here.
- The source checks read call sites, not rendered instances: one `SwitchRow` stands for the 76 switches it draws.

---

---

# Receipt: iOS switch labels, round 2/3 (SubQ writer)

- Worktree: `~/orca/tmp/t3-a11y-switches-2`
- Branch: `t3-a11y-switches-2`, base `e07d294f` (round 1/3)
- Files: `ios/TwinDesk/UI/Glass.swift`, `ios/test/switch-labels.swift`, `docs/tests.md` (the Settings switches row), this receipt. No push, no device, no build.

## Review finding fixed

Grok review (High): `ToggleRow` set `.accessibilityLabel(title)` (`Glass.swift:472`), which replaces the default label and drops `detail`. The saved-Mac rows in `SettingsView.swift` share the title "Low laptop battery" and differ only by detail ("Saved for {name}…"), so every saved Mac announced identically and the wrong Mac's alerts could be turned off.

The label now composes title and detail: `.accessibilityLabel(detail.map { "\(title), \($0)" } ?? title)`. No other `accessibilityLabel` site had a detail to drop.

## Test

`ios/test/switch-labels.swift` keeps the round-1 checks and adds: `ToggleRow`'s label argument must reference both `title` and `detail`; and no two `ToggleRow` call sites with one title and different details may announce the same label. A duplicate with the same title and detail (the photos row, drawn in two branches that never show together) is allowed.

## Exits (read from the log)

| Check | Exit |
|---|---|
| `xcrun swiftc ios/test/switch-labels.swift` then `switch-labels .` | 0 (`7 Toggle calls, 56 ToggleRow calls, 54 ToggleRow labels, 0 unnamed`) |
| Same, with the label mutant reverted to `title` | 1 (`ToggleRow's accessibility label drops the detail`, plus 3 duplicate-label failures including `Low laptop battery` with 2 different details) |
| `./gradlew :app:testFullDebugUnitTest --tests '*PointerDisplayTest' --offline` | 0 (13/13, 0 failures) |
| mutant: `following` moves `mirrorId` with the fold | 1 (1 failed: `aFoldFollowsTheCoverMetadataButNotTheGrantsMirrorOrItsDisplay`) |

Both runs held the compile slot (`~/orca/tmp/twindesk-compile-slot`) around Gradle and
released it after.

# Integration receipt: t3-integrated-final3 (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-integrated-final3`
- branch: `t3-integrated-final3`, base `a8362645` (`alexfoxtm/main`, verified with `git ls-remote alexfoxtm refs/heads/main`)
- head: this commit (the receipt is committed with it)
- direction: merge only the coordinator's cleared items, after checking each tip exists and its commit message matches the reviewed fix. No push, no upstream, no install, no device.

## Merge table

| # | Lane | SHA | Result | Verdict basis |
|---|---|---|---|---|
| 1 | consolidation head `t3-integrated-final2` | `96e2241f` | merged `17c6dfe3`. Not a no-op: not an ancestor of main; base `20fa34b3`; `git cherry main 96e2241f` marks only `d88f342c` and `96e2241f` patch-unique (the other 7 tips are in main by patch-id). The diff file list vs main is not empty beyond receipts: `d88f342c` (web reconnect on a silent socket drop), its liveness test, its docs row, and an intermediate `switch.test.js` relaxation superseded by item 3. Conflicts: `receipt.md` union; `docs/tests.md` append-only, main already carries every row it adds; `shared/test/viewer-viewport.js` kept main's newer log text (test bodies identical) | tip subject `web: reconnect at once when a silent socket is dropped` |
| 2 | cover-display round 3 `t3-cover-display-3` | `bf7b2d11` | cherry-picked `035ea127`, not merged: the branch (base `b7987b08`) holds round 2 `4ea166b7`, whose Mirror/PeerScreen capture rewiring was rejected. Kept bf7b2d11's own delta: comment-only hunks in Mirror/PeerScreen, `ShareDisplay` + `following()` (no production caller), the `aFold…` boundary test, and a boundary sentence on main's docs row. Excluded `madeByApp`, round 2's capture-source test and its docs claims | round 3 is the boundary documentation and test |
| 3 | switch-test fix `t3-switchtest-fix` | `428dabea` | merged `58da272d`. The brief's `428dabe1` does not exist here (typo); `428dabea` is the real tip and its subject matches. `switch.test.js` took the tip's version; `docs/tests.md` kept main's (the tip adds no row main lacks); `receipt.md` union | tip subject `test(mesh): drive whenReady in the Multi-device switch test` |
| 4 | headless-contract `t3-headless-contract` + fix | `811f3ec9`, `0360a9ff` | skipped: both are already ancestors of main `a8362645` (verified CLOSED); base compatibility is therefore trivial | ancestor check exit 0 for each |

## Sweep

Full shared sweep: every `shared/test/*.js` except `movebench.js`, with
`NODE_PATH` at an existing checkout's `node_modules` (this fresh worktree has none).
374 runs, 373 passed, 1 failed. The one failure is environmental:
`shared/test/toolchain-pins.js` reports `running Node 26.15.0 but the pin is 22.24.0`.
It fails identically at base `a8362645` (`~/orca/tmp/t3-push-gate-27`), and a re-run on the
available Node 22.22.3 still fails because the pin is exactly 22.24.0. No other node version is installed.

## Exits (read from the log)

| Check | Exit |
|---|---|
| shared sweep, 374 files (`~/orca/tmp/final3-shared-sweep.log`) | 1; only `shared/test/toolchain-pins.js` (same at base) |
| `NODE_PATH=… node mac/mesh/test/switch.test.js` | 0 (3 passed) |
| `./gradlew :app:testFullDebugUnitTest --tests '*PointerDisplayTest' --offline` (from `android/`) | 0 (10 tests, 0 failures; `aFoldFollowsTheCoverMetadataButNotTheGrantsMirrorOrItsDisplay` present) |

No push, no device, no install.

---

# Integration receipt: t3-consol-final (SubQ writer, round 1/3)

- worktree: `~/orca/tmp/t3-consol-final`
- branch: `t3-consol-final`, base `aec909eb` (`alexfoxtm/main`, verified with `git ls-remote alexfoxtm refs/heads/main`)
- head: the receipt commit, on top of merge `6afeb818`
- direction: merge only the coordinator's cleared items. Each tip was checked for existence and ancestry first, and a tip that would be merged was diffstatted. No push, no upstream, no install, no device.

## Merge table

| # | Lane | SHA-or-tip verified | Result | Verdict basis | Exit |
|---|---|---|---|---|---|
| 1 | longpress `t3-longpress-drag` | `2bdd7150b633` | already in main: ancestor, nothing merged | tip exists and `git merge-base --is-ancestor` says it is in `aec909eb` | 0 |
| 2 | multifinger `t3-multifinger` | `086580261638` | already in main: ancestor | same check | 0 |
| 3 | wfd-listener `t3-wfd-listener` | `9db66384e4dc` | already in main: ancestor | same check | 0 |
| 4 | a11y-switches-2 `t3-a11y-switches-2` | `b3d02ed2b84e` | already in main: ancestor | same check | 0 |
| 5 | a11y-transport `t3-a11y-transport` | `e34a0583067c` | already in main: ancestor | same check | 0 |
| 6 | transport-tile `t3-transport-tile` | `83f987fb7b3a` | already in main: ancestor | same check | 0 |
| 7 | view-reconnect `t3-viewer-reconnect` | `9c9719f86d61` | already in main: ancestor | same check | 0 |
| 8 | mesh-wire `t3-mesh-wire-pin` | `d9cc0a7b5b1b` | already in main: ancestor | same check | 0 |
| 9 | coldstart `t3-perf-coldstart` | `a16f29ec9bdd` | already in main: ancestor | same check | 0 |
| 10 | pushopt-2 `t3-perf-push-2` | `4e614b47181b` | already in main: ancestor | same check | 0 |
| 11 | kb-unicode `t3-kb-unicode` | `c8ca031078b7` | already in main: ancestor | same check | 0 |
| 12 | android-unicode r3 `t3-android-unicode-3` | `20fa34b3bd99` | already in main: ancestor (r1/r2 not touched) | same check | 0 |
| 13 | socket follow-up `t3/fix-replacement-heartbeat-timer` | `f311f3237b5d` | merged `--no-ff` in `6afeb818`. Conflict in `web/app.js`: main had since refactored onclose into `lostSocket()`, so the resolution keeps main's structure and adds the lane's `stopHeartbeat()` (after a failed `moveBack()` in `lostSocket`, on a moved-away socket's close, and on welcome in place of `clearInterval`), plus the nonce clock restart. `docs/tests.md` and `shared/test/web-socket-liveness.js` auto-merged | tip exists; diffstat is only `docs/tests.md`, `shared/test/web-socket-liveness.js`, `web/app.js`, matching the reviewed fix (heartbeat belongs to its socket) | liveness 0; the same test 1 with `stopHeartbeat()` removed |
| 14 | cover-display round 3 `t3-cover-display-3` | `bf7b2d119f0b` | skipped, not cherry-picked again: its round-3 docs+test delta is already in main as `035ea127` | tip exists; diffstat also carries `Mirror.kt`, `PeerScreen.kt`, `PointerDisplay.kt` and the round-2 tests (`captureDisplayId`, `madeByApp`) from its base `4ea166b7`, which main deliberately rejected. Taking the whole test file would not compile against main's product code. No product `.kt`/`.swift`/`.js` was taken | n/a |

## Skipped list (exact reasons)

- Rows 1-12: already ancestors of `aec909eb`; merging would be a no-op.
- `android-unicode` r1 (`46212531`) and r2 (`3e34056c`): superseded by r3 `20fa34b3`; not touched.
- Cover-display `bf7b2d11`: round 3's own delta (aFold boundary test, docs sentence, comment-only product hunks, `ShareDisplay`/`following()`) is already in main via cherry-pick `035ea127`; the rest of the branch is round 2's rejected capture rewiring. Nothing else in the branch is a `*.md` or test file that main lacks.

## Sweep (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin). `NODE_PATH` pointed at the coordinator worktree's `node_modules` for the shared sweep, and at the main checkout's `mac/node_modules` plus that one for the Mac/Mesh sweep. Logs in `~/orca/tmp/t3-consol-*-sweep.log`.

| Check | Command | Exit |
|---|---|---|
| Shared sweep | every `shared/test/*.js` except `movebench.js` (374 files) | 0 each (374 runs, 0 failed) |
| Mac and Mesh sweep | every `mac/test/*.js` and `mac/mesh/test/*.js` except the two Electron ones (`mirror-toolbar-electron.js`, `wake-watch.js`) (128 files) | 0 each (128 runs, 0 failed) |
| Local API Debug client | `node tools/twindesk-mcp/test.js` | 0 |
| Socket liveness, fixed | `node shared/test/web-socket-liveness.js` | 0 |
| Socket liveness, mutant | same, with `stopHeartbeat()` removed from `lostSocket()` | 1 (`the replacement is not closed for the old socket's missed heartbeats`) |
| Syntax | `node --check web/app.js` | 0 |

No `NODE_PATH` re-run was needed for a flake, and no failure matched the base.

## Unresolved

- Cover-display: only round 3's boundary docs and test are in main; round 2's capture rewiring stays rejected, so its extra tests in `bf7b2d11` are not taken.
- `PointerDisplayTest` was not rerun: this round changes no Android code.
- No push, no device, no install.

## 2026-12-15 · Expired iPhone apps

**ACCEPT** for `t3/upstream-iossign-expired` at `99a83528` over fork main `ffdab699`. The submitted `dba0238a` could refresh a different signed-in phone while USB still selected the original device. The correction refuses that fallback and clears the expired form when its target or mode changes. Independent Astra review passed after the fix.

The signing and UI fixtures passed. The full shared, Mac, mesh, MCP, shell fixture and JavaScript syntax sweep passed. The unchanged network cache fixture has 36 passing checks. The tagged Go suite passed, as did all four DiagnosticFiles and twelve PointerDisplay Android tests. The Mac signing page was rendered with fixture data. Live Apple ID refresh and native notification delivery were not exercised.

## 2026-12-15 · Mac keychain decision

**HOLD** for `t3/keychain-gate` at `ee1804d9` against fork main `ffdab699`. A newly created or imported identity sealed only by the profiled helper can become unreadable after a return to ordinary signing. Keep this branch off main pending a restart regression check and real helper authorization.

The four focused suites (keychain, identity storage, signature checks and stale build) exited 0. The staged app passed deep strict verification. Both app and bare helper reported team 5H4D7574Z4 without a keychain group. The branch's profile checker accepted 0 of 37 installed profiles. All were for mobile platforms. The local Apple Development identity alone cannot verify the privileged helper or prompt-free operation.

## 2026-12-15 · Renewal floor

The original `t3/refresh-identity-guard` at `0a0ffdbf` could discard a longer-lived backup when the longest replacement was unusable. It also let one unrelated unreadable file block installation. The correction through `d630bc5f` compares only usable replacements, skips inaccessible or undecodable entries with a fixed diagnostic and keeps typed errors for malformed TwinDesk profiles.

The combined candidate on `6beda2c9` has the same renewal patch as the corrected branch (zero-context stable patch ID `31633fc3d7ee8ed00bb6fdd388ef91cd0a6917e8`). The adjacent test coverage rows were preserved. The access-denied regression failed before the change and passed afterward. All 39 installer tests passed. Both physical Apple targets returned the expected earliest profile expiry on December 19. No live renewal was requested.

The shared, Mac, mesh, MCP, build fixtures and syntax checks passed after rerunning the device-selection timing fixture in isolation. The unchanged network-cache test passed 36/36 on the base without the shorter wrapper timeout. The unchanged tagged Go and Android checks passed.

**ACCEPT** for `t3/refresh-identity-guard`. Independent Grok review of the full correction, including the Astra access-denied change, passed. Applied linearly on the signed-app port so main advances only by fast-forward.

**Keychain remains held.** Local follow-up `c1595a6f` preserves an encrypted login fallback across signing changes and refuses to write a new plaintext key. All 22 identity and keychain fixture checks passed. The real helper profile is still missing.

## 2026-12-15 · Orientation mask inference

Build 173 (`1561974d`) failed the arm64 Release build at `Pages.swift`: `OrientationAsk(mask: Device.isPad ? .all : .allButUpsideDown)` could not infer the generic `Mask: OptionSet` from the shorthand members, while the mask unit test passed because it names its own concrete mask type. `0e4afed0` adds the explicit `UIInterfaceOrientationMask`. The new `ios/test/run-orientation-mask.py` extracts the production `ask` and `mask` declarations and typechecks them for arm64 iPhoneOS against the real `OrientationAsk.swift` and UIKit, so the fixture compiles the production text instead of asserting its spelling.

| Check | Command | Exit |
|---|---|---|
| Mask fixture, base `1561974d` | `python3 ios/test/run-orientation-mask.py <Pages.swift from 1561974d>` | 1 (`type 'OptionSet' has no member 'all'`; `... 'allButUpsideDown'`) |
| Mask fixture, current `0e4afed0` | `python3 ios/test/run-orientation-mask.py` | 0 |
| Mask unit test | `xcrun swiftc -o … ios/TwinDesk/UI/OrientationAsk.swift ios/test/orientation-ask.swift && …/orientation-ask` | 0 |
| Runner syntax | `python3 -m py_compile ios/test/run-orientation-mask.py` | 0 |

No production edits. No device, signing, app build, push or delegation.

## 2026-12-15 · iPhone observation race in the signing fixture

**Round 1** for `t3/iossign-device-observation-race`, based on `0e4afed0`. Only `shared/test/iossign.js` changed.

The fixture waited for `view.udid === UDID2` and then read `cfg().device['phone-1']`. The view is derived on every read from the device list and the apps listed so far, so it names the iPhone as soon as its apps answer, while the binding is kept by `_remember` at the end of the same look. When the iPad's app query answered later, the wait ended in that in-between observation and the binding was still undefined: 4 of 24 runs failed at line 621.

The fixture now holds the iPad's apps query, so the in-between observation is reached on every run, and then waits for the stable end where the view and the binding agree. The exact device and binding assertions are kept (`view.udid`, `cfg().device['phone-1']`), and the following apps and gone-device checks are unchanged.

| Check | Command | Result |
|---|---|---|
| Baseline before the change | 24 runs of `node shared/test/iossign.js`, 4 at a time | 4 failed at line 621, 20 passed |
| Regression mutant (old wait, hold kept) | scratch copy of the fixture | 10/10 failed with `cfg().device` undefined: the old wait is deterministically insufficient |
| Fixed fixture, repeat | 40 runs of `node shared/test/iossign.js`, 4 at a time | 40/40 passed |
| Syntax | `node --check shared/test/iossign.js` | 0 |

No runtime file changed. No device, input, contact, credential, real signing, heavy build, stash, push or delegation was used. `docs/tests.md` needs no change: its iOS signing row already states the binding rule and no rule changed.

## 2026-12-15 · Mac Mesh notification action and dismiss routing (round 1/3)

- Branch `t3/preserve-notification-origin-routing`, base `0e4afed0`.
- Files: `mac/mesh/ipc.js`, `mac/mesh/notifs.js`, `mac/mesh/test/notif-actions.test.js`, `docs/tests.md`, this receipt. No push, no device, no build, no signing.

**Finding.** The control page keys each notification row by origin and ID (`shared/ui-device-parts.js`: `{id, from}`), but the Mesh `notifReply` IPC dropped `from` for act and dismiss. `Notifs.prototype.dismiss` also ignored the origin the popup passed. With two phones sharing an ID, a dismiss for A removed whichever same-ID item was newest (B), and a stale action for departed A resolved to B through the no-origin unique fallback.

**Change.** The IPC forwards the row's string origin. `dismiss(id, from)` uses the exact `offerOf` match: with an origin, only that origin's item is sent to, removed and closed. Without one, a unique ID keeps the legacy behavior; an ambiguous ID is refused and removes neither. A cleared history still closes only the popup whose own origin matches. The native toast action path was already bound to its own item and is unchanged.

**Exits (read from the log).**

| Check | Exit |
|---|---|
| Pre-fix, isolated new tests: `dismissStaysWithTheExactOrigin`, `aStaleActionNeverReachesAnotherOrigin`, `anAmbiguousIdWithoutOriginIsRefused` | 1 each |
| Pre-fix, `legacyIdOnlyStillWorksForAUniqueId` | 0 (the retained legacy behavior) |
| `node mac/mesh/test/notif-actions.test.js` after the fix | 0 (`notif-actions: ok`) |
| `node --check` on the three changed JS files | 0 each |
| Adjacent: `shared/test/notif-{copy,from-apps,guard,look,origin,quiet,quiet-wiring}.js`, `notificon.js`, `notifpop.js`, `mac/test/notif-{gear-settings,reply.test}.js`, `mac/test/notification-permission.js` | 0 each |

**Limits.** A synthetic fixture with Electron stubbed. No phone, device input, contacts, heavy build, signing or push ran. Popup lifecycle was not changed; only which origin's record an action or dismiss may reach.

## 2026-12-15 · Mac Mesh notification dismiss routing (round 2/3, SubQ writer FIX)

- Worktree `~/.t3/worktrees/twindesk/t3-725ee302-7beb71dd3205e4b3`, branch `t3/preserve-notification-origin-routing`, base `c8b10e92` (round 1).
- Files: `mac/mesh/notifs.js`, `mac/mesh/test/notif-actions.test.js`, `docs/tests.md`, this receipt. No push, no device, no build, no signing.

**Finding (Astra).** With two same-ID history rows (A and B) and one visible B popup, an originless `dismiss` returned true and closed B. `offerOf` refuses the ambiguous ID, but the fallback then borrowed the single popup's origin, so an ambiguous request was treated as B's.

**Change.** `Notifs.prototype.dismiss` keeps the popup fallback only for a request with ZERO history matches. An originless request still succeeds for a unique history match. With multiple same-ID rows it returns false and leaves the rows and popup intact. With no history match it can close a single identifiable popup. An explicit origin still closes only its own popup, and a Reply being typed stays with the popup's own lifecycle. `notif.gone` and `_goneFrom` are unchanged.

**Tests.** `mac/mesh/test/notif-actions.test.js` gains `popFixture` (the `shared/notifpop.js` gone contract: closes a non-typing window, marks a typing one expired) and three through the real `notifReply` IPC handler with a visible popup: `ambiguousOriginlessDismissKeepsThePopup` (Astra's repro), `exactOriginAndClearedHistoryStillCloseTheRightPopup`, and `dismissDefersToThePopupsOwnLifecycle`.

**Exits (read from the log).**

| Check | Exit |
|---|---|
| Pre-fix, `ambiguousOriginlessDismissKeepsThePopup` | 1 (`AssertionError: no origin and two same-ID rows: refused`, `true !== false`) |
| Pre-fix, the other two new tests | 0 each (existing behavior preserved) |
| `node mac/mesh/test/notif-actions.test.js` after the fix | 0 (`notif-actions: ok`) |
| `node --check` on the two changed JS files | 0 each |
| Adjacent: `shared/test/notif-{copy,from-apps,guard,look,origin,quiet,quiet-wiring}.js`, `notificon.js`, `notifpop.js`, `mac/test/notif-{gear-settings,reply.test}.js`, `mac/test/notification-permission.js` | 0 each |

**Limits.** A synthetic fixture with Electron stubbed and a fake popup that follows `shared/notifpop.js`. No phone, device input, contacts, heavy build, signing or push ran. The receipt above now names `mac/test/notif-reply.test.js`, the file that exists.

Coordinator verification for 0f188149 on ae704d7d

Astra passed the routing change. The first sweep passed 509 of 510 checks. The sole failure was the two-device signing fixture at line 621. After integrating ae704d7d the corrected fixture, Mesh actions and adjacent notification tests all exited 0. The unchanged network cache suite passed 36 of 36 on 40e22365. No real messages or device input.

## 2026-12-15 · Mac Mesh sidebar keeps a web device's page

**FIX** on `t3/fix-mesh-sidebar-selection`, base `0e4afed0`, round 1/3.

- Worktree: `~/.t3/worktrees/twindesk/t3-72fae7fe-85f5cf44e960c6e3`
- Head: this commit (the receipt is committed with it)
- Scope: `mac/mesh/ui-start.js` (owned), `mac/mesh/test/sidebar-rest.test.js`, `docs/tests.md`.

### Why

Selecting a TV or phone from the sidebar while a web device's Overview (`wd-overview`) was open left the web page active after the selection was confirmed. `availableFor(kind)` listed every registered view that `M.sectionVisible` accepts for the kind, web-only pages included. `M.targetSection('wd-overview', 'phone', available)` therefore returned `wd-overview` itself, and `show()` kept `UI.webDev` set. The same list feeds the connect branch of `pick`, so connecting a nearby phone had the same effect.

### What changed

- `availableFor` now drops `def.web` views: a web device's pages are that device's, not a section of a TV, phone or computer kind. Phone-only pages are untouched.
- New tests in `sidebar-rest.test.js`: selecting a TV and connecting a phone each from the open web Overview; each asserts the device's own Overview opens, the web page is no longer selected, and (phone) that `calls` stays in the sidebar. The fixture gained an `overview-android` variant and a `connectPhone` stub.
- `docs/tests.md` gained the matching row. `shared/sidebar-model.js` needed no change.

### Tests

| Check | Command | Result |
|---|---|---|
| Sidebar suite after the fix | `node mac/mesh/test/sidebar-rest.test.js` | 4/4 pass, exit 0 |
| Sidebar suite before the fix | same, filter removed | both new tests fail (`the TV opens its own Overview`, `the phone opens its own Overview`) |
| Sidebar model | `node shared/test/sidebar-model.js` | all passed, exit 0 |
| Phone want-select | `node shared/test/phone-want-select.js` | ok, exit 0 |
| Every Mac module loads | `NODE_PATH=<existing mac/node_modules of another worktree> node mac/mesh/test/load-all.js` | 112 modules required, 36 classes built, exit 0 |
| Syntax | `node --check mac/mesh/ui-start.js mac/mesh/test/sidebar-rest.test.js` | exit 0 |

### Limits

- `mac/node_modules` is not installed in this worktree, so `load-all.js` ran read-only against an existing `mac/node_modules` from another TwinDesk worktree through `NODE_PATH`; the documented `$PWD/mac/node_modules` path is unavailable here.
- No device input, device, install, signing, contact, heavy build, stash, push or delegation was used.

## 2026-12-15 · Fork build counter 174 (SubQ writer)

- Worktree `~/.t3/worktrees/twindesk/t3-da83893f-a73ba257bf4dc799`, branch `t3/stage-build-174`, base `de69cb56`.
- Files: `ios/ForkBuild.xcconfig`, this receipt. No build, device, signing, contacts, push, stash or delegation.

**Scope.** One line: `CURRENT_PROJECT_VERSION = 173` → `174` in `ios/ForkBuild.xcconfig`. macOS and iOS read it as `CFBundleVersion`; Android adds 100000 for `versionCode` (100174). Every other line and file is unchanged.

**Evidence (exit read from the log).**

| Check | Command | Result |
|---|---|---|
| Counter read | `sh mac/scripts/fork-build.sh .` | `174`, exit 0 |
| Diff | `git diff --stat` | `ios/ForkBuild.xcconfig`, 1 insertion, 1 deletion |

**Limits.** The counter was staged only. No app build, install, signing, device, contact or push ran, so the distributed 174 artifact is not produced or verified here.

---

# Receipt: Mac upgrade signing continuity diagnostic (SubQ writer, round 1/3)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-45eb1d1b-120492c8cef64a18`
- Branch: `t3/mac-signing-continuity-diagnostic`, base `0e4afed0` (the round's starting commit)
- Head: this commit (the receipt is committed with it)
- Files: `tools/build/mac-upgrade-continuity.js`, `tools/build/mac-upgrade-continuity.test.js`, `docs/tests.md`, this receipt.
- Direction: a read-only diagnostic only. No app runtime, installer behavior or held keychain-gate change; no signing, profile, key, certificate or device operation; no push.

## What it checks

`node tools/build/mac-upgrade-continuity.js <old.app> <new.app> [--team TEAMID]` opens two existing Mac apps and, for each, requires the fork bundle id `io.github.alexfoxtm.twindesk`, a matching signature `Identifier`, a non-ad-hoc signature with `TeamIdentifier` `5H4D7574Z4` (or `--team`), `codesign --verify --deep --strict` success, and one non-empty designated requirement. It then tests each app against the other's designated requirement (`codesign --verify --test-requirement <file> <app>`), both directions, per TN3127.

Every `codesign` and `plutil` call is `spawnSync(file, argv)`; no shell is used. Missing tools, non-zero exits, missing or duplicate fields, and empty requirements refuse with exit 1.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Fixture | `node tools/build/mac-upgrade-continuity.test.js` | 0 (`mac upgrade continuity: ok`) |
| Syntax | `node --check tools/build/mac-upgrade-continuity.js`, `node --check tools/build/mac-upgrade-continuity.test.js` | 0 each |
| Mutant: team check removed | the fixture | 1 |
| Mutant: reverse requirement check removed | the fixture | 1 |
| Mutant: ad-hoc check removed | the fixture | 1 |
| Restored | the fixture | 0 |

The fixture's unit layer stubs codesign and plutil and records argv; its command layer runs the real CLI against synthetic app bundles with stub tools on PATH, including an app path containing a space and a semicolon, and asserts no file was created from it.

## Limits

- Mutual satisfaction of designated requirements is necessary, not sufficient, for every stored keychain ACL or TCC record. A stored requirement can be narrower than either app's current designated requirement, and an item can also be bound to an access group or a partition list.
- It reads no entitlements, keychain-access-group, application identifier, provisioning profile or keychain item. A changed access group can break continuity even when both designated requirements are mutually satisfied.
- It checks no notarization, Gatekeeper assessment, stapling, hardened-runtime flag, launch, helper, or nested code identity beyond what `--deep --strict` verifies.
- It trusts codesign's exit status and display text. It fails closed on unreadable output, but it does not parse the code directory or the certificate independently.
- Only synthetic bundles and stub tools ran. No real app was opened, no build ran, and no device was touched.

---

# Receipt: Mac upgrade signing continuity, round 2 (numeric relative folder)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-45eb1d1b-120492c8cef64a18`
- Branch: `t3/mac-signing-continuity-diagnostic`, base `d0adf863` (round 1)
- Head: this commit (the receipt is committed with it)
- Files: `tools/build/mac-upgrade-continuity.js`, `tools/build/mac-upgrade-continuity.test.js`, `docs/tests.md`, this receipt.
- Direction: fix the round-1 review HOLD only. No push, no signing, no device, no build.

## Finding (review HOLD)

`codesign` reads an argument whose first character is a digit as a process id. A relative app path such as `168/TwinDesk Fork.app` therefore named process 168, not the bundle, and every check that followed was against the wrong target.

## Fix

`diagnose` now resolves both app paths once with `path.resolve`, before the team check's first `checkApp`, and passes only the resolved absolute paths to `checkApp` and `mutuallySatisfied`. The report carries `oldApp`/`newApp` resolved, and the CLI prints those. An absolute path starts with `/`, so `codesign` can no longer read it as a number.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Fixture | `node tools/build/mac-upgrade-continuity.test.js` | 0 (`mac upgrade continuity: ok`) |
| Syntax | `node --check tools/build/mac-upgrade-continuity.js`, `node --check tools/build/mac-upgrade-continuity.test.js` | 0 each |
| Mutant: resolution removed (relative paths passed through) | the fixture | 1 (`plutil -extract failed with exit 1` from the numeric-relative case) |
| Restored | the fixture | 0 |

The new `numericRelative` case runs `diagnose` from inside a temp directory on `168/TwinDesk Fork.app` and `169/TwinDesk Fork.app`, asserts the report holds their absolute paths, that every `.app` argument to `codesign`/`plutil` is absolute, that neither relative path is passed through, and pins the `--display --verbose=4` argv to `['--display', '--verbose=4', <resolved old path>]`. The existing pass case also asserts every `.app` argument is absolute.

## Limits

- Unchanged from round 1: mutual satisfaction is necessary, not sufficient, for every stored keychain ACL or TCC record; no entitlements, access group, profile or keychain item is read; no notarization, Gatekeeper, hardened runtime or launch is checked; codesign's exit status and display text are trusted.
- `path.resolve` makes the path absolute but does not resolve symlinks or require existence; `checkApp` still refuses a missing app.

## Upstream attribution and orientation example

Astra passed 40e22365..de5ebe9c. The 17 TwinDesk rows keep their original text and the two DuoDesk rows remain together. The orientation example now names the UIKit type. The coordinator reran python3 ios/test/run-orientation-mask.py and documentation reachability, both exit 0 with 26 of 26 documents reachable. The documentation change leaves the tested build 174 sources unchanged.

---

# Receipt: Mac viewer bar is a touch surface (SubQ writer, round 1/3)

- worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-4e15b6b7-b42cc8b8cba070b9`
- branch: `t3/fold-viewer-tools-layout`, base `0e4afed0`
- files: `android/app/src/main/java/com/twindesk/android/MacViewerToolbar.kt`,
  `android/app/src/test/java/com/twindesk/android/MacViewerToolbarTest.kt` (new),
  `docs/screen-mesh.md`, `docs/tests.md`, this receipt. No push, no device, no install, no signing.

## Finding

On the Galaxy Z Fold cover (360 dp) the bar spans the pane with the name and five 48 dp buttons.
The bar's chrome (its padding, the host's name, the space around a divider) had no pointer input,
so a tap or drag there fell through to the Mac picture's WebView under it and clicked the Mac.
The Dock already guards this with `DockPictureShield`; the bar did not.

## Fix

`MacViewerToolbar.kt`: the bar's `Row` gets `Modifier.barSurface()`, a `pointerInput` that consumes
an unconsumed down in the Main pass (round 1 also consumed moves; round 2 corrects that). Buttons
are children, so the Main pass reaches them first and this takes only what none of them did. No
action, label or 48 dp hit target changed.

## Affected views

- Mac viewer toolbar (`MacViewerToolbar`): taps on the bar's surface no longer reach the picture.
- Buttons on the bar (Displays & desktops, View options, Keyboard, More, Close, quick tools): unchanged.
- Picture under the bar: still receives touches outside the bar's clipped pill.

## Tests (exit read from the log)

From `android/`:

| Check | Command | Exit |
|---|---|---|
| New fixture | `./gradlew :app:testFullDebugUnitTest --tests '*MacViewerToolbarTest' --offline` | 0 (1 test, 0 failures) |
| Mutant: `.barSurface()` removed | the same | 1 (`a touch on the bar's padding reached the picture expected:<0> but was:<1>`) |
| Fix restored | the same | 0 |
| Quick tools | `./gradlew :app:testFullDebugUnitTest --tests '*ViewerQuickToolsTest' --offline` | 0 (14 tests, 0 failures) |
| Adjacent fold layout | `./gradlew :app:testFullDebugUnitTest --tests '*FoldLayoutTest' --offline` | 0 (5 tests: FoldLayoutTest 4 + LauncherFoldLayoutTest 1, 0 failures) |

The three suites together: `./gradlew :app:testFullDebugUnitTest --tests '*MacViewerToolbarTest'
--tests '*ViewerQuickToolsTest' --tests '*FoldLayoutTest' --offline` exited 0 (4 classes, 20 tests,
0 failures; per XML: MacViewerToolbarTest 1, ViewerQuickToolsTest 14, FoldLayoutTest 4,
LauncherFoldLayoutTest 1). The earlier "19" counted three classes and missed
`LauncherFoldLayoutTest`, which `*FoldLayoutTest` also matches.

## Limits

- The fixture asserts routing into a Compose clickable under the bar, not the WebView interop
  path on a device; no device or emulator ran.
- The bar's rounded corners are clipped: a touch outside the visible pill at a corner still
  reaches the picture, which the fixture does not assert.
- The bar's height in Robolectric (font metrics) is not the device's; the fixture uses points
  well inside the pill on both.

## Round 2: a move no longer cancels a button's tap

Round 1 consumed every unconsumed change in the Main pass, moves included. Compose's tap detection
(`clickable`) waits in the Main pass and then checks the Final pass: a move a parent consumed after
the child makes it cancel the tap. So a finger that shifted even 1 px on Close (or any button)
before lifting lost its tap. The bar must shield the picture without taking anything from a control
over it.

`MacViewerToolbar.kt`: `barSurface()` consumes only a down that is still unconsumed. The down is
what the picture's `clickable` needs to start, so the shield holds; moves are left alone so a
button's tap survives. The modifier stays on the bar's `Row`, so children still go first in Main.

`MacViewerToolbarTest.kt`: `press` now sends down, an optional move and up with one `downTime`; the
Close press moves 1 px, still inside the button, before lifting.

| Check | Command (from `android/`) | Exit |
|---|---|---|
| Fixture, mutant (moves consumed again) | `./gradlew :app:testFullDebugUnitTest --tests '*MacViewerToolbarTest' --offline` | 1 (1 test, 1 failure: `Close must still act after a 1 px move inside it expected:<1> but was:<0>`) |
| Fixture, fixed | the same | 0 (1 test, 0 failures) |
| Adjacent suites | the same command with `--tests '*ViewerQuickToolsTest' --tests '*FoldLayoutTest'` | 0 (4 classes, 20 tests, 0 failures) |

No doc line changed: `docs/screen-mesh.md` and the Mirror fills row in `docs/tests.md` already say
the bar is a surface and its buttons still act, which is now true also when the tap moves.

---

# Receipt: stage signed local distribution, build 175

- Branch: `t3/stage-local-distribution-175`, from `392658ab` (reviewed Fold toolbar fix)
- Change: `ios/ForkBuild.xcconfig` `CURRENT_PROJECT_VERSION` 174 → 175, one line only.

## Scope

- Staging the next signed local distribution, so the once-per-distributed-build bump applies.
- No other file changed; no build, signing, device, or push ran in this task.

## Checks

| Check | Command | Exit |
|---|---|---|
| Build number reads 175 | `sh mac/scripts/fork-build.sh .` (prints `175`) | 0 |

---

# Receipt: Home tiles keyboard editor (SubQ writer, round 2/3)

- Worktree: `~/.t3/worktrees/twindesk/t3-2f971f8a-8cb837f55975d9f0`
- Branch: `t3/mac-home-keyboard-accessibility`, round-1 head `334d25ce`
- Direction: verify the round-1 change, correct its docs row, and record this
  receipt (round 1 shipped without one). No runtime change, no device input.

## Baseline

The round-1 change is `shared/ui-device-parts.js` (+ the new fixture
`shared/test/device-tiles-keyboard.js`). To show the fixture actually measures
the change, the same test was run in an isolated copy
(`~/orca/tmp/t3-kbd-round2/base`) against the pre-change runtime
(`git show 40e22365:shared/ui-device-parts.js`):

| Check | Command (isolated copy) | Exit |
|---|---|---|
| Baseline, pre-change runtime | `node shared/test/device-tiles-keyboard.js` | 1 (`AssertionError: drawn in the standard order`; tiles carry no `dataset.tile`) |

## What changed in round 2

No production code (`shared/ui-device-parts.js` is untouched).

- `shared/test/device-tiles-keyboard.js`: the negative cases now assert the
  focus as well as the order. Outside Customize the focused tile keeps its
  focus after an arrow and Delete, and a modified arrow (Alt, Meta, Ctrl) keeps
  it too. The docs row already claimed this; the fixture did not check it.
- `docs/tests.md`: the "Mac Home tiles keyboard" row was appended after the
  Proposed tests table, though its test is in this tree. It moved to the end
  of the Existing coverage table, wording and status `new` unchanged, so the
  coverage map matches the doc's own rule ("A row is existing only when a test
  in this tree asserts that rule").

## Tests (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the
`.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Keyboard fixture, green | `node shared/test/device-tiles-keyboard.js` | 0 (`keyboard reorder, removal and focus retention passed`) |
| Syntax, fixture | `node --check shared/test/device-tiles-keyboard.js` | 0 |
| Syntax, runtime | `node --check shared/ui-device-parts.js` | 0 |
| Related suites that load `ui-device-parts.js` | `profile-apps-visibility`, `device-overview-top`, `phone-apps-ui.test`, `i18n-mac-features` | 0 each |

## Limitations

- The fixture is a synthetic DOM in a `vm`: it models focus, removal-blur and
  key bubbling, but it is not real browser focus. No real rendered browser
  check ran, and there was no pointer drag or device input.
- No Android, iOS, Mac or Electron build ran; the change is shared JS only.
- Nothing was pushed, stashed or signed.

# Receipt: Home tiles keyboard, drawn neighbors and modifiers (SubQ writer, round 3/3)

- Worktree: `~/.t3/worktrees/twindesk/t3-2f971f8a-8cb837f55975d9f0`
- Branch: `t3/mac-home-keyboard-accessibility`, round-2 head `365e5624`
- Direction: fix the two round-2 review findings in `shared/ui-device-parts.js`,
  with synthetic regression tests written first. No device input, no build, no
  push.

## Findings and fix

1. A saved layout `[A, B, C]` whose B is no longer offered draws `[A, C]`, but
   the arrow keys moved by the saved index: A's → swapped it with the undrawn B
   and the picture did not change. Movement now works on the drawn tiles and
   swaps their saved entries, so B keeps its saved slot and → then ← restores
   the original order. The editor's ← → buttons use the same path, and their
   disabled state follows the drawn neighbors.
2. Delete focused the next saved item, which could be undrawn, so the focus was
   lost. It now goes to the next drawn tile, else the previous drawn one, else
   the Rows picker.
3. Shift was not among the ignored modifiers, so Shift+→ reordered and
   Shift+Delete removed a tile (Shift+Arrow extends a selection; Shift+Delete is
   Cut on Windows). Shift now joins Alt, Ctrl and Meta.

`docs/tests.md`: the "Mac Home tiles keyboard" row (negative column) now states
the Shift rule, the drawn-neighbor movement and the deletion focus order.

## Baseline (before the fix, isolated copy in `~/orca/tmp/t3-kbd-round3`)

| Check | Command | Exit |
|---|---|---|
| Modifier regression | `node shared/test/device-tiles-keyboard.js` | 1 (`AssertionError: a shifted delete removes nothing`, actual `['c']`) |
| Drawn-neighbor regression (modifier block skipped in the copy) | `node shared/test/device-tiles-keyboard.js` | 1 (`AssertionError: the arrow steps over the tile that is not drawn`, actual `['a','c']`, expected `['c','a']`) |

## Tests (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the
`.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Keyboard fixture, green | `node shared/test/device-tiles-keyboard.js` | 0 (`keyboard reorder, removal and focus retention passed`) |
| Syntax, fixture | `node --check shared/test/device-tiles-keyboard.js` | 0 |
| Syntax, runtime | `node --check shared/ui-device-parts.js` | 0 |
| Related suites that load `ui-device-parts.js` | `profile-apps-visibility`, `device-overview-top`, `phone-apps-ui.test`, `i18n-mac-features`, `mac/test/ios-native-screen.test.js` | 0 each |

## Limitations

- The fixture is a synthetic DOM in a `vm`: it models focus, removal-blur and
  key bubbling, but it is not real browser focus. No real rendered browser check
  ran, and there was no pointer drag or device input.
- No Android, iOS, Mac or Electron build ran; the change is shared JS only.
- Pointer drag onto a tile still moves by the saved indices; only the keyboard
  and the editor's ← → buttons use the drawn neighbors.
- Nothing was pushed, stashed or signed.

## 2026-12-15 · Phone Photos localized day headings (round 2 receipt)

- Worktree `~/.t3/worktrees/twindesk/t3-8f66f1f8-b7a2bc92aa9e2a40`, branch `t3/mac-photos-day-headings`.
- Code head `e84921f1` (round 1, "Add localized day headings to the phone Photos grid"). This round adds only this receipt: `git diff e84921f1 -- shared/ui-media.js shared/phonehub.css shared/test/ui-media.js docs/tests.md` is empty.
- Scope: `receipt.md` only. No runtime change, no push, no device, no build, no signing, no stash, no delegation.

**Why.** Round 1's commit carried the code, tests and `docs/tests.md` row but not the required receipt entry, so the evidence for the claim was not recorded anywhere.

**What round 1 changed (for context).** `shared/ui-media.js` appends a full-row `hub-day` heading before the first loaded tile of each local day, keeps an unknown or invalid timestamp's tile in place with no heading, tracks `lastDayKey` so a next page continuing the last day adds no duplicate, and prunes a heading whose day has no tile left in its run. `shared/phonehub.css` gives `.hub-day` `grid-column: 1 / -1` with `pointer-events: none`. Drag, day selection, the 300-item cap and the viewer still iterate `items`/`tiles`, never grid children, so headings are not selectable.

**Verification (exits read from the logs).**

| Check | Command | Exit / result |
|---|---|---|
| Photos suite | `node --test shared/test/ui-media.js` | 0, 14 of 14 pass |
| Syntax | `node --check shared/ui-media.js` | 0 |
| Adjacent | `node --test shared/test/{photo-move,photo-alerts,photo-backup-lazy,ui-messages,phonehub-link.test}.js` | 0 each (3, 1, 1, 46 and 1 tests) |
| Localized layout | headless Chrome on a synthetic page with the real `shared/phonehub.css` | measured, see below |
| Pagination, new day | ad-hoc copy of the suite (not committed) | 0 |
| Drag across a heading | ad-hoc copy of the suite (not committed) | 0 |

**Localized synthetic layout.** A static page mounts the real `shared/phonehub.css` and the same heading/tile markup at 390 px with `de-DE` labels and at 1200 px with `ja-JP` labels, over synthetic items: two days plus an unknown-date tile between them. Chrome headless measured:

- At 390 px the first heading is `27. Dez. 2026` and the second `26. Dez. 2026`; at 1200 px they are `2026年12月27日` and `2026年12月26日`.
- Each heading's border-box width equals the grid's width exactly (390 = 390 and 1200 = 1200), so `grid-column: 1 / -1` holds one full row at both widths and in both scripts.
- The heading's bottom is above its run's first tile top (46 < 54 at 390; 659 < 667 at 1200), so it occupies its own row.
- Tiles keep list order visually: sorting the measured tile rects by top then left gives the DOM order at both widths. 390 px packs 3 columns of 128 px; 1200 px packs 9 columns of 130.66/130.67 px.
- The unknown-date tile stays between the two days (row 2 at 390) and gets no heading.

**Pagination across headings.** The committed day-heading test already covers a next page that continues the last day (no repeated heading). An ad-hoc copy of the suite (temporary file, then deleted) added the other side: a next page that starts a NEW day appends its heading (two headings after the second page), and a further page continuing that day adds none; it exited 0.

**Drag selection across headings.** The committed drag tests run over a grid that mounts headings (their items are dated) and still exit 0. An ad-hoc copy added a heading-aware geometry: a 2-column grid with a 20 px heading row between two days. A box inside the first day hits only its tiles; a box started on the heading row and dragged past the second day chooses all four tiles; no heading ever gets `chosen` or `drag-hit`. It exited 0. The first draft of that check asserted a wrong expected rectangle and failed on my own fixture, not the product; the corrected check passes and no product regression reproduced.

**Limits.** The node tests run on the suite's fake DOM, which has no layout engine, so the layout claim is checked separately in Chrome on a static page with the real CSS and synthetic tiles, not on a phone. The ad-hoc pagination and drag tests were temporary copies and are not committed; their evidence is this receipt. No phone, device input, contacts, real photos, heavy build, signing, stash, push or delegation ran.

## 2026-12-15 · Phone Photos day headings (round 3, SubQ writer FIX)

- Worktree `~/.t3/worktrees/twindesk/t3-8f66f1f8-b7a2bc92aa9e2a40`, branch `t3/mac-photos-day-headings`, base `fd7ed975` (round 2).
- Scope: `shared/phonehub.css`, `shared/ui-media.js`, `shared/test/ui-media.js`, `docs/tests.md`, this receipt. No push, no device, no build, no signing, no stash, no delegation.

Review HOLD, two findings.

1. The round-1 CSS rule `.hub-day` also matched the shared separator that Messages, Feed, Drop and Web render outside the photos grid (`shared/ui-messages.js`, `ui-feed.js`, `ui-drop.js`, `ui-web.js`), overriding its centered 11 px look with the heading's flex, 13 px, 600, margins and full-row layout. The rule is now `.hub-grid > .hub-day`; the first-child rule was already scoped, and `.hub-grid` exists only in the photos grid (`shared/ui-media.js`).
2. After removing day B in an A/B/A list, `pruneDayHeadings()` kept both A headings, leaving two identical adjacent titles. After the empty-run prune it now also drops a heading whose day equals the previous kept heading's day, so one title covers A1, the unknown-date tile and A2. Tile order, unknown tiles, selection and `lastDayKey` (pagination) are unchanged.

**Exits (read from the log).**

| Check | Exit |
|---|---|
| `node --test shared/test/ui-media.js` before the fix | 1 (2 fail: the merged outline and the separator style) |
| the same after the fix | 0 (15/15 pass) |
| `node --check shared/ui-media.js shared/test/ui-media.js` | 0 each |
| Adjacent: `ui-messages`, `photo-move`, `photo-alerts`, `photo-backup-lazy`, `phonehub-link.test` | 0 each (46, 3, 1, 1 and 1 tests) |

The committed CSS test parses `shared/phonehub.css`: the plain `.hub-day` keeps `font-size: 11px` and `align-self: center`, with no `grid-column` and no flex display; `.hub-grid > .hub-day` has `grid-column: 1 / -1` and `pointer-events: none`.

Rendered check (headless Chrome, a static synthetic page with the real CSS): outside the grid the Messages separator is block, 11 px, weight 400, `grid-column: auto`, margin 10px 0 4px; inside it the photos heading is flex, 13 px, weight 600, `grid-column: 1 / -1`, 18 px tall and 390 px wide in a 390 px grid. With the HEAD CSS the separator measured flex, 13 px, 600 and `grid-column: 1 / -1`, which is the regression the scoping removes.

**Limits.** The node tests run on the suite's fake DOM and the CSS test reads the stylesheet text; the separator difference is measured in Chrome on a static page, not in the Messages app. No real messages, photos, contacts, device input or heavy build ran. Nothing is pushed.

Coordinator checks for 42d53ec5 on f7f1ebbf

The Photos fixture passed 15 of 15 checks. Of 511 parallel sweep commands, two unrelated timing tests failed at inputlane-kvm.js line 118 and inputlane.js line 210. Both passed twice in isolation. No physical appearance verification has run.

## 2026-12-15 · Concurrent profile expiry lookups

Worktree `~/.t3/worktrees/twindesk/t3-f182575f-d1c88d2a05ef792a` (writer 6/8, round 1/3), base `0e4afed0`. Head: this commit (the receipt is committed with it). No push, no device, no signing.

`mac/ios-developer-sign.js` `profileExpiry` started one full profile decode per caller, so two identical concurrent lookups ran six `security cms` decodes for three profiles. The change keeps the settled facts per exact device and listing, and adds one map of in-flight decodes keyed by exact device and listing. A second identical lookup joins that decode. Each caller races the shared promise against its own signal, so an abort rejects only that caller. The shared decode runs on an internal controller and is aborted only when its last waiting caller leaves. `forget` retires the settled and in-flight entries for that device without cancelling a decode under callers already waiting; their result is not remembered. The decode still uses the same `profiles()` rules as `install()`, and no signing path changed.

Measurements (`security cms` calls; synthetic fixture, three profiles, via `decodeGate`):

| Scenario | Before | After |
|---|---|---|
| Two concurrent lookups of the same device (either spelling) | 6 | 3 |
| Abort one of two concurrent callers, then finish | 4 | 3 |
| Two concurrent lookups of different devices | 6 | 6 |
| Forget during a lookup, then a fresh lookup | 6 | 6 |

Commands and exits (pinned Node v22.24.0, `~/orca/tmp/node-22.24.0/bin/node`; exit read from the log):

| Check | Exit |
|---|---|
| `node --test --test-name-pattern profileExpiry mac/test/ios-developer-sign.test.js`, before the change | 1 (2 of 5 failed: `6 !== 3` and `4 !== 3`) |
| same, after the change | 0 (5/5) |
| same, 20 consecutive runs | 0 each (0 failed runs) |
| `node --test mac/test/ios-developer-sign.test.js` | 0 (43/43) |
| `node --test mac/test/stage-ios-ipa.test.js` | 0 |
| `node shared/test/iossign.js` | 0 |
| `node shared/test/ui-ios-sign.js` | 0 |
| `node --check mac/ios-developer-sign.js` and `node --check mac/test/ios-developer-sign.test.js` | 0 each |

Coverage row added: `docs/tests.md` · Mac iOS profile expiry lookup.

## 2026-12-15 · Profile expiry generation and expiry guard

Worktree `~/.t3/worktrees/twindesk/t3-f182575f-d1c88d2a05ef792a` (writer 6/8, round 2/3), branch `t3/ios-profile-expiry-performance`, base `16b12790`. Head: this commit (the receipt is committed with it). No push, no device, no signing.

Two review findings on the round-1 sharing change:

1. **A forgotten lookup could still serve and cache for the next one.** A started, `forget` ran while A was suspended in `readdir` (before A registered its in-flight entry), and then A registered under the same device and listing key. B, started later, joined A's decode. A's transient `security cms` failure therefore returned 0 to B, and B remembered that 0 for the device. Fixed by scoping in-flight work to the device generation its caller captured: each entry carries the caller's settled-facts token, and a caller joins only an entry with that same token. A `forget` removes the token, so a later caller starts its own decode and, because its token is still current, remembers only its own result. Coalescing for identical callers and separate cancellation are unchanged.
2. **A shared decode could hand out an already expired timestamp.** The decode decides usability with the clock read at its start. When it finished after the profiles expired, a late caller that joined it received a positive expiry in the past. Fixed at receipt: a caller gets the decoded expiry only while `expires * 1000 > Date.now()`, otherwise 0.

Two synthetic tests reproduce both, deterministically: a held first `cms` call plus an `fs.stat` counter that releases the decode only after the second lookup has made its join decision, and a mocked clock moved past the fixture expiry while the one decode is held.

| Scenario | Before | After |
|---|---|---|
| Forget before registration, first decode fails transiently | later lookup returns 0 and remembers it | later lookup decodes its own three profiles and remembers `f.ends` |
| Shared decode finishes after the profile expiry | callers receive the past timestamp | callers receive 0 |

Commands and exits (Node v26.15.0 on this Mac; exit read from the log):

| Check | Exit |
|---|---|
| `node --test --test-name-pattern profileExpiry mac/test/ios-developer-sign.test.js`, before the change | 1 (both new tests failed: generation `0 !== 1797443281`, crossed expiry `1797443281 !== 0`) |
| same, after the change | 0 (7/7) |
| same, 20 consecutive runs | 0 each (0 failed runs) |
| `node --test mac/test/ios-developer-sign.test.js` | 0 (45/45) |
| `node --test mac/test/stage-ios-ipa.test.js` | 0 |
| `node shared/test/iossign.js` | 0 |
| `node shared/test/ui-ios-sign.js` | 0 |
| `node --check mac/ios-developer-sign.js` and `node --check mac/test/ios-developer-sign.test.js` | 0 each |

Coverage row updated: `docs/tests.md` · Mac iOS profile expiry lookup.

## 2026-12-15 · Per-generation in-flight profile decodes

Worktree `~/.t3/worktrees/twindesk/t3-f182575f-d1c88d2a05ef792a` (writer 6/8, round 3/3), branch `t3/ios-profile-expiry-performance`, base `e153a801`. Head: this commit (the receipt is committed with it). No push, no device, no signing.

HOLD scenario: A is delayed in `readdir` before it registers; `forget` runs; B starts and its decode is held; A's listing resumes and registers; C starts. Round 2 gave every pending entry a generation token and joined only a matching one, but the map was still keyed by device and listing alone. A's late registration therefore overwrote B's entry. C found no entry of its token, started a third decode, and a transient failure in it was assigned to the still-current token and remembered as 0 for the device, even though B's decode was about to succeed.

Fix: `expiryPending` is now `generation token -> Map(device and listing -> entry)`. A late lookup writes only its own retired generation's map, so it can neither replace, join nor settle the fresh generation's decode, and its failure is never assigned to the fresh token. `forget` retires the entries of every generation for that device as before. Waiters, each caller's own cancellation, and aborting a decode only when its last waiter leaves are unchanged.

The new synthetic test drives the exact order: the first listing is held; `forget`; B registers and its first `cms` is held; A's listing resumes and A fails transiently; C starts; the ninth `stat` places C at its join decision. It counts decode starts at `mkdtemp` and asserts exactly two, then that C receives B's `f.ends` and that it is remembered. With the fix reverted the same test exits 1 (`3 !== 2`).

Commands and exits (Node v26.15.0 on this Mac; exit read from the log):

| Check | Exit |
|---|---|
| new test, before the change | 1 (`C joined the fresh decode instead of starting a third`, `3 !== 2`) |
| new test, after the change | 0 |
| same, 20 consecutive runs | 0 each (0 failed runs) |
| `node --test mac/test/ios-developer-sign.test.js` | 0 (46/46) |
| `node --test mac/test/stage-ios-ipa.test.js` | 0 |
| `node shared/test/ui-ios-sign.js` | 0 |
| `node shared/test/iossign.js` | flaky and unrelated (see Unresolved) |
| `node --check mac/ios-developer-sign.js` and `node --check mac/test/ios-developer-sign.test.js` | 0 each |

Coverage row updated: `docs/tests.md` · Mac iOS profile expiry lookup.

Unresolved: `shared/test/iossign.js` alternated exit 0 (`iossign: ok`) and exit 1 (`TypeError: Cannot read properties of undefined (reading 'phone-1')` at line 621) across identical runs in this worktree, including at the unchanged base. It requires only `shared/iossign.js` and does not import the changed module, so this change cannot affect it; it is a pre-existing timing flake, not fixed here.

## 2026-12-15 · One release helper for an expiry decode's settle and last-waiter exit

Worktree `~/.t3/worktrees/twindesk/t3-f182575f-d1c88d2a05ef792a`, branch `t3/ios-profile-expiry-performance`, base `3b922e4d`. Head: this commit (the receipt is committed with it). No push, no device, no signing, no real keys or profiles.

Fable's final pick: the per-generation `expiryPending` was still deleted by whoever finished last. A's last waiter aborts: its entry is removed at once, but its decode settles only after its cleanup. If B registers in the same generation meanwhile, A's late settle saw its own now-empty map and ran `expiryPending.delete(token)`, dropping B's map. C then started a third decode instead of joining B.

Fix: one `release(entry)` helper used by both `settle` and the last-waiter `finally`. It deletes the entry only when `waiting.get(pendingKey) === entry`, and deletes the generation's map only when `!waiting.size && expiryPending.get(token) === waiting`. Forget, the expiry check, abort and the remember check are unchanged. `docs/tests.md` · Mac iOS profile expiry lookup now states the late-settle rule.

The new synthetic test (in place of a redundant extra) drives the order: A is held at its first `cms`, aborted as the only waiter, and its expiry `rm` cleanup is held; B starts in the same generation and is held at `cms`; A's cleanup is released so A settles; C starts and its ninth `stat` places it at the join decision before B is released. It counts decode starts at `mkdtemp` and asserts two, that B and C both get `f.ends`, and that a fourth lookup is remembered.

Commands and exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0; exit read from the log):

| Check | Exit |
|---|---|
| new test, before the fix | 1 (`C joined B instead of starting a third decode`, `3 !== 2`) |
| new test, after the fix | 0 |
| same, 20 consecutive runs | 0 each (0 failed runs) |
| `node --test mac/test/ios-developer-sign.test.js` | 0 (47/47) |
| `node --test mac/test/stage-ios-ipa.test.js` | 0 |
| `node shared/test/ui-ios-sign.js` | 0 (`ui-ios-sign: ok`) |
| `node --check mac/ios-developer-sign.js` and `node --check mac/test/ios-developer-sign.test.js` | 0 each |
| `node shared/test/iossign.js` | flaky and unrelated (see Unresolved) |

Unresolved: `shared/test/iossign.js` alternated exit 1 (`TypeError: Cannot read properties of undefined (reading 'phone-1')` at line 621) and exit 0 across identical runs, the same pre-existing timing flake the previous receipt records. It requires only `shared/iossign.js`, not the changed module.

---

# Receipt: pin the lock-key same-press gap in kvm-lock.test.js (round 1)

- Worktree: `.t3/worktrees/twindesk/t3-cf264b94-1a5e3a60ae73fb1e`
- Files: `mac/mesh/test/kvm-lock.test.js`, this receipt. No runtime code, no device, no build.
- Interpreter: `~/orca/tmp/node-22.24.0/bin/node` (22.24.0); `NODE_PATH` at an existing checkout's `node_modules` (`ws` 8.18.0), since this worktree has no install.

## Why

Line 159's second `toggleLock()` is the same press as the first only if less than `TOGGLE_GAP_MS` (300) has passed since `lockAt`. The test slept 150 ms and trusted the wall clock; under the parallel sweep the sleep or the scheduling after it took over 300 ms, so the press unlocked and the assertion read `false !== true`. Four isolated runs passed because the machine was not loaded.

## Fix (test only)

`atTime(ms, fn)` pins `Date.now` for one synchronous call and restores it in `finally`. The press runs at `kvm.lockAt + 150`, deterministically inside the 300 ms gap. The mesh still runs on real loopback sockets and real timers; only the debounce reading is pinned. The assertion is unchanged.

## Red/green (exit read from the log)

| Tree | Command | Exit |
|---|---|---|
| Red: unmodified test, the press delayed to `lockAt + 350` (simulated loaded machine) | `node mac/mesh/test/.kvm-lock-red.tmp.js` | 1 (`false !== true` at line 159) |
| Mutant after the fix: pin moved to `lockAt + 350` | `node mac/mesh/test/.kvm-lock-late.tmp.js` | 1 (`false !== true`, the assertion still catches a late press) |
| Green: fixed test, five isolated runs | `node mac/mesh/test/kvm-lock.test.js` | 0 each (4 passed, 0 failed) |
| Syntax | `node --check mac/mesh/test/kvm-lock.test.js` | 0 |

The red and mutant copies were temporary files in the test directory, deleted after the runs; `git status` shows only the test change.

## Docs

None applicable: no doc describes this test's timing, and no product behavior changed. `docs/tests.md` has no kvm-lock row.

## 2026-12-15 · Mac identity startup, entitlement-free (round 1: design and fixture)

**DESIGN** on `t3/mac-identity-startup-design`, base `ae6bef0a` (fork main). Round 1 of a Mac identity startup that needs no Keychain entitlement.

- Worktree: `~/.t3/worktrees/twindesk/t3-987b42aa-6b1cf68e0d268ae2`
- Files: `docs/mac-identity-startup.md`, `mac/test/identity-startup.test.js`, `docs/architecture.md` (Related Documents), `docs/tests.md` (coverage row), this receipt. No runtime file changed. No push, device, build, signing, contact, notification push, stash or delegation.

**Design.** The Mac's identity stays sealed by Electron `safeStorage` in `identity/tls.json` (`encryptedKey`, `certPem`), with no `keychain-access-groups`, provisioning profile, privileged helper, direct Keychain API or `security` command. One readiness promise serves every consumer: the first starts the load, later ones share it, a settled success is reused, and a rejection is kept so a denial is never retried. Direct and Mesh construct no `Server`, `Discovery`, `Mesh` or `Hub` before that gate; on failure there is one dialog and one quit. A denial decrypts once, writes nothing and leaves `tls.json` byte for byte; a legacy key may still start with the saved certificate. Migration publishes the sealed copy, reads it back, decrypts and matches the certificate and fingerprint, and only then removes `key.pem`; a failed check restores the previous copy and keeps the legacy key.

**Preserved.** The existing `safeStorage` `encryptedKey` and certificate (never re-sealed or replaced while the key reads), the stable fingerprint, the legacy migration, single in-flight readiness, no retry or new plaintext on denial, both listeners gated until success, and publish verification with rollback.

**Held keychain-gate.** `t3/keychain-gate` stays held (`HOLD` for `ee1804d9`, follow-up `c1595a6f` in the entries above). Nothing here reads, merges, rebases or modifies it; the helper/profile design is not part of this entitlement-free path.

**Exits (read from the log).**

| Check | Exit |
|---|---|
| `node --check mac/test/identity-startup.test.js` | 0 |
| `node --test mac/test/identity-startup.test.js` (9 tests) | 0 (9 pass) |
| Adjacent: `node --test mac/test/identity-storage.test.js` | 0 (10 pass) |
| Adjacent: `node --test mac/test/startup-order.js` | 0 |
| `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (27 docs, 27 reachable, 0 not) |

**Limits.** No-prompt is not claimed and is unverified: this round never touched the real Keychain, a signed app, the app's data or a real key. The fixture stubs Electron `safeStorage` as a reversible byte transform. It proves control flow, byte preservation, source order and the design models; it does not prove macOS prompt behavior. The readiness gate and the verified publish are design models in the fixture, not runtime code. A real-build verification plan is in the doc.

## 2026-12-15 · Mac identity startup, round 2/3 (design and synthetic model fixes)

**DESIGN** on `t3/mac-identity-startup-design`, base `652df3e2` (round 1). Fixes to the design and its fixture only; no runtime file changed.

- Files: `mac/test/identity-startup.test.js`, `docs/mac-identity-startup.md`, `docs/tests.md` (coverage row), this receipt. `mac/identity.js`, `mac/main.js` and `mac/mesh/main.js` are untouched. No push, device, build, signing, key, contact, stash or delegation.

**In-flight promise.** The doc's `ready()` used `flight ??= new Promise((resolve) => resolve(loadTlsIdentity()))`, whose executor runs the loader before `flight` is assigned, so a synchronous reentry started a second load. The doc and the fixture now publish `flight` first and invoke the loader after. A new design test reenters from inside the loader and asserts one load and the same promise.

**Mesh Discovery ordering.** The mains fixture now checks `discovery = new Discovery(` in `mac/mesh/main.js` too (it was in the `main.js` list only), and `gateProblems` pins the listeners' relative order, not just their position after the gate. The test moves Mesh `Discovery` before the identity load and asserts the check goes red, beside the existing gate-removed mutant; the doc's startup step now lists Mesh `Discovery`.

**Recoverable fallback versus fatal failure.** `docs/tests.md` and the doc now say that a denial with a legacy key is a recoverable fallback on the saved certificate (same fingerprint), while without one it is fatal (one dialog, one quit). A new test against the real `identity.js`: the fallback returns the saved fingerprint and certificate and keeps both files; with no legacy key `loadForStartup` returns null with one dialog and one quit.

**Exits (read from the log).** Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0).

| Check | Exit |
|---|---|
| `node --check mac/test/identity-startup.test.js` | 0 |
| `node --test mac/test/identity-startup.test.js` (11 tests) | 0 (11 pass) |
| Mutant: `readinessGate` back to `flight ??= new Promise(...)` | 1 (1 fail: the reentry shares it) |
| Mutant restored | 0 (11 pass) |
| Adjacent: `node --test mac/test/identity-storage.test.js` | 0 (10 pass) |
| Adjacent: `node --test mac/test/startup-order.js` | 0 (1 pass) |
| `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (27 docs, 27 reachable, 0 not) |

The Mesh `Discovery` reorder mutant is built inside the test from the real source and asserted to produce problems; a green run means the check caught it.

**Limits.** No-prompt is still not claimed and is unverified. The fixture stubs `safeStorage` as a reversible byte transform; this proves control flow, byte preservation, source order and the design models, not macOS prompt behavior.

## 2026-12-15 · Mac identity startup, round 3/3 (full identity, matching fallback)

**DESIGN** on `t3/mac-identity-startup-design`, base `17e5aa98` (round 2). Design and fixture only; no runtime file changed.

- Files: `mac/test/identity-startup.test.js`, `docs/mac-identity-startup.md`, `docs/tests.md` (coverage row), this receipt. `mac/identity.js`, `mac/main.js` and `mac/mesh/main.js` are untouched. No push, device, build, signing, key, contact, stash or delegation.

**Full identity in the readiness example.** The doc's `ready()` now resolves `load(settings)`, not the TLS-only `loadTlsIdentity()`: the flight carries `{ macId, macName, keyPem, certPem, fp }`. Direct and Mesh share one Mac identity, Mesh's `selfId` is `id.macId`, and on a first run `settings.macId` is empty until this load saves it. The design test's identity is now the full object, and both consumers deep-equal it.

**Both main consumers and Mesh selfId.** `gateProblems` takes a consumer list. Both mains must read `macName: id.macName` and `macId: id.macId` after the gate; Mesh also must construct `new Mesh({ selfId: id.macId })`. New mutants: `macId` read from `settings`, and Mesh `selfId` from `settings.macId`, each asserted to make the check red. The gate-removed and Discovery-reordered mutants are kept.

**Matching legacy key only.** The doc now says a legacy fallback requires a key that matches the saved certificate. A mismatched key is refused by `checkedIdentity`, startup is fatal (one dialog, one quit), and the file is kept. New test against the real `identity.js` with the synthetic `safeStorage`: a different generated key on disk plus a denied decrypt -> `load` throws `does not match`; `loadForStartup` returns null with one dialog and one quit; `tls.json` is byte-identical; the key file is kept; and the saved identity still opens once access returns. The matching-key fallback test is unchanged.

**Preserved.** The reentrancy test, the one-flight/denial test, the startup-quit model, the verified publish model and the Discovery ordering checks keep their intent; the mains test only gained the consumer assertions.

**Exits (read from the log).** Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0).

| Check | Exit |
|---|---|
| `node --check mac/test/identity-startup.test.js` | 0 |
| `node --test mac/test/identity-startup.test.js` (13 tests) | 0 (13 pass) |
| Adjacent: `node --test mac/test/identity-storage.test.js` | 0 (10 pass) |
| `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (27 docs, 27 reachable, 0 not) |

The four source-scan mutants and the design mutants are built in memory inside the test from the real source and asserted to be caught; a green run means each went red.

**Limits.** No-prompt is still not claimed and is unverified. The fixture stubs `safeStorage`; the readiness gate and the verified publish remain design models, not runtime code.

---

# Receipt: pop-up pause strings in every catalog (round 2, SubQ writer)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-c011378c-4ba1fe7de4557252`
- Branch head before this commit: `23b519c0`; this receipt is committed with the change it describes
- Files: `shared/lang/{en,zh-CN,zh-TW,ru,tr,pt-BR,de,es,he}.js`, this receipt. No product code, no behavior change, nothing pushed.

## Scope

The four pop-up pause strings `shared/ui-notifrules.js` uses at lines 45-50 were absent from every catalog:

- `Pause pop-ups`
- `Resume pop-ups`
- `Paused until you resume or TwinDesk restarts: Recent and Messages still get everything`
- `For this session only: nothing is saved, and Recent and Messages keep getting everything`

Each is now in `shared/lang/en.js` and in all eight supported catalogs (`zh-CN`, `zh-TW`, `ru`, `tr`, `pt-BR`, `de`, `es`, `he`), translated and placed at the matching alphabetical spot. Every other entry is untouched. The catalogs are data wrappers, so no page, test or runtime changed.

## Exits (read from the log; pinned Node 22.24.0)

| Check | Exit |
|---|---|
| `node shared/test/i18n.js` | 0 (`3913 catalog entries passed`) |
| `node shared/test/notif-pause.js` | 0 (`notif-pause ok`) |
| `lang-pick`, `i18n-callaudio`, `i18n-mac`, `i18n-mac-features`, `i18n-mac-general`, `i18n-mac-shell`, `mac-i18n`, `i18n-player-owners`, `i18n-phone-errors`, `i18n-hud`, `i18n-callpop-owner`, `i18n-update-notifications`, `traymenu`, `android-i18n`, `ios-i18n`, `web-i18n` | 0 each |
| `node --check shared/lang/*.js` | 0 each |

## Limits

- The translations are the writer's, not a native speaker's; `TRANSLATIONS.md` invites native review of the wording.
- No notification was shown, no contact or device was touched, and no build, signing or push ran.
- Data-only change: no documented behavior became false, so `docs/tests.md` gained no row.

---

# Files page iPad polish (TwinDesk writer 5/8, round 1/3)

- worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-b897324c-24b46bd4051ff6cc`
- branch: `t3/ipad-files-polish`, base `0e4afed0` (`ios: specify the UIKit mask type for the orientation request`)
- head: this receipt's commit
- scope: `ios/TwinDesk/UI/FilesView.swift`; this receipt and `docs/tests.md`; new `ios/test/run-files-view.py`. No other file.
- direction: iPad Files polish. `FilesView` is shared by iPhone and iPad, so the compact iPhone layout changed too: the page now uses `PageScroll`, the send actions stack at an accessibility size, the Received path and copied-file name wrap instead of clipping, and a transfer row wraps. Permissions, pickers, transfer calls and `ShareDestinationSheet` are unchanged. No push, no device, no install, no signing.

## Verified issue (read from the code)

- `FilesView` wrapped its own `ScrollView` and never set `pageWide`, so `Columns` always took its one-column branch (`pageWide` defaults false in `Glass.swift`) even on a wide iPad. After `b1d016ca` made `Columns` measure the page, this page was the one left out.
- `Text(b.name).lineLimit(1)` tail-truncated a 200-unit name, hiding its extension. The state and Cancel shared one `HStack` with no size priority, and the two send actions shared one `HStack` at every type size.

## Change

- `PageScroll` measures the page, so a resized Split View re-measures: `Columns` goes two-wide only when the page is wide and the text is not an accessibility size. An upright iPad beside its sidebar keeps one column.
- The send actions stack at an accessibility size, so both stay fully labelled; below it they stay side by side.
- A transfer name gets two lines and middle truncation. `ViewThatFits` keeps the state and Cancel beside it while they fit and moves them under it otherwise; both are `fixedSize`, and Cancel grew from mini to small. The Received path and a copied-file name are no longer clipped to one line.

## Checks (exit read from the log)

| Command | Exit | Result |
|---|---|---|
| `python3 ios/test/run-files-view.py` | 0 | 19 stub checks and 8 source pins: send row HStack/VStack by type size with both labels; whole 194-unit name in both row variants; `lineLimit(2)`; middle truncation; Cancel twice, each cancelling `out-1`; no Cancel for a finished or incoming batch; Done/Failed/Cancelled; count note; progress 0.25; the state percent is truncated (`Int(progress * 100)`), not rounded |
| `xcrun swiftc -parse -swift-version 5 ios/TwinDesk/UI/FilesView.swift` | 0 | syntax only |
| `node shared/test/ios-i18n.js` | 0 | 1193 texts in 8 languages, placeholders checked; the page adds no new `tr()` key |

## Visual limits

No Xcode build, simulator or device was used (no heavy build, no device input). No screenshot, Split View resize, VoiceOver, dynamic-type render or live file transfer was exercised; the stub records construction, not layout. The full app compile, the rendered page at 320 pt and accessibility sizes, and a real transfer remain unverified here and are the next reviewer's check.

---

# Files page iPad polish (round 2/3)

- worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-b897324c-24b46bd4051ff6cc`
- branch: `t3/ipad-files-polish`, base `9e1e1b60` (round 1)
- head: this receipt's commit
- scope: `ios/TwinDesk/UI/FilesView.swift`, `ios/test/run-files-view.py`, `docs/tests.md`, this receipt. No other file.
- direction: round-2 review findings only. The round-1 rows, pins and the transfer layout are preserved. No push, no device, no install, no signing.

## Findings and change

- **Received folder caption.** Round 1 added `.lineLimit(2)` to `Text(tr("Files › On My {device} › TwinDesk"))`. German is `Dateien › Auf meinem {device} › TwinDesk`, and the destination is the last word, so at an accessibility size in a 320 pt column it wrapped past two lines and the tail (the destination) was truncated away. The limit is removed; the caption keeps `.multilineTextAlignment(.leading)` and wraps as far as it needs.
- **Fixture did not pin the page.** `run-files-view.py` extracted only the row helpers into stubs, so a return to a bare `ScrollView` or a re-added caption limit still passed. It now extracts the real `FilesView` body and pins `PageScroll(title: tr("File Sharing"))` and the Received caption's modifier chain: no `lineLimit`, leading alignment kept. Mutants for both fail.
- **Round-1 receipt corrected.** It said 17 stub checks; the fixture has 19. It said the compact iPhone layout was unchanged; `FilesView` is shared by iPhone and iPad, so `PageScroll`, the accessibility stacking, the wrapping Received path and copied-file name, and the transfer row changed there too. Only permissions, pickers, transfer calls and `ShareDestinationSheet` did not.
- **Percent wording.** `transferState` uses `Int(b.progress * 100)`, which truncates (0.999 shows 99%). `docs/tests.md` and the fixture label now say truncated, not rounded.

## Checks (exit read from the log)

| Command | Exit | Result |
|---|---|---|
| `python3 ios/test/run-files-view.py` | 0 | 19 stub checks and 10 pins: every round-1 row, plus the page pinned to `PageScroll` and the Received caption pinned to no line limit with leading alignment |
| Mutant: `.lineLimit(2)` back on the Received caption | 1 | `FAIL: the Received folder caption has a line limit` |
| Mutant: `PageScroll(title: tr("File Sharing"))` → `ScrollView` | 1 | `FAIL: the files page is measured by PageScroll (page lost ...)` |
| `xcrun swiftc -parse -swift-version 5 ios/TwinDesk/UI/FilesView.swift` | 0 | syntax only |
| `node shared/test/ios-i18n.js` | 0 | 1193 texts in 8 languages, placeholders checked; no new `tr()` key |

## Visual limits

No Xcode build, simulator or device was used (no heavy build, no device input). The fixture records construction and the production modifier chain, not layout: the 320 pt German render, Split View resize, VoiceOver and a live transfer remain unverified here.

---

# Files page iPad polish (round 3/3)

- worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-b897324c-24b46bd4051ff6cc`
- branch: `t3/ipad-files-polish`, base `5fca79e5` (round 2)
- head: this receipt's commit
- scope: `ios/test/run-files-view.py`, this receipt. No runtime file. No push, no device, no install, no signing.

## Finding and change

- **Fixture gap.** `modifiers_after` began its chain on the line *after* the pinned caption, so `.lineLimit(2)` appended directly to `Text(tr("Files › On My {device} › TwinDesk", ...))` on the same line still passed. Round 2's mutant put the limit on its own line, which the fixture did catch.
- `modifiers_after` now starts the chain with whatever follows the pinned expression on its own line, then keeps the modifier lines under it. The caption check joins the chain and looks for `.lineLimit` anywhere, so a cap on the same line, on a following line, or with any argument fails; leading alignment is matched in the same joined text. The real source has neither a limit nor a same-line modifier.

## Checks (exit read from the log)

| Command | Exit | Result |
|---|---|---|
| `python3 ios/test/run-files-view.py` (real source) | 0 | 19 stub checks and 10 pins, including `the Received folder caption wraps without a line limit` |
| Mutant: `...Device.word]))).lineLimit(2)` on the caption line | 1 | `FAIL: the Received folder caption has a line limit` |
| Same mutant against the round-2 fixture (`git show HEAD:ios/test/run-files-view.py`) | 0 | the gap: it printed `ok: the Received folder caption wraps without a line limit` |
| Mutant: `.lineLimit(2)` on the next line | 1 | `FAIL: the Received folder caption has a line limit` |

## Visual limits

No Xcode build, simulator or device was used (no heavy build, no device input). This round changes only the fixture: the 320 pt German render, Split View resize, VoiceOver and a live transfer remain unverified here.

## 2026-12-15 · iPhone Duo Home control row

- Branch: `t3/iphone-duo-home-layout`, base `0e4afed0` (fork main).
- Head: this commit (the receipt is committed with it).
- Writer 3/8, round 1/3. Owned file: `ios/TwinDesk/UI/HomeView.swift`; no other writer's file was touched.

### Affected screen

iPhone and iPad Overview (Home): the computer controls card, shown while connected with volume or lock. On iPhone Duo that is the cover display's single column and the inner display's two-column Home; the iPad draws the same card.

### The concrete issue

`controls` put Lock, Sleep and Focus in one fixed `HStack`. A narrow column (the Duo cover, or the roughly 384 pt column of its two-column Home) at a large Dynamic Type size has less width than the three capsule labels need, so SwiftUI squeezes the labels to ellipses instead of moving a control. The iPad had the same row with no fallback.

### The fix

The three buttons moved to one `@ViewBuilder controlButtons` group. `ViewThatFits(in: .horizontal)` draws it as the existing `HStack` first and as a leading `VStack` when it does not fit. No control, action, label or condition changed; the iPad keeps the row whenever it fits and stacks only when it would squeeze.

### Evidence

- `node shared/test/ios-home-control-row.js` exit 0.
- The same test with the `ViewThatFits` wrapper mutated back to the plain `HStack`: exit 1 (`the control row must try the buttons side by side, then under one another`); the file was then restored byte for byte.
- `xcrun swiftc -parse ios/TwinDesk/UI/HomeView.swift` exit 0 (syntax only, no typecheck).
- `node shared/test/a11y-transport-labels.js` exit 0.
- `node shared/test/search.js` exit 0.

### Visual limits

No device, simulator, render, screenshot, Dynamic Type size or VoiceOver was exercised. The source check proves the structure, not the pixels, and the full Xcode build was not run (a heavy build). The Duo's folded and unfolded poses, and the iPad split view, were not seen; the foldable checks in `docs/tests.md` remain for a device run. No push, no device, no install.

---

# Receipt: a held Delete removes one Home tile (post-integration regression on f7f1ebbf)

- Worktree: this one (`t3-a80ee469`), base `f7f1ebbf` (Keep keyboard focus on visible Home tiles during customization)
- Files: `shared/ui-device-parts.js`, `shared/test/device-tiles-keyboard.js`, `docs/tests.md`, this receipt. No device, input, signing, push or delegation.

## Why

After `f7f1ebbf`, a removal redraws the tiles and focuses the next drawn tile. A held Delete or
Backspace keeps repeating its keydown, and each repeat now targets that newly focused tile, so one
hold could remove several tiles in a row. A repeat is the same physical press, not a new one.

## Fix

In the tile's keydown handler, Delete and Backspace still `preventDefault` (so Backspace never
navigates), but a repeat (`e.repeat`) removes nothing. The first keydown of a press has
`repeat: false`, so a separate press still removes the next tile. Arrow handling and every modifier
guard are unchanged.

## Tests

`shared/test/device-tiles-keyboard.js` adds, for both Delete and Backspace: a press removes the
focused tile and focuses the next; a repeat on that next tile removes nothing and keeps the focus;
a separate press removes again. A second case removes the last drawn tile (an undrawn one saved
between), checks the focus falls back to the previous drawn tile, and checks a repeat there removes
nothing before a separate press empties the grid and focuses Rows.

| Check | Command | Exit |
|---|---|---|
| Red (before the fix) | `node shared/test/device-tiles-keyboard.js` | 1 (`Delete: an auto-repeat removes no further tile`: actual `['c']`, expected `['b', 'c']`) |
| Green (after the fix) | `node shared/test/device-tiles-keyboard.js` | 0 (`device-tiles-keyboard: keyboard reorder, removal and focus retention passed`) |
| Related shared suites | `node shared/test/device-overview-top.js`, `profile-apps-visibility.js`, `phone-apps-ui.test.js`, `i18n-mac-features.js` | 0 each |

`docs/tests.md`: the Mac Home tiles keyboard row now states the one-tile-per-hold rule and the
fallback repeat case.

## 2026-12-15 · Expired signing card

Writer 2/8, round 1/3, on `0e4afed0`, branch `t3/polish-mac-signing-panel`. Some claims below are corrected in the round-2 receipt at the end of this file. Head: this commit, on top of `0e4afed0`.

### What changed

- `shared/ui-ios-sign.js`: the Expired card is marked `ios-expired`. Labels, consent, the Apple ID and password fields, their clearing, and every signing action are unchanged.
- `mac/control.css`: rules scoped to `.ios-expired`. A row wraps, its text column may shrink, and its fields and buttons wrap instead of pushing past the card edge. Buttons keep the native `.btn` look; only their text may wrap.
- `mac/dev/ios-sign-expired.html`: a dev fixture that renders the real card through the real page code, with a stand-in UI kit and forced German copy, at 320, 484 and 760 px, plus the not-seen and saved-session states at 484 px.
- `shared/test/ui-ios-sign.js`: asserts the Expired card carries the `ios-expired` hook.
- `docs/tests.md`: the Mac iOS signing identity row records the hook.

### Evidence

- `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-ios-sign.js` (the `.node-version` pin): exit 0, `ui-ios-sign: ok`.
- Fixture rendered in Chrome through `agent-browser` at a 1500×1400 viewport. At 320 px on the base, the Apple ID and password fields and the second button were cut off at the card edge. After the change, both fields and both long German buttons wrap inside the card. 484 px (the minimum Mac window's content width: 760 − 220 sidebar − 56 page padding) and 760 px keep the native label-left/control-right row. Screenshots kept in `~/orca/tmp/ios-sign-fixture/`.

### Limitations

- The wrapping is verified by rendering the fixture, not by the Node test; the test pins only the class hook the styling selects.
- German copy stands in for long translations; no other language was rendered, and only the light appearance was.
- No live Mac window was resized, and no device, input, account, signing, network or heavy build was used.

## 2026-12-15 · Expired signing card, round 2

Writer 2/8, round 2/3, on `2785c9ab`, branch `t3/polish-mac-signing-panel`. Head: this commit, on top of `2785c9ab`.

### Why

Round 1 scoped the `.ios-expired` rules to `mac/control.css`, which only the Direct window loads. The Mesh window loads `mac/mesh/control.css` and `mac/mesh/control-pages.css`, so Mesh never got the wrapping.

### What changed

- `mac/control-layout.css`: the `.ios-expired` rules, moved here from `mac/control.css`. Both `mac/control.html` (Direct) and `mac/mesh/control.html` (Mesh) link this sheet after their own, so one rule set serves both windows. New rule `.ios-expired .row .controls:empty { display: none; }`: an empty controls cell was growing and taking width from the hint.
- `mac/control.css`: the block removed.
- `shared/ui-ios-sign.js`: the comment names `mac/control-layout.css`.
- `mac/dev/ios-sign-expired.html`: the fixture takes `?mode=direct` (default) or `?mode=mesh`, loads both windows' real stylesheet sets and applies the chosen one with `media`, always with `mac/control-layout.css`. It renders the real card with a long device name (`Annas iPhone 15 Pro Max von der Arbeit`), German copy and a long Apple ID address in the fields and in the saved-session hint, at 320, 484 and 760 px plus the not-seen and saved-session states.
- `shared/test/ui-ios-sign.js`: asserts `.ios-expired .row` and the `:empty` rule are in the layout sheet, that `mac/control.css` has no `.ios-expired`, and that both windows link the layout sheet.
- `docs/tests.md`: the Mac iOS signing identity row says the wrapping lives in the layout sheet both windows load.

### Corrections to the round-1 receipt

| Round 1 said | What was observed |
|---|---|
| "its text column may shrink" | Understated. In Mesh, with no rules, the 320 px action row squeezed the hint to 47 px and the row grew to 303 px tall. In Direct, the empty controls cell grew and left the hint 219 px of a 294 px row. Both are fixed; the hint now gets 294 px in both modes at 320 px. |
| "both fields and both long German buttons wrap inside the card" | There is one button, not two. The card shows `Refresh all` (or `Sign in and refresh all` when typing) when the device is seen, and `Search again` when it is not; they are mutually exclusive. Both fields show together only in the typed Apple ID form, and are hidden with a saved session or when the device is not seen. |
| "only the light appearance was" rendered | True of round 1. This round renders light and dark for both modes and confirms the dark tokens apply (body `#1e1e1f`, muted text `#98989d`). |
| "484 px (the minimum Mac window's content width: 760 − 220 sidebar − 56 page padding)" | Not asserted as a minimum. The sidebar is 200 px in `mac/control-layout.css`, so that arithmetic is stale, and the window's minimum width is 760 px (`mac/main.js`). 484 is a stress width, as the fixture now labels it. |

### Evidence

`~/orca/tmp/node-22.24.0/bin/node` is the `.node-version` pin.

| Check | Command | Exit |
|---|---|---|
| UI fixture, green | `node shared/test/ui-ios-sign.js` | 0 (`ui-ios-sign: ok`) |
| Mutant: rules put back in `mac/control.css` | the same, rules moved back | 1 (`did not match /\.ios-expired \.row \{/` on the layout sheet) |
| Mutant: `:empty` rule removed | the same | 1 (`did not match /\.ios-expired \.row \.controls:empty \{ display: none; \}/`) |
| Syntax of both changed JS files | `node --check` | 0 each |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`26 reachable, 0 not`) |

Rendered in Chrome through `agent-browser` at a 1500×1400 viewport. After the change Direct and Mesh measure identically: at 320 px the header row is 131 px tall with the hint at 294 px and the controls cell at 0, the two field rows are 95 px with a 260 px input, and the action row is 98 px with one 231 px button; at 484 px the action row is 95 px with the hint at 189 px and one 259 px button; at 760 px the field rows are one line. No row has horizontal overflow (`scrollWidth === clientWidth`) at any width. Screenshots: `~/orca/tmp/ios-sign-fixture-r2/{direct,mesh}-{light,dark}.png`.

Corrected in the round-3 receipt at the end of this file: at 484 px the 259 px is the controls cell; its visible button is 231 px.

### Limitations

- The wrapping is verified by DOM measurement and screenshots in Chrome, not by the Node test; the Node test pins the class hook and the sheet placement.
- No live Mac window or Electron app ran, so the widths are fixture stage widths. 484 is a stress width, not the asserted minimum.
- German stands in for long translations; no other language was rendered.
- Dark appearance was forced through `prefers-color-scheme` in Chrome; the app follows the OS.
- No device, input, contact, account, signing, network or heavy build was used, and nothing was pushed.

## 2026-12-15 · Expired signing card, round 3

Writer 2/8, round 3/3, on `94d5b937`, branch `t3/polish-mac-signing-panel`. Head: this commit, on top of `94d5b937`. No production change.

### Why

Round 2's measured sentence named the 484 px controls cell's width as the button's. It also left the layout evidence as a screenshot judgement; this round makes it a repeatable check over the existing fixture.

### Correction to the round-2 measurement

| Round 2 said | What was measured (Chrome, fixture stage) |
|---|---|
| "at 484 px the action row is 95 px with the hint at 189 px and one 259 px button" | At 484 px the action row's hint is 189 px (188.7), its controls cell is 259 px (259.3) and its visible button is 231 px (230.6). The 259 was the controls cell, not the button. The button is the same 231 px at 320 and 760. |

The hint figure and the 259 px cell were right; only the button's width was misattributed. Direct and Mesh still measure identically.

### What changed

- `mac/dev/ios-sign-expired.html`: `?check` measures each rendered stage (stage, card, card overflow, and per row its scrollWidth against clientWidth, hint, text, controls and every button width) and writes JSON to `#layout-check`. It renders and sends nothing.
- `mac/dev/ios-sign-layout-check.js` (new): runs that page in headless Chrome for `?mode=direct` and `?mode=mesh` with no npm dependency, and fails when a row overflows its box, the card overflows its stage, the action row loses its hint, controls cell or visible button, a button is wider than its controls cell, or Direct and Mesh differ at 320, 484 or 760 px. `CHROME` overrides the browser path.
- `docs/tests.md`: the Mac iOS signing identity row records the layout check, and the command list says how to run it and that it needs Chrome.

### Measurements at the required widths (Direct = Mesh)

All rows at every width have `scrollWidth === clientWidth` (overflow 0), and the card never overflows its stage. The action row, the last row of the card:

| Width | Hint | Controls cell | Visible button |
|---|---|---|---|
| 320 | 294 | 294 | 231 (230.6) |
| 484 | 189 (188.7) | 259 (259.3) | 231 (230.6) |
| 760 | 327 (326.7) | 397 (397.3) | 231 (230.6) |

### Exits (read from the logs)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (the `.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Layout check, green | `node mac/dev/ios-sign-layout-check.js` | 0 (`ok: no row of the Expired card overflows at 320, 484 or 760 px, in Direct and Mesh`) |
| Mutant: the hint cannot wrap | the same, `.ios-expired .row .hint { white-space: nowrap; }` added to `mac/control-layout.css` | 1 (16 failures, first `direct f1 row 1: overflows its box by 938 px`) |
| Mutant: the `.ios-expired` rules removed | the same | 0, see Limits |
| No Chrome | `CHROME=/nonexistent/chrome node mac/dev/ios-sign-layout-check.js` | 2 (`skip: no Chrome at /nonexistent/chrome; set CHROME=<path>. Nothing was checked.`) |
| Syntax | `node --check mac/dev/ios-sign-layout-check.js` | 0 |
| UI fixture | `node shared/test/ui-ios-sign.js` | 0 (`ui-ios-sign: ok`) |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

The mutant edit was reverted; `git diff --exit-code -- mac/control-layout.css` was clean afterwards.

### Limits

- The check measures overflow and structure; it does not assert the exact pixel values above. They depend on Chrome, its font, and the platform, and are recorded here as the reviewed measurement.
- With the `.ios-expired` wrapping rules removed the check still exits 0: the base flex row squeezes the hint (53 px at 320 in Mesh) instead of overflowing. It is a guard against real overflow, not a regression test of the wrapping itself; `shared/test/ui-ios-sign.js` pins the rules' presence and sheet.
- Chrome must be installed. Without it the check skips with exit 2, so a green run is the only run that proves anything. It is not in hosted CI.
- Only the light appearance and the fixture's German copy were measured, at fixture stage widths, not in a live Mac window or Electron app.
- No device, input, contact, account, signing, network or heavy build was used, and nothing was pushed.

---

# Receipt: an expired phone's notice while a healthy one is selected, round 2 (verification)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-25e86d0f-892b1d7c3cbf53f4`
- Branch: `t3/fix-expiry-notice-delivery`, round-1 code head `62a780d5`
- Head: this commit (the receipt is committed with it)
- Files: `shared/test/iossign.js`, `docs/tests.md`, this receipt. No product code changed in this round.
- Direction: complete the missing receipt with evidence, and verify the round-1 claims. No real notification, device, signing, contact message, stash, push, delegation or heavy build.

## Why

`62a780d5` changed `shared/iossign.js::_sayExpired` so a healthy selected phone no longer hides another known phone's expired TwinDesk. It carried no `receipt.md`, and its claim rested on one other expired phone.

## Verified (synthetic fixtures, `shared/test/iossign.js`)

- Several non-selected expiries at once: healthy selected phone, two known phones expired (one listed by this computer, one only remembered). Each is said once, in a stable order, with `seen: true` for the listed one and `seen: false` for the absent one, one `cfg.told` entry per device; a second pass says none, and the selection and the page's expired card do not move.
- Legacy per-device dedup: a saved `told` string (`"udid expires"`) is read as that device's entry only, so it silences its own phone while another expired phone is still said; the legacy entry is kept beside the new ones and a newer expiry on the legacy phone is a new notice.
- Consent and run gates: with the feature switched off, a changed expiry says nothing.
- Selection, revive, signing and refresh behavior: untouched by this round; the round-1 file is unchanged.

## UI check (`shared/iossign-host.js::showExpired`)

- The notice names the device from the event (`TwinDesk has expired on {device}`), and a nameless one falls back to "your iPhone or iPad"; two events keep two titles.
- `seen` chooses the body: click-to-refresh when this computer lists it, connect-by-cable when it does not.
- Showing the notice opens nothing. A click calls `open()` once, with no device argument, so the notice cannot switch the selected target; the Mac renderers' `open` is `goTab('iossign')`.
- Safe refusal: an unsupported `Notification`, a throwing constructor or a throwing `open` is swallowed (`null` / no throw), and nothing opens.
- A revive for a named device that has left is still refused by the signer (existing fixture): the page cannot sign another device instead.

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Signer fixture | `node shared/test/iossign.js` | 0 (`iossign: ok`) |
| Signing page | `node shared/test/ui-ios-sign.js` | 0 (`ui-ios-sign: ok`) |
| Headless install contract | `node shared/test/iossign-headless.js` | 0 (`iossign-headless: ok`) |
| Keyring | `node shared/test/iossign-keyring.js` | 0 (`iossign-keyring: ok`) |
| Syntax | `node --check shared/test/iossign.js` | 0 |
| Reachability (docs row edited) | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Mutants (each applied alone, run, then reverted; all exit 1)

| Mutant | Caught by |
|---|---|
| `_sayExpired` back to one device (`[this._expired('')]`) | `each other phone’s expiry is said, offline as not seen` |
| the legacy string no longer read | `the legacy shape still remembers A` (the older fixture) |
| `showExpired` body always the seen one | `not seen now: connect first` |

## Docs corrected

`docs/tests.md`, Mac iOS signing identity row: it now also says that while the selected phone's own TwinDesk is expired, only its notice is said in that pass. The round-1 code considers other phones only when the selection has no expired TwinDesk; the row's earlier "each device's expiry is notified once" did not state that limit.

## Limits

- The selected phone's own expiry still wins that pass: another phone's expiry waits until the selection is healthy, changes, or a later pass. This round records it; it does not change it.
- The round-1 commit message says the selected device is kept "first"; the code keeps it as the only one in that pass.
- `seen` is picker eligibility (round 3): in Apple ID mode a device is seen only when it has a usbmuxd id, the same test the picker uses; a remembered but absent phone, or a cached CoreDevice record without one, is `seen: false`. In developer mode `_sayExpired` returns early, so the roster's offline rows are not involved.
- The UI check is a synthetic `Notification` class, not the Electron one: no real notification was shown. The click opens the signing page and names no device; whether that page shows the notified phone is the page's selection, not the notice's.
- No device, signing, contact message or push ran. The fixture did start the release lookup's request to GitHub (`api.github.com`) on each rig; whether that egress succeeded is unknown, since its result is swallowed. Round 3 stubs the lookup on the class, so later runs make no request.

---

# Receipt: expiry notice seen state mirrors the picker, round 3 (SubQ writer FIX)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-25e86d0f-892b1d7c3cbf53f4`
- Branch: `t3/fix-expiry-notice-delivery`, base `874801c0` (round 2)
- Head: this commit (the receipt is committed with it)
- Files: `shared/iossign.js`, `shared/test/iossign.js`, `docs/tests.md`, this receipt. No push, no device, no signing, no build, no real notification.

## Finding

In Apple ID mode (`this.developer` present, not local), the picker offers a device only when it has a usbmuxd id: `_udid` builds `have` from `this.devices.filter((d) => !this.developer || d.muxUdid)`. A cached CoreDevice record with no `muxUdid` is listed but cannot be selected. The expiry notice's `seen` was computed from the raw device list (`this.devices.some(...)`), so that phone's notice said "click to refresh" while the page could not select it.

## Change

`_offered()` is now the one definition of picker eligibility (`!this.developer || d.muxUdid`). `_udid` builds `have` from it, and both `_expired`'s fallback and `_sayExpired`'s per-device `seen` use it. No other behavior changed.

## Tests (exit read from the log)

`shared/test/iossign.js` gained a synthetic Apple ID rig (a stub developer, healthy A with `muxUdid`, expired cached B without one): B is not offered, its notice is `seen: false`; after B gains a `muxUdid` the new expiry is `seen: true`. The rig also stubs `_release` on the class, so no rig calls GitHub.

| Check | Command | Exit |
|---|---|---|
| Signer fixture, after the fix | `node shared/test/iossign.js` | 0 (`iossign: ok`) |
| Mutant: `seen` back to `this.devices.some(...)` | same | 1 (`not selectable: not seen, so no click-to-refresh`, actual `true`) |
| Restored | same | 0 |
| Signing page | `node shared/test/ui-ios-sign.js` | 0 (`ui-ios-sign: ok`) |
| Headless install contract | `node shared/test/iossign-headless.js` | 0 (`iossign-headless: ok`) |
| Keyring | `node shared/test/iossign-keyring.js` | 0 (`iossign-keyring: ok`) |
| Syntax | `node --check shared/iossign.js`, `node --check shared/test/iossign.js` | 0 each |

## Limits

- Synthetic rig with a stub developer; no real device, notification, signing, account or contact was touched.
- `_offered()` mirrors `_udid`'s `have`; the two can no longer disagree, but a future picker rule must be put in `_offered()` to stay mirrored.
- The page still lists the cached CoreDevice row; only its selectability and the notice's `seen` are aligned. A phone the picker cannot offer gets the cable hint, not the refresh form.
- The release lookup is stubbed on the class for the whole fixture; no GitHub request is made. Nothing is pushed.

---

# Receipt: Photos day headings are accessible headings (round 1/3)

- worktree: this checkout
- branch: `t3/photos-date-heading-accessibility`, base `043bbfb2`
- files: `shared/test/ui-media.js`, `docs/tests.md`, this receipt. No product code, no push, no device.

## Check

`dayHeading()` in `shared/ui-media.js` already sets `role="heading"` and `aria-level="2"` on every
date label (`shared/ui-media.js:490-497`), and the page title is an `h1` (`mac/ui-start.js:104`),
so level 2 matches the page hierarchy. The day-heading test checked grouping only, not the ARIA,
so a screen-reader regression could have passed.

## Change

`shared/test/ui-media.js`: the day-heading test's `headingSemantics()` asserts `heading:2` on the
three headings, and `heading:2` again on the one heading left after the merge. `docs/tests.md`
row "Photos day headings" now states the heading semantics.

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Green | `node --test shared/test/ui-media.js` | 0 (15 tests, 15 pass, 0 fail) |
| Mutant: `role`/`aria-level` removed from `dayHeading()` | the same | 1 (`AssertionError: each date label is a level-2 heading`) |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 26 files, 26 reachable, 0 not`) |

## Unresolved

The ARIA is checked in the synthetic DOM only; no screen reader, real photo, device or input ran.

---

# Receipt: the input lane's first-move check is deterministic

- Branch: `t3/deterministic-kvm-lane-test` (from fork main `f7f1ebbf`)
- One commit: the test and this receipt.
- Test-only: `shared/test/inputlane-kvm.js`; `shared/test/inputlane.js` untouched.

## Why

`shared/test/inputlane-kvm.js:118` asserted that the first MOVE reached B in
under 30 ms, on the premise that the WSS copy takes 40 ms. Under load the lane
delivery alone can take longer than 30 ms while still being the lane, so the
check failed for a machine that was merely busy.

## What changed

The wall-clock assertion is gone. For the probe the test holds every WSS
delivery (`a.link.sendToClient` queues instead of delivering), sends one MOVE,
and waits for it to land. The WSS is what would carry the move if the lane
were down, so landing with the WSS held proves the lane carried it. Held
messages are delivered again afterwards, and the assertion also checks that no
MOVE was ever queued on the WSS. Loss (30%), the real loopback lanes and the
WSS-fallback scenarios stay in the test as they were.

## Baseline (the old check under a controlled stall)

A temporary copy restored the old assertion and added a 50 ms synchronous
stall after the move (the load the 30 ms budget assumed away):

| Check | Command | Exit |
|---|---|---|
| Old under-30 ms assertion + 50 ms stall | `node shared/test/inputlane-kvm.old.tmp.js` | 1 (`AssertionError: a move gets there on the lane, not the 40 ms WSS (53 ms)`) |
| New proof + the same 50 ms stall | `node shared/test/inputlane-kvm.new.tmp.js` | 0 (`inputlane-kvm: ok`) |

A second negative control stubbed `b.kvm.laneIn.move` (the lane delivers but
the move is never applied), with the WSS held: exit 1, `Error: timed out`. Its
temporary copy also completed the `drop` mock with `cancelDrag`, which the 3 s
driven timeout touches; that is not in the committed file.

## Tests (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the
`.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Syntax | `node --check shared/test/inputlane-kvm.js` | 0 |
| The suite, five runs | `node shared/test/inputlane-kvm.js` | 0 each (`inputlane-kvm: ok`) |
| The suite under 8 busy loops | `node shared/test/inputlane-kvm.js` | 0 (`inputlane-kvm: ok`) |
| The lane's own suite | `node shared/test/inputlane.js` | 0 (`inputlane: ok`) |

`docs/protocol.md` lists the test by name and makes no claim the change makes
false, so it is unchanged.

## Limitations

- No device, no input, no contacts, no signing; nothing pushed, stashed or
  delegated.
- The proof covers that the first move came on the lane rather than the WSS;
  the rest of the suite still covers loss, ordering and the WSS fallback.

## 2026-12-15 · Phone Photos paging cost (performance follow-up on bc2a7e66)

- Worktree `~/.t3/worktrees/twindesk/t3-90c46086-649d57b1597e20f8`, branch `t3/photos-pagination-performance`, base `bc2a7e66`.
- Scope: `shared/ui-media.js`, `shared/test/ui-media.js`, `docs/tests.md`, this receipt. No push, device, input, build, signing, contacts, real photos, stash or delegation.

**Why.** The phone Photos page was profiled with synthetic libraries in the suite's fake DOM (node 22.24.0, `TZ=America/Los_Angeles`). Two costs grew with the whole loaded library on every page instead of with the page: `paint()` walked every tile to set its chosen class, and `loadedDays()` re-formatted the date label of every loaded day while Select mode was on. Neither shows with a small library.

**Measurements** (80 pages of 120 = 9,600 items unless said otherwise; wall times are noisy under GC, the operation counts are exact):

| Scenario | Before | After |
|---|---|---|
| Not selecting, class toggles over the whole load | 388,960 | 160 |
| Not selecting, total wall / last page wall | 4,175 ms / 145.8 ms | 1,201 ms / 2.1 ms |
| Selecting (4,800 days), one repaint after the load | 859.8 ms | 19.8 ms |
| Selecting, total wall | 43,737 ms | 8,324 ms |
| Selecting, 40 pages, total wall | 13,362 ms | 4,252 ms |
| Removing 500 items from 9,600: `classList.contains` in the prune | 50,550 | 50,550 (unchanged, linear) |
| Removing 500 items: class toggles | 9,102 | 2 |

Removal was already linear per reply: `drop()` filters the list once, `pruneDayHeadings()` makes three passes over the grid, and each batch removes its own tiles and headings. No removal change was needed.

**What changed.**

1. `paint()` keeps `paintedChosen`, the set the tiles show, and adds or removes only the ids that differ. `chosen` is still capped at 300, so a repaint is bounded by the selection, not by the loaded library. Every mutation of `chosen` is still followed by `paint()`, and `reset()` clears the set with the tiles.
2. `dayLabelFor(key, at)` caches one label per local day key; `dayHeading()` and `loadedDays()` use it. A day key formats identically for every timestamp in it, so a repaint reuses the label instead of asking `toLocaleDateString` again (4,800 formats measured 849.7 ms in this node).

**Pins.** The new test `Paging a large library repaints only what changed and formats each day once` counts real operations through the fake DOM: `ops.toggles` counts `classList.toggle` and `ops.dayLabels` counts `toLocaleDateString` on a counting `Date` passed into the vm. Ten pages of 120 items must stay at or under 20 toggles (measured 20; the old code did 6620) and, in Select mode, at or under 600 day labels for 600 distinct days (measured 600; the old code did 3900). Both assertions fail on `bc2a7e66` and pass after the change.

**Verification (exits read from the log).**

| Check | Command | Exit / result |
|---|---|---|
| Photos suite | `node --test shared/test/ui-media.js` | 0, 16 of 16 pass |
| The same pin on `bc2a7e66` | old `shared/ui-media.js` with the new suite | 1 (`10 pages toggled 6620 classes`; label phase `formatted 3900 day labels` in a copy with the first pin skipped) |
| Syntax | `node --check shared/ui-media.js shared/test/ui-media.js` | 0 each |
| Adjacent | `node --test shared/test/{photo-move,photo-alerts,photo-backup-lazy,ui-messages,phonehub-link.test}.js` | 0 each |

**What remains.** While Select mode is on, each page still rebuilds the day picker's option elements and `loadedDays()` still scans the loaded items; one page at 9,600 items measured about 80 ms in the fake DOM after the fix. That is selection bookkeeping with its own behaviour to preserve, so this round leaves it measured rather than changed.

**Limits.** The node tests run on the suite's fake DOM, with no layout engine and no real phone. The wall times above are from that harness and are not a device measurement; the counts are deterministic. No real photos, phone, device input or heavy build ran. Nothing is pushed.

---

# Receipt: iOS transfer Cancel names its transfer for VoiceOver (round 1/3)

- Worktree: this one; branch `t3/ios-transfer-cancel-voiceover`, base `e82d2d18` (fork main).
- Files: `ios/TwinDesk/UI/FilesView.swift`, `ios/test/run-files-view.py`, `docs/tests.md`,
  the eight `ios/TwinDesk/Lang/*.json` catalogs, this receipt.
- No device, no input, no contacts, no signing, no stash, no push, no delegation, no app build.

## Confirmed gap

Up to 30 transfer rows show at once (`batches.prefix(30)`), and every unfinished outgoing
row drew the same `Button("Cancel")`. VoiceOver therefore announced several identical
"Cancel, button" elements, with no way to tell which send each one stops. `Files.Batch.name`
can hold a relative folder path for a folder send (`Hub.swift` passes `rels` to
`Files.send`), so it could not simply be pasted into the label.

## Fix

`transferCancel` now sets `.accessibilityLabel(tr("Cancel sending {name}", …))`, with
`{name}` the batch name's last path component (`NSString.lastPathComponent`, falling back to
the whole name only if that is empty). Two simultaneous sends announce different names, the
label never carries a folder path, and the visible `Cancel` text, layout, action and the
out/in permission rule are unchanged. The new key is translated in all eight catalogs.

## Synthetic regression first

`ios/test/run-files-view.py` now stubs `.accessibilityLabel` as a recorder and renders two
unfinished outgoing batches (`Photos/IMG_0001.HEIC`, `report.pdf`). It requires four labels
(two row variants each), two distinct names, and no `/` in any name.

| Tree | Command | Exit |
|---|---|---|
| Before the fix | `python3 ios/test/run-files-view.py` | 1 (2 FAIL: no Cancel names; names not distinct) |
| After the fix | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`) |

## Other exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| iOS catalogs | `node shared/test/ios-i18n.js` | 0 (`1194 texts in 8 languages, placeholders checked`) |
| Parse | `xcrun swiftc -parse ios/TwinDesk/UI/FilesView.swift` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Limits

- The fixture records the label string; it does not run VoiceOver, so how the label is spoken
  (and in what order with the row's name and percent) is untested here.
- No iOS app build or device run: the extracted declaration compiles in the stub harness and
  the file parses.
- Two active transfers whose leaf names are identical still announce the same label; nothing
  else in the row is a stable, non-path identifier to add without making the label change as
  progress does.
- The translations are drafted in the catalogs, not reviewed by a speaker.
- Nothing is pushed.

---

# Receipt: AndroidView interop coverage for the Fold viewer bar (SubQ writer, round 1/3; corrected in round 2)

- worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-0275afb4-5efd5e7211561a4f`
- branch: `t3/fold-toolbar-touch-regression`, base `bc2a7e66`
- files: `android/app/src/test/java/com/twindesk/android/MacViewerToolbarInteropTest.kt` (new),
  `docs/tests.md`, this receipt. No product code, no push, no device, no signing.
- covers the merged fix `392658ab` ("Shield the Fold viewer toolbar while preserving taps with slight movement").

## Finding

The existing `MacViewerToolbarTest` puts a Compose `Box` under the bar, so it proves the shield against Compose pointer input only. The real picture is the Mac WebView, a native view hosted by `AndroidView` interop (`ViewerActivity.ViewerFrame`). The lane receipt for `392658ab` named that gap: "not the WebView interop path on a device".

## Test

`MacViewerToolbarInteropTest`: the same Robolectric Fold cover setup (360 dp, `ComposeView`, frame clock), with a recording native `View` under the real `MacViewerToolbar` through `AndroidView(factory = ...)`. It records every `MotionEvent` action it receives.

- A press at (3, 39) (the bar's padding) and (20, 28) (the host's name): the native view records nothing, because the bar's `barSurface` pointer input is the hit target and does not share with siblings.
- A press at (180, 400) (the picture below the bar): the native view records exactly `ACTION_DOWN`, `ACTION_UP` at (180, 400).

## Exits (read from the log)

From `android/`:

| Check | Command | Exit |
|---|---|---|
| New fixture | `./gradlew :app:testFullDebugUnitTest --tests '*MacViewerToolbarInteropTest' --offline` | 0 (1 test, 0 failures) |
| Mutant: `.barSurface()` removed (the writer's last run) | the same | 1 (`a touch on the bar's padding reached the picture expected:<[]> but was:<[0, 1]>`) |
| Mutant reverted, related suites (coordinator, after the mutant) | `./gradlew :app:testFullDebugUnitTest --tests '*MacViewerToolbar*' --tests '*ViewerQuickToolsTest' --tests '*FoldLayoutTest' --offline` | 0 (5 classes, 21 tests, 0 failures: MacViewerToolbarInteropTest 1, MacViewerToolbarTest 1, ViewerQuickToolsTest 14, FoldLayoutTest 4, LauncherFoldLayoutTest 1) |

The mutant was applied to `MacViewerToolbar.kt` and the writer's log ends on its failure, so the
writer did not log a restored green run. The coordinator reverted it and ran the related suites
above, 21/21 green. Round 2 reran the same related suites in this worktree: exit 0, XML 21 tests,
0 failures, 0 errors. The final tree has no change to `MacViewerToolbar.kt` (`git diff` empty).

## Limits

- Robolectric dispatches the events to the `ComposeView`; no device, emulator or real WebView content ran.
- The native view is a recording `View`, not the WebView, so the assertion is about which actions interop delivers, not what a WebView would do with them.

---

# Receipt: keyboard focus restore onto saved SVG portal lines (SubQ writer FIX, round 1/3)

- Worktree: `.t3/worktrees/twindesk/t3-d19364fd-414cdebe1c45cbb5`
- Branch: `t3/restore-svg-keyboard-focus`, base `984910e1`
- Files: `shared/ui-cursor-portals.js`, `shared/test/cursor-portals-ui.js`, `docs/tests.md`, `UPSTREAMS.md`, this receipt. No push, no device, no build, no stash.
- Task: the deferred item in `UPSTREAMS.md` under the #475/#474 integration, "focus restore onto saved SVG portal lines (the hit line is rebuilt each redraw)".

## Finding

`drawPanel()` clears each panel's SVG (`svg.replaceChildren()`) on every redraw, so a saved portal's focusable hit line (`.cp-saved-hit`, `tabindex=0`) is a new node each time. `captureFocus()` kept a focused hit line as a generic `{ kind: 'node' }`, and `restoreFocus()` did nothing for a detached node, so focus fell to the card. Verified before the fix: the new assertion failed with `cp-mine: focus returns to the rebuilt saved line, not the card` (exit 1).

## Fix (code only, narrow)

- `findSavedHit(root, id)`: walks the panel's SVG for the rebuilt `.cp-saved-hit` carrying the rule id.
- `captureFocus()`: a focused hit line becomes `{ kind: 'saved', id, end }`, where `end` is `dst` when it is in the Destination panel and `src` otherwise.
- `restoreFocus()`: finds the rebuilt hit line in that panel and focuses it. If the portal is gone (removed, or now hidden while editing), it falls back to the card exactly as before.

Unchanged: `Enter`/`Space`, `ContextMenu`/`Shift+F10`, `Tab`, `Backspace`/`Delete`, the pointer handlers, the pairing/permission paths, and the menu focus rules.

## Exits (read from the log)

Node v26.15.0 on the host.

| Check | Command | Exit |
|---|---|---|
| Green after the fix | `node shared/test/cursor-portals-ui.js` | 0 (`cursor portal editor: … history passed`) |
| Mutant: restore branch disabled (`if (false && hit …)`) | same | 1 (`cp-mine: focus returns to the rebuilt saved line, not the card`) |
| Mutant: capture always `end: 'src'` | same | 1 (`cp-theirs: focus returns within the same panel`) |
| Restored | same | 0 |
| Adjacent: KVM geometry | `node shared/test/cursor-portals-kvm.js` | 0 |
| Adjacent: rule model | `node shared/test/cursor-portals.js` | 0 |
| Adjacent: process | `node shared/test/cursor-portals-process.js` | 0 |
| Adjacent: IPC | `node shared/test/cursor-portals-ipc.js` | 0 |
| Syntax | `node --check shared/ui-cursor-portals.js`, `node --check shared/test/cursor-portals-ui.js` | 0 each |

## Docs

- `docs/tests.md`, Cursor portal direction row: adds that a saved SVG portal line keeps keyboard focus across a redraw, in the panel it was focused in.
- `UPSTREAMS.md` #475/#474 row: the deferred note now records that the fork has it.

## Limits

- The page is the stand-in fake DOM in `shared/test/cursor-portals-ui.js`, not a real browser: no pixels, and its `focus()` only sets `document.activeElement`, so no real focus/blur event dispatch or `:focus-visible` styling is asserted.
- Only saved portal hit lines are restored. Edge hit lines (`.cp-edge`) and the selected-range bar remain generic nodes and still fall back to the card.
- A portal removed, or entering edit mode where no hit line is drawn, loses the line and restores to the card as before.
- No device, screen input, contacts, signing or heavy build ran.

---

# Receipt: focus restore keeps the peer (SubQ writer FIX, round 2/3)

- Worktree: `.t3/worktrees/twindesk/t3-d19364fd-414cdebe1c45cbb5`
- Branch: `t3/restore-svg-keyboard-focus`, base `3ce71d82` (round 1)
- Files: `shared/ui-cursor-portals.js`, `shared/test/cursor-portals-ui.js`, `docs/tests.md`, `UPSTREAMS.md`, this receipt. No push, no device, no build, no stash.

## Finding

Rule ids are unique only within one peer. A focused saved hit line was captured as `{ kind: 'saved', id, end }`, so if the focused peer disconnected and a replacement peer reused that rule id, `restoreFocus()` focused the replacement's hit line. The document Delete handler reads `data-rule-id` from the focused node and removes that rule from the selected peer, so Delete could remove another peer's rule.

## Fix

- The saved hit line carries `data-peer-id`, the peer it was drawn for.
- `captureFocus()` records it as `peer`.
- `restoreFocus()` restores only when `savedFocus.peer === peerId`; otherwise it falls back to the card as before.

The legitimate redraw restore is unchanged: same peer, same rule id, same panel.

## Exits (read from the log)

Node v26.15.0 on the host.

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `node shared/test/cursor-portals-ui.js` | 1 (`focus falls back to the card when the focused peer is gone`) |
| Green after the fix | same | 0 (`… history passed`) |
| Mutant: peer check removed | same | 1 (same assertion) |
| Restored | same | 0 |
| Adjacent: KVM geometry | `node shared/test/cursor-portals-kvm.js` | 0 |
| Adjacent: rule model | `node shared/test/cursor-portals.js` | 0 |
| Adjacent: process | `node shared/test/cursor-portals-process.js` | 0 |
| Adjacent: IPC | `node shared/test/cursor-portals-ipc.js` | 0 |
| Syntax | `node --check shared/ui-cursor-portals.js`, `node --check shared/test/cursor-portals-ui.js` | 0 each |

## Docs

- `docs/tests.md`, Cursor portal direction row: the focus restore is same-peer only, so a replacement peer that reuses the rule id cannot be deleted by an inherited focus.
- `UPSTREAMS.md` #475/#474 row: the fork note says the restore is only while the same computer is selected.

## Limits

- The test uses the stand-in fake DOM, not a real browser; `focus()` only sets `document.activeElement`, so no focus/blur events or `:focus-visible` styling are asserted.
- Only the saved hit line is guarded. The list row restore (`kind: 'row'`) still matches by rule id alone, so a replacement peer's row with the same id could take focus the same way. Left as is because the finding named the hit line.
- A peer that disconnects with no replacement loses the line and restores to the card as before.
- No device, screen input, contacts, signing or heavy build ran.

---

# Receipt: the pop-up cap never closes a Reply draft (SubQ writer FIX, round 1/3)

- Worktree: `.t3/worktrees/twindesk/t3-4effc393-c54d0a866162c156`
- Branch: `t3/preserve-notification-reply-drafts`, base `043bbfb2`
- Files: `shared/notifpop.js`, `shared/test/notifpop-cap.js`, `docs/tests.md`, this receipt. No push, no device, no signing, no heavy build, no delegation.

## Finding

`NotifPop.show()` kept the three-window cap with
`while (wins.length > MAX) this._close(wins[wins.length - 1])`, which closes the
oldest window whatever it holds. A Reply being typed lives in its window
(`notifpop:typing` sets `typing`; `_arm` returns while it is set), so with an
older draft open and newer plain pop-ups beside it a new notification closed the
draft and its typed text; with all three windows typing one draft was always
discarded.

## Fix

`shared/notifpop.js` `show()`: before opening a new window, while the list is at
the cap close the oldest window that is not typing
(`[...wins].reverse().find((x) => !x.typing)`). When every window is a draft the
new pop-up is dropped before it opens (`return`), so no draft is discarded and
the list stays at the cap. Newest-first ordering, and the plain oldest-first
eviction when no draft is present, are unchanged. No act, dismiss, reply or
session path is touched.

## Tests

`shared/test/notifpop-cap.js` (new; a synthetic Electron `BrowserWindow` and
`ipcMain` stub, no real message, contact or device): a draft that is the oldest
window survives a fourth pop-up while the oldest non-draft closes; a newest
draft is protected the same way with the order checked; with all three windows
typing the fourth is dropped before it opens and the list stays at three; with
no drafts the oldest still closes and the newest is first; under the cap
nothing closes.

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| New test | `node shared/test/notifpop-cap.js` | 0 (`notifpop cap ok`) |
| Existing pop-up test | `node shared/test/notifpop.js` | 0 (`notifpop ok`) |
| Adjacent shared notification tests | every `shared/test/notif*.js` | 0 each |
| Syntax | `node --check shared/notifpop.js` and `node --check shared/test/notifpop-cap.js` | 0 each |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`26 reachable, 0 not`) |

## Mutants

| Mutant (applied alone, run, reverted) | Caught by |
|---|---|
| the old unconditional oldest close (`while (wins.length > MAX) this._close(wins[wins.length - 1])`) | `node shared/test/notifpop-cap.js` exit 1 (`AssertionError: the Reply draft stays`); reverted, exit 0 |

## Unresolved

None.

---

# Receipt: the pop-up cap pins only an opened replacement, and a drop is not a show (SubQ writer FIX, round 2/3)

- Worktree: `.t3/worktrees/twindesk/t3-4effc393-c54d0a866162c156`
- Branch: `t3/preserve-notification-reply-drafts`, base `a013a615` (round 1)
- Files: `shared/notifpop.js`, `shared/notifacts.js`, `shared/test/notifpop-cap.js`, `docs/tests.md`, this receipt. No push, no device, no signing, no heavy build, no delegation.

## Findings and fix

1. **A dropped pop-up still pinned the draft it could not replace.** `show()` set `had.pinned = true` as soon as a reused ID conflicted with a typed Reply, before the cap loop; when every slot was a draft the loop then dropped the new pop-up. The pinned draft was skipped by every later `find`, so an update from its own phone opened a second window for the same ID once a slot freed. Pinning now happens after the cap loop, only when the replacement window really opens; a drop leaves the draft unpinned, so its updates still update it in place and no duplicate opens.
2. **A dropped pop-up was reported as shown.** `show()` returned nothing in every path and `present()` always answered `'popup'`, so Direct and Mesh incremented `shown` (and held a pop-up's sound) for a pop-up that never opened, and `_presentOtpOffer()` marked a synthetic offer presented. `show()` now returns its window when it showed or updated one and `null` when it dropped the pop-up; `present()` maps `null` to `'none'`.

## Tests (red first)

`shared/test/notifpop-cap.js` adds two synthetic cases (Electron stubbed, no real message, contact or device):

- three drafts, a reused ID from another phone, then a Reply closes one draft: the update from the original phone must update the original window and no second `A` may open;
- with every slot a draft, the dropped pop-up returns `null` and `present()` answers `'none'`.

| Check | Command | Exit |
|---|---|---|
| New pin case, before the fix | `node shared/test/notifpop-cap.js` | 1 (`AssertionError: no duplicate A`, `2 !== 1`) |
| New drop case, before its fix (pin fixed) | same, in a scratch copy with `shared/notifacts.js` at `HEAD` | 1 (`AssertionError: a dropped pop-up is not a shown one`, `'popup' !== 'none'`) |
| Both fixes, green | `node shared/test/notifpop-cap.js` | 0 (`notifpop cap ok`) |
| Existing pop-up behavior | `node shared/test/notifpop.js` | 0 (`notifpop ok`) |
| Adjacent shared notification tests | every `shared/test/notif*.js` | 0 each |
| Mac notification suites | `notif-gear-settings`, `notif-launch.test`, `notif-open-app.test`, `notif-reply.test`, `notification-permission`, `mesh/notif-actions.test` | 0 each |
| Syntax | `node --check shared/notifpop.js`, `shared/notifacts.js`, `shared/test/notifpop-cap.js` | 0 each |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`26 reachable, 0 not`) |

Interpreter: `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin). Exits read from the log.

## Limitations

- The fixture stubs Electron windows and IPC; it checks the manager's list, pinning and return value, not real window drawing or focus.
- The `shown` counters live in `mac/notifs.js` and `mac/mesh/notifs.js`; the test checks the `present()` answer they branch on, not the counters themselves.
- No device, real notifications, signing, build, push or delegation ran.

---

# Receipt: Escape on an empty Reply ends the typing protection (SubQ writer FIX, round 3/3)

- Worktree: `.t3/worktrees/twindesk/t3-4effc393-c54d0a866162c156`
- Branch: `t3/preserve-notification-reply-drafts`, base `b45d7ea3` (round 2)
- Files: `shared/notifpop-page.js`, `shared/preload-notifpop.js`, `shared/notifpop.js`, `shared/test/notifpop-escape.js`, `docs/tests.md`, this receipt. No push, no device or input, no contact, no stash, no signing, no heavy build, no delegation.

## Review HOLD and fix

Opening Reply set `typing` on the manager, and the page's Escape handler only hid the row: nothing ever sent the end of typing. The window kept `typing` forever, so `_arm()` never ran again (it stays open) and the cap saw a draft forever; after three cancelled Replies every slot was a draft and every new distinct pop-up was dropped.

- `shared/notifpop-page.js`: Escape hides Reply as before, then sends `api.typing(false)` only when the box is empty. Words in the box are a draft and keep both the words and the protection.
- `shared/preload-notifpop.js`: `typing(on)` forwards `on !== false`; a missing argument still means typing, as an older page sends.
- `shared/notifpop.js`: the `notifpop:typing` handler sets `typing` from the argument, re-arms the timer (`_arm`) on both edges, and focuses only when typing starts. `_arm` already returns while the pointer is on the window or Reply is open and runs again on hover-out.
- No change to `show()`, pinning, the cap, `_close`, `closed`, `gone()`, expiry or the reply/act/dismiss paths.

## Tests (red first)

`shared/test/notifpop-escape.js` (new) loads the actual page script in a synthetic DOM, the actual preload with a synthetic `contextBridge`/`ipcRenderer`, and the actual manager with Electron's window and IPC stubbed; no real message, contact, device or window.

- three windows, Reply then Escape empty each: `typing` false and a timer armed for each, then a fourth distinct pop-up opens and the cap holds;
- Escape with `half a thought` in the box: `typing` stays true, the words stay, and the draft survives a fourth pop-up;
- an offer that expired while typing keeps its window, then Escape empty clears typing and arms it to close.

| Check | Command | Exit |
|---|---|---|
| New test, before the fix | `node shared/test/notifpop-escape.js` | 1 (`AssertionError: A: an empty cancelled Reply ends typing`, `true !== false`) |
| New test, after the fix | `node shared/test/notifpop-escape.js` | 0 (`notifpop escape ok`) |
| R2 pinning and bookkeeping | `node shared/test/notifpop-cap.js` | 0 (`notifpop cap ok`) |
| Reused-ID draft behavior | `node shared/test/notifpop.js` | 0 (`notifpop ok`) |
| Adjacent shared notification tests | every `shared/test/notif*.js` | 0 each |
| Syntax | `node --check shared/notifpop.js shared/notifpop-page.js shared/preload-notifpop.js shared/test/notifpop-escape.js` (one at a time) | 0 each |

Interpreter: Node v26.15.0 on this Mac (`.node-version` pins 22.24.0). Exits read from the log.

## Mutants

| Mutant (applied alone, run, reverted) | Caught by |
|---|---|
| manager always sets `typing = true` | `node shared/test/notifpop-escape.js` exit 1 (`A: an empty cancelled Reply ends typing`); reverted, exit 0 |
| preload sends no argument (`typing: () => send(...)`) | same, exit 1; reverted, exit 0 |
| page sends `typing(false)` even with words in the box | same, exit 1 (`a non-empty draft stays typing`); reverted, exit 0 |

## Limitations

- The fixture stubs the DOM and Electron; it checks the message chain and the manager's state, timer and list, not real drawing, focus or window lifetime.
- The 7 s timer is asserted as armed, not waited out.
- No device, real notification, signing, build, push or delegation ran.

# Receipt: each arrow checked on its own, from the middle tile

- Branch: `t3/independent-arrow-tests` (from `e82d2d18`)
- One commit: the test and this receipt.
- Test-only: `shared/test/device-tiles-keyboard.js`; `shared/ui-device-parts.js`
  is untouched in the commit.

## Why

The arrow block pressed ArrowRight and then ArrowLeft on one editor before
asserting the order. A broken pair -- both keys dead, or right moving and left
compensating -- left the order as expected, so the suite passed while neither
arrow worked. The modifier loop had the same shape for each modifier: two
presses, then one assertion.

## What changed

`arrowCase(key, extra, want, label)` builds a fresh tiles editor with its own
storage key, renders the standard `[a, b, c]`, starts Customize, focuses the
middle tile `b`, presses one key, and asserts the order and the focused tile
immediately. It runs for ArrowRight (expects `[a, c, b]`) and ArrowLeft
(expects `[b, a, c]`), then for each of Alt, Meta, Ctrl and Shift with both
arrows (expects `[a, b, c]` and focus `b`). No press is undone before its
assertion. The shifted Delete/Backspace check now focuses `a` first, since the
arrow cases no longer leave that editor in place.

## Mutants (each applied alone to shared/ui-device-parts.js, run, then reverted)

| Mutant | Exit | Caught by |
|---|---|---|
| the modifier guard disabled (`if (false && (...)) return;`) | 1 | `Alt+ArrowRight: the order right after the key` |
| ArrowLeft moves right (`? -1 : 1` -> `1`) | 1 | the pre-existing `the first tile does not move earlier` |
| ArrowLeft does nothing (`? -1 : 1` -> `0`) | 1 | `ArrowLeft from the middle: the order right after the key` (the first-tile check passes with this mutant) |

## Tests (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the
`.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Syntax | `node --check shared/test/device-tiles-keyboard.js` | 0 |
| The suite | `node shared/test/device-tiles-keyboard.js` | 0 (`device-tiles-keyboard: keyboard reorder, removal and focus retention passed`) |

`docs/tests.md`'s row for the suite already says a modified arrow changes
nothing and keeps the focus; the behavior it describes is unchanged, so it
stays.

## Limitations

- No device, no contacts, no signing; nothing stashed, pushed or delegated. No
  browser fixture was edited.

## 2026-12-15 · Home tile arrows, round 2 (receipt correction)

R2 receipt-only on `ac3800d1`, branch `t3/independent-arrow-tests`. Head: this
commit, on top of `ac3800d1`. No product or test file changed; this corrects the
round-1 receipt's evidence.

### Corrections to the round-1 receipt

| Round 1 said | What the source and the in-memory mutants show |
|---|---|
| "The arrow block pressed ArrowRight then ArrowLeft on one editor before asserting the order" | The plain-arrow block already asserted the order and the focus right after each press (`shared/test/device-tiles-keyboard.js` at `e82d2d18`: ArrowRight, two assertions, ArrowLeft, two assertions). Only the modified-arrow loop pressed ArrowRight then ArrowLeft before its single assertion, so only a modified pair could cancel out. |
| Mutant `ArrowLeft does nothing (? -1 : 1 -> 0)` caught by `ArrowLeft from the middle` | The row mixed two mutations. Replacing the whole ternary with `0` (`moveBy(0)`) is caught by `ArrowRight from the middle: the order right after the key` (actual `[a, b, c]`, expected `[a, c, b]`). Changing only the left branch (`e.key === 'ArrowLeft' ? 0 : 1`) is caught by `ArrowLeft from the middle: the order right after the key` (actual `[a, b, c]`, expected `[b, a, c]`). |
| Mutant `ArrowLeft moves right (? -1 : 1 -> 1)` caught by `the first tile does not move earlier` | Re-checked and it stands: both `moveBy(1)` and `e.key === 'ArrowLeft' ? 1 : 1` fail that pre-existing assertion first. |

### In-memory mutants (no file edited)

Each run patched `fs.readFileSync` in a preload so the test's `vm` copy of
`shared/ui-device-parts.js` received the mutant text; the worktree stayed clean
(`git status` empty). Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node`
(v22.24.0).

| Mutation of `moveBy(e.key === 'ArrowLeft' ? -1 : 1)` | Exit | First failed assertion |
|---|---|---|
| -> `0` (whole ternary) | 1 | `ArrowRight from the middle: the order right after the key` |
| -> `e.key === 'ArrowLeft' ? 0 : 1` (left branch only) | 1 | `ArrowLeft from the middle: the order right after the key` |
| -> `1` (whole ternary) | 1 | `the first tile does not move earlier` |
| -> `e.key === 'ArrowLeft' ? 1 : 1` | 1 | `the first tile does not move earlier` |
| the modifier guard disabled (`if (false && (...)) return;`) | 1 | `Alt+ArrowRight: the order right after the key` |

The unmutated suite exits 0 (`device-tiles-keyboard: keyboard reorder, removal
and focus retention passed`).

### Whitespace

The round-1 receipt ended with an extra blank line; it is removed here, so
`git diff --check e82d2d18 HEAD` passes.

### Limits

- Receipt-only: no product or test file edited, no build ran.
- No device, contact, signing, stash, push or delegation.

## 2026-12-15 · Pop-up and transfer identity

Branch `t3/scope-popup-transfer-identity`, base `0e4afed0`. Owns `shared/notifpop.js` and the pop-up gone forwarding in `mac/mesh/notifs.js` only; the action and dismiss routing was left as the other writer had it.

Two reproduced defects. Same-ID pop-ups from two phones shared one window, because `show` matched on the ID alone; they are now matched and updated by `(from, id)`, so each phone keeps its own, and an open Reply draft still keeps its device, session and offer. An unfinished progress item removed by the phone was treated as a user close, so `closed` (keyed by ID only) suppressed the next transfer reusing that ID, on any phone. Only a user close marks a transfer now, keyed by `(from, id)`; the phone's gone and the transfer's end clear it. `_closeMatchingPopup` passes the origin to `pop.gone` instead of refusing every same-ID window as ambiguous, so one origin's window closes while a same-ID draft is pinned; `_explicitPopupOrigin` still fails closed for mixed origins, and returns an origin when every same-ID window shares one.

### Tests first

The new test files were copied into a `git archive 0e4afed0` tree at `~/orca/tmp/t3-base-0e4afed0`. On the base:

| Command | Exit | First failure |
|---|---|---|
| `node shared/test/notifpop.js` | 1 | `another phone with the same ID gets its own window, not the first one` |
| `node shared/test/notif-quiet-wiring.js` | 1 | `direct: a removed transfer does not suppress the next one` |
| `NODE_PATH=<repo>/mac/node_modules node mac/mesh/test/notif-actions.test.js` | 1 | `a same-ID window on another origin does not block closing this origin’s` |

### After the change

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).

| Command | Exit |
|---|---|
| `node shared/test/notif-copy.js` | 0 |
| `node shared/test/notif-from-apps.js` | 0 |
| `node shared/test/notif-guard.js` | 0 |
| `node shared/test/notif-look.js` | 0 |
| `node shared/test/notif-origin.js` | 0 |
| `node shared/test/notif-quiet-wiring.js` | 0 |
| `node shared/test/notif-quiet.js` | 0 |
| `node shared/test/notificon.js` | 0 |
| `node shared/test/notifpop.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node mac/mesh/test/notif-actions.test.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node --test mac/test/notif-open-app.test.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node --test mac/test/notif-launch.test.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node --test mac/test/notif-reply.test.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node --test mac/test/notif-gear-settings.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node --test mac/test/notification-permission.js` | 0 |
| `node --check` on `shared/notifpop.js`, `mac/mesh/notifs.js`, `shared/test/notifpop.js`, `shared/test/notif-quiet-wiring.js`, `mac/mesh/test/notif-actions.test.js` | 0 each |

Direct uses the same `NotifPop`; its pop-up path is exercised in `shared/test/notif-quiet-wiring.js` (a user-closed transfer stays closed, then the phone's gone lets a reused ID show). No device, input, signing, push or heavy build was used. A real Electron window was not exercised; the suites stub Electron.

## 2026-12-15 · Round 2: Direct action binding and exact gone

- worktree: `~/.t3/worktrees/twindesk/t3-d7da5174-472af12a2df834e5`
- branch: `t3/scope-popup-transfer-identity`, base `0e4afed0` (unchanged; fork main `de69cb56` was checked, not merged)

### Why

A reviewer reproduced an introduced Direct High: after phone A's pop-up was shown, phone B connected and posted the same notification ID. A's window survived, but clicking its Read ran the first history row with that ID, which was B's, so B's Archive was sent. `shared/notifacts.js` `act`/`dismiss` looked up by ID alone and `mac/notifs.js` `send` used whichever client was current. A second gap: a user close removes the pop-up window and sets the `(from, id)` progress mark, so a genuine Mesh gone found no matching window, never reached `NotifPop.gone`, and left the next transfer with that ID invisible.

### What changed

- `shared/notifacts.js` (`withPhoneActions`): `shownItem(id, from)` selects the exact origin when given, else only an ID one origin has. `act(id, i, from)` and `dismiss(id, from)` use it, so a window answers for what it displays. `gone(id, from)` scopes the history row, the pop-up and the live toast to that origin when one is given; no origin keeps the old all-ID behavior for older senders.
- `mac/notifs.js`: `send(m, item)` sends only when `server.current` is that item's device (and pairing, when the item names one). The native toast keeps `tdOrigin`; the gone wrapper forwards the origin and scopes its sound release. `t:notif.gone` passes its session's device.
- `mac/ipc.js`: the list's act/dismiss forwards the row's `from`, which the page already sends.
- `mac/mesh/notifs.js` `_goneFrom`: when no matching window was closed, a genuine gone with an origin still calls `pop.gone(id, from)`, which clears that exact close mark. `_closeMatchingPopup` is unchanged for dismiss, so a dismiss with no popup still returns false and clears nothing. `NotifPop` keeps the exact key; `_explicitPopupOrigin` is untouched.
- Multi-device metadata was not broadened. `remember` still drops `live`, so no Multi-device item can set the close mark today; the clearing is latent wiring, not a reproduced transfer.

### Tests first

New Direct A/B assertions in `shared/test/notif-quiet-wiring.js` and `genuineGoneClearsWithoutWindow` in `mac/mesh/test/notif-actions.test.js`, run before the code change:

| Command | Exit | First failure |
|---|---|---|
| `node shared/test/notif-quiet-wiring.js` | 1 | `direct: A’s Read never sends B’s Archive` |
| `NODE_PATH=<repo>/mac/node_modules node mac/mesh/test/notif-actions.test.js` | 1 | `gone clears the exact transfer even with no window` |

### After the change

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).

| Command | Exit |
|---|---|
| `node shared/test/notif-quiet-wiring.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node mac/mesh/test/notif-actions.test.js` | 0 |
| `node shared/test/notifpop.js` | 0 |
| `node shared/test/notif-quiet.js` | 0 |
| `node shared/test/notif-copy.js` | 0 |
| `node shared/test/notif-guard.js` | 0 |
| `node shared/test/notif-origin.js` | 0 |
| `node shared/test/notif-look.js` | 0 |
| `node shared/test/notif-from-apps.js` | 0 |
| `node shared/test/notificon.js` | 0 |
| `node shared/test/device-overview-top.js` | 0 |
| `node shared/test/i18n-mac-features.js` | 0 |
| `node shared/test/otp-offer.js` | 0 |
| `node shared/test/phone-apps-ui.test.js` | 0 |
| `node shared/test/profile-apps-visibility.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node --test mac/test/notif-reply.test.js mac/test/notif-open-app.test.js mac/test/notif-launch.test.js` | 0 (61 tests, 61 pass) |
| `NODE_PATH=<repo>/mac/node_modules node --test mac/test/ios-native-screen.test.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node mac/test/notif-gear-settings.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node mac/test/notification-permission.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node mac/test/otp-privacy.test.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node mac/test/otp-type-shortcut.test.js` | 0 |
| `node --check` on `shared/notifacts.js`, `mac/notifs.js`, `mac/mesh/notifs.js`, `mac/ipc.js`, `shared/test/notif-quiet-wiring.js`, `mac/mesh/test/notif-actions.test.js` | 0 each |

### Compatibility with fork main

`git merge-tree --write-tree --merge-base=0e4afed0 <our tree> origin/main` (`de69cb56`) auto-merges `mac/mesh/notifs.js`, `mac/mesh/test/notif-actions.test.js` and `docs/tests.md`; the only conflict is `receipt.md`, which both sides append to. The branch base was not changed. Semantically, main rewrote `_closeMatchingPopup`, `_explicitPopupOrigin` and `dismiss`; after a merge both sides land, so the exact-origin suppression clearing still passes `from`, while the choice between this branch's origin-aware window close and main's single-window fail-closed rule stays a deliberate merge decision. It does not affect the Direct binding, which is in `shared/notifacts.js`, `mac/notifs.js` and `mac/ipc.js`, files identical on both branches.

### Shared sweep

`node shared/test/*.js` except `movebench.js` (374 runs): 12 failed (`ble-lan`, `cableonly`, `cam-multi.test`, `fx2-welcome`, `hub-audio-route.test`, `laptop-power-servers`, `locktunnel`, `photobackup-flow`, `proximity-lock`, `quiet-servers`, `reclaim`, `tailnet-5g`), each exit 1. The same 12 exit 1 from a `git archive 0e4afed0` tree with the same `NODE_PATH` (e.g. `Cannot find module 'ws'`), so none matches this change.

### Limits

No device, contacts, input, signing, stash, push, delegation or heavy build was used. No real Electron window was exercised; the suites stub Electron. The Multi-device suppression clearing is asserted with a stub pop-up because Multi-device items carry no live metadata.


## 2026-12-15 · Round 3: native toast and pinned draft answer for their exact item and session

- Worktree `~/.t3/worktrees/twindesk/t3-d7da5174-472af12a2df834e5`, branch `t3/scope-popup-transfer-identity`.
- Base for this round: `ff448c23`, which is Round 2 (`2b9c0b3e`) plus a cherry-pick of fork main's `de69cb56`. No stash, no base change, no push.

### Why

Two same-ID gaps survived Round 2. (1) The Direct native toast's Read called `act(id, i)` with no origin, while `_show` replaces the history row by ID alone: after B connected and posted the same ID, A's toast ran B's row and sent B's Archive. (2) A pinned Reply draft keeps its old window while a replacement row takes the same origin and ID; the pop-up callbacks passed only `(id, from)`, so the draft's late Read or dismiss resolved the replacement. A reconnect also keeps the device and its pairing, so a pairing check alone does not retire an old toast's session.

### What changed

- `shared/notifacts.js`: `act`, `dismiss` and `reply` take an optional exact item, and refuse when the resolved row is not that object. The shared pop-up callbacks in `present` pass the window's displayed item. The Mesh `act` uses the same exact check.
- `mac/notifs.js`: `_show` records the live outbound socket as a non-enumerable `originSocket`; the native toast's Read passes its origin and exact item, and its Reply passes its exact item. `send` refuses when the item's originating socket is no longer the live outbound one.
- `mac/mesh/notifs.js`: `dismiss(id, from, exact)` refuses a replacement row; de69cb56's origin/ID routing is unchanged.
- `docs/tests.md`: the pop-up row and the Mesh routing row state the native-toast, reconnect and pinned-draft rules.

### Tests first (pre-fix tree `ff448c23`, only the new test files copied in)

| Command | Exit | First failure |
|---|---|---|
| `node shared/test/notif-quiet-wiring.js` | 1 | `direct native: A’s Read never sends B’s Archive` |
| `NODE_PATH=<repo>/mac/node_modules node mac/mesh/test/notif-actions.test.js` | 1 | `a replaced draft’s action is refused` |

### After the change

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).

| Command | Exit |
|---|---|
| `node shared/test/notif-quiet-wiring.js` | 0 |
| `NODE_PATH=<repo>/mac/node_modules node mac/mesh/test/notif-actions.test.js` | 0 |
| `node --test mac/test/notif-reply.test.js mac/test/notif-open-app.test.js mac/test/notif-launch.test.js` | 0 (61 tests, 61 pass) |
| `node --test mac/test/phoneview-profile.test.js` | 0 (10 tests, 10 pass) |
| `node mac/test/notif-gear-settings.js` · `notification-permission.js` · `otp-privacy.test.js` · `otp-type-shortcut.test.js` | 0 each |
| `node shared/test/notifpop.js` · `notif-quiet.js` · `notif-copy.js` · `notif-guard.js` · `notif-origin.js` · `notif-look.js` · `notif-from-apps.js` · `notificon.js` · `otp-offer.js` · `device-overview-top.js` · `i18n-mac-features.js` · `phone-apps-ui.test.js` · `profile-apps-visibility.js` | 0 each |
| `node --check` on `shared/notifacts.js`, `mac/notifs.js`, `mac/mesh/notifs.js`, `shared/test/notif-quiet-wiring.js`, `mac/mesh/test/notif-actions.test.js` | 0 each |

### Merge with fork main (`de69cb56`)

Cherry-picked onto Round 2 as `ff448c23`; only `receipt.md` conflicted, and both receipts were kept. One semantic conflict was resolved deliberately: de69cb56's tests expected the pop-up's `gone` fallback to be called with no origin (`from: undefined`), while Round 2's `_closeMatchingPopup` passes the exact origin so another origin's same-ID window stays up. The two expectations in `mac/mesh/test/notif-actions.test.js` now name `'phone'`; the routing decision (which window closes) is unchanged, and the call is more specific. de69cb56's other routing tests pass unchanged.

### Shared sweep

`node shared/test/*.js` except `movebench.js` (374 runs): 362 exit 0 and the same 12 exit 1 as at `0e4afed0` (`ble-lan`, `cableonly`, `cam-multi.test`, `fx2-welcome`, `hub-audio-route.test`, `laptop-power-servers`, `locktunnel`, `photobackup-flow`, `proximity-lock`, `quiet-servers`, `reclaim`, `tailnet-5g`, e.g. `Cannot find module 'ws'`). None matches this change.

### Limits

Synthetic stubs only: Electron and the pop-up/notification objects are faked. No real notification, device, contacts, input, signing, stash, push, delegation or heavy build was used. The pinned-draft window is driven through the real `NotifPop` IPC handlers in the Direct fixture; the Mesh exact check is called on the `Notifs` object, not through a live window. `mac/mesh/test/*` has 22 suites that fail for a missing `ws` module in this environment, unrelated to this change.

---

# Receipt: late notifications from a retired delivery context (final pass, SubQ writer FIX)

- Worktree `~/.t3/worktrees/twindesk/t3-d7da5174-472af12a2df834e5`, branch `t3/scope-popup-transfer-identity`, base `35e60b40`.
- Files: `mac/notifs.js`, `shared/test/notif-delivery.js`, `docs/tests.md`, this receipt. No push, no device, no signing, no heavy build.
- Verdict source: the Fable review of round 3, pick A.

## Finding

Round 3 bound a native toast's Read and Reply to its exact item and to the socket it was shown from, and made `send` refuse a stale `originSocket`. Two holes remained in Direct:

1. `_show` and `notif.gone` did their side effects before any delivery-context check. A delayed post or gone arriving from a session the phone had already replaced (the reconnect keeps the device and its pairing) could replace the new session's history row, show or close its toast, auto-copy a stale one-time code, and give its buttons an origin socket computed from the *new* live session, so they routed there.
2. `send` checked `originSocket` only when it was present (`if (item.originSocket && ...)`). An item shown while no live outbound socket existed had none, and its action was sent anyway.

## What changed

`mac/notifs.js`:

- `_retired(ctx, socket)`: true for a released context, and for a context that is not the live one unless the delivering socket is still one of the live session's paths. A missing context is not judged.
- `_show` and the `t:notif.gone` handler return on `_retired` before any side effect (sound, history, icons, OTP, pop-up or native toast, clear, close). The check is on the context, never the socket alone, so an injected message (no socket), the session's fallback socket and a guest link stay.
- `_liveSocket(from, ws)`: the session's outbound path, its kept fallback (`ctx.alt`), or `replySocket`.
- `_show` records `originSocket` as the delivering socket only while it is live, else the live outbound one.
- `send` fails closed: no `originSocket`, or one that is not a live path, sends nothing.

## Tests first (`shared/test/notif-delivery.js`, on the pre-fix tree)

| Case | Pre-fix exit |
|---|---|
| Reconnect same phone and pairing, then a delayed post and gone: the new row and toast stay, no code is copied, the new toast routes | 1 (`a late post does not replace the live row`) |
| Fallback socket, injected message, guest link: still shown and routed | 0 each |
| No live outbound socket: the toast shows and sends nothing | 1 (it sent) |
| Native Reply: live, retired by reconnect, none on a fallback post | 0 |

## After the change

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).

| Command | Exit |
|---|---|
| `node shared/test/notif-delivery.js` | 0 (`notif-delivery ok`) |
| `node shared/test/notif-quiet-wiring.js`, `notifpop.js`, `notif-guard.js`, `notif-copy.js`, `notif-origin.js`, `notif-look.js`, `notif-from-apps.js`, `notificon.js`, `notif-quiet.js` | 0 each |
| `node mac/test/notif-gear-settings.js`, `notification-permission.js` | 0 each |
| `node --test mac/test/notif-reply.test.js` | 0 (2 pass) |
| `node --test mac/test/notif-open-app.test.js` | 0 (23 pass) |
| `node --test mac/test/notif-launch.test.js` | 0 (36 pass) |
| `node --test mac/test/phoneview-profile.test.js` | 0 (10 pass) |
| `node --test mac/mesh/test/notif-actions.test.js` | 0 (1 pass) |
| `node --check mac/notifs.js shared/test/notif-delivery.js` | 0 each |

## Limits

Synthetic fixture with Electron stubbed. No phone, device input, contacts, heavy build, signing, stash, push or delegation ran. The "same session" cases (fallback, injected, guest) use the same `Peer`-shaped fixture, not a real socket stack; the guest case models `Peer.current` returning the link context. No transport, Mesh or pop-up-cap code was changed.

---

# Receipt: list-row focus keeps the peer (SubQ writer FIX, round 3/3)

- Worktree: `.t3/worktrees/twindesk/t3-d19364fd-414cdebe1c45cbb5`
- Branch: `t3/restore-svg-keyboard-focus`, base `2629b4af` (round 2 reviewed)
- Files: `shared/ui-cursor-portals.js`, `shared/test/cursor-portals-ui.js`, `docs/tests.md`, `UPSTREAMS.md`, this receipt. No push, no device, no build, no stash, no delegation.

## Finding

The round 2 guard covered only the saved SVG hit line. The list row restore still matched by rule id alone (`kind: 'row'`), and rule ids are unique only within a peer. If the focused peer disconnected and a replacement peer reused the rule id, `restoreFocus()` focused the replacement peer's row. The document Delete handler reads `data-rule-id` from the focused node and removes that rule from the selected peer, so Delete could remove the replacement peer's rule.

## Fix

- The list row carries `data-peer-id`, the peer it was drawn for.
- `captureFocus()` records it as `peer` for `kind: 'row'`.
- `restoreFocus()` restores a row only when `savedFocus.peer === peerId`; otherwise it falls back to the card.

Same-peer redraw restore is unchanged: same peer, same rule id. Tab between rows and Delete on a focused row are unchanged.

## Exits (read from the log)

Node v26.15.0 on the host.

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `node shared/test/cursor-portals-ui.js` | 1 (`focus falls back to the card when the focused peer is gone`) |
| Green after the fix | same | 0 (`… history passed`) |
| Mutant: row peer check removed | same | 1 (same assertion) |
| Restored | same | 0 |
| Adjacent: KVM geometry | `node shared/test/cursor-portals-kvm.js` | 0 |
| Adjacent: rule model | `node shared/test/cursor-portals.js` | 0 |
| Adjacent: process | `node shared/test/cursor-portals-process.js` | 0 |
| Adjacent: IPC | `node shared/test/cursor-portals-ipc.js` | 0 |
| Syntax | `node --check shared/ui-cursor-portals.js`, `node --check shared/test/cursor-portals-ui.js` | 0 each |

The regression also asserts the same-peer case: after a redraw that rebuilds the row, focus returns to that peer's rebuilt `pol-1` row.

## Docs

- `docs/tests.md`, Cursor portal direction row: the focus restore covers the saved line and the list row, same-peer only, so a replacement peer that reuses the rule id cannot be deleted by an inherited focus.
- `UPSTREAMS.md` #475/#474 row: the fork note says the restore returns focus to the rebuilt hit line or list row only while the same computer is selected.

## Limits

- The test uses the stand-in fake DOM, not a real browser; `focus()` only sets `document.activeElement`, so no focus/blur events or `:focus-visible` styling are asserted.
- The peer guard is on restore only. Rows, `rowControls` and Tab order always belong to the currently selected peer, so there is no cross-peer entry to match within one draw.
- A peer that disconnects with no replacement leaves the row gone and restores to the card as before.
- No device, screen input, contacts, signing or heavy build ran.

---

# Receipt: saved SVG portal focus follows the rule id, not the first line

- Worktree: `.t3/worktrees/twindesk/t3-22e0286f-c8cecdd92471fa9f`
- Branch: `t3/test-svg-portal-restoration`, based on `9015a9a4`
- Files: `shared/test/cursor-portals-ui.js`, this receipt. Test-only: no product code, no list-row
  edit, no docs row change (the existing Cursor portal direction row stays true), no push.

## Why

The focus-restore test focused the first saved hit line in each panel, so a lookup that returned
the first saved line regardless of rule id would still pass. That is the first-line-only lookup
`findSavedHit` must not degrade into.

## What the test does

With three remote rules, each on a distinct edge, it focuses the second rule's saved hit line in
both the Source and Destination panels, then redraws with the rules reordered so that rule is no
longer first. It asserts the first line now belongs to another rule, and that focus returns to the
same rule id with the same line geometry (`x1`, `y1`, `x2`, `y2`). It never touches list rows.

## Tests

| Check | Command | Exit |
|---|---|---|
| Portal editor suite | `~/orca/tmp/node-22.24.0/bin/node shared/test/cursor-portals-ui.js` | 0 |
| Mutation: `findSavedHit` returns the first saved hit line, ignoring the rule id | same command | 1 (`cp-mine: focus follows the rule id, not the first line`: `'ord-c' !== 'ord-b'`) |

The mutation was applied to the worktree file and reverted; `git diff --quiet
shared/ui-cursor-portals.js` passes afterwards.

## Limits

- Test-only: no product code changed, no build ran, nothing installed.
- The fake DOM is a stand-in page; no real browser, device or input was involved.
- No contacts, signing, stash, push or delegation.

---

# Receipt: Home tiles keyboard fixture in a real browser (Round 1)

- Branch: `t3/home-tiles-keyboard-fixture`, base `e82d2d18` (fork main).
- Files: `shared/test/device-tiles-keyboard.html` (new), `docs/tests.md`, this receipt.
  No production file changed; `shared/ui-device-parts.js` is untouched.
- No device input, real account, contact, stash, push, signing, delegation or heavy build.

## What

A standalone, optional browser fixture next to the node one. The page loads the real tiles
editor from `shared/ui-device-parts.js` against a minimal UI shim built on the real document,
so `document.activeElement`, `focus()`, `hidden`, and keydown are the browser's own, with
synthetic tile definitions. It runs eight checks on load, paints PASS/FAIL for each, and
exposes `window.__tilesFixture` (`{pass, fail, skipped, results}`). It is not in the hosted
gate: `test.yml` runs `shared/test/*.js`, not this HTML.

The eight checks:

1. Arrow reorder moves the tile and keeps real focus on the redrawn node (a second arrow
   proves the focused node is not the detached one).
2. Delete and Backspace remove the focused tile, focus the next drawn tile, then Rows.
3. A saved tile the page no longer offers is not drawn: an arrow steps over it, its saved
   slot is kept over a round trip, Delete's focus skips it, and it stays saved after both
   drawn tiles are removed.
4. Delete with `repeat: true` removes no further tile.
5. Backspace with `repeat: true` removes no further tile.
6. A repeat after the last-drawn focus fallback removes nothing, and a separate press does.
7. A key on the − control or the rows picker changes nothing.
8. Outside Customize the keys change nothing.

## Commands and exits

Run from the repository root.

| Step | Command | Exit / result |
|---|---|---|
| Serve the root | `python3 -m http.server 8765 --bind 127.0.0.1` | server, background |
| Fixture, run 1 | `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --no-first-run --no-default-browser-check --user-data-dir="$HOME/orca/tmp/tiles-fixture/profile" --virtual-time-budget=4000 --dump-dom http://127.0.0.1:8765/shared/test/device-tiles-keyboard.html` | 0; `PASS — 8 passed, 0 failed, 0 skipped` |
| Fixture, run 2 (same profile) | same command | 0; `PASS — 8 passed, 0 failed, 0 skipped` |
| Genuine repeat probe | Chrome with `--remote-debugging-port=9333`, then a Node CDP script: navigate, focus the first hold-panel tile, `Input.dispatchKeyEvent` rawKeyDown Delete once and twice with `autoRepeat: true`, then keyUp | page log `repeat=false trusted=true`, then `repeat=true trusted=true` twice; order stayed `bc`; verdict `PASS: the browser repeated the key, and only the first tile was removed.` |
| Syntax | `node --check` on each inline script and on `shared/ui-device-parts.js` | 0 each |

## Findings

No defect was reproduced. The real-browser focus behavior matches the existing node fixture's
synthetic-DOM result, including hidden saved tiles, and the browser's own repeated keydown did
not remove a second tile.

## Limits

- The fixture is optional and manual; it is not part of CI, so nothing fails a merge if it breaks.
- The automated repeat checks dispatch a `KeyboardEvent` with `repeat: true`; a script cannot make
  the browser repeat a key. The page's hold panel records genuine auto-repeat when a person holds
  Delete, and the CDP `autoRepeat` probe (an ad hoc script outside the tree, not committed) verified
  it once. A repeat from a real held key on a device is still manual.
- Headless Chrome was the browser: the in-app browser tools were not attached in this T3 Code
  session (`browser.not_attached`), so the page was not run in the user's in-app browser.
- No pointer drag, Electron window, device, or visual review beyond the page's own styles.

---

# Receipt: Home tiles keyboard fixture, round 2 (SubQ writer FIX)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-d4bb4828-d9fc243acb57411c`
- Branch: `t3/home-tiles-keyboard-fixture`, base round 1 `ac38bdfd`
- Head: this commit (the receipt is committed with it)
- Files: `shared/test/device-tiles-keyboard.html`, `docs/tests.md`, this receipt. No product file changed; `shared/ui-device-parts.js` is untouched.
- No real device or input, contact, signing, stash, push, delegation or heavy build.

## Finding

`shared/test/device-tiles-keyboard.html:128-130` probed storage with an undeclared `PREFIX`:

    try {
      localStorage.setItem(PREFIX + 'probe', '1');
      localStorage.removeItem(PREFIX + 'probe');
    } catch (_) { storageOk = false; }

`PREFIX` is defined nowhere in the page, so the probe threw `ReferenceError` before touching storage. The `catch` swallowed it and set `storageOk = false`, so every `if (storageOk)` saved-layout assertion (the hidden tile's slot, the round trip, the empty layout after removal) was skipped while the page still painted `PASS`. The page could not tell a broken editor from working storage.

## Fix

- The probe uses the page's own key builder, `storeKey('probe')` (`twindesk.tiles.probe`).
- When storage is unavailable the page records an explicit `SKIP` result for `saved layout persistence` (painted and counted in the summary) instead of passing silently.
- A new check, `the hidden-slot saved check runs and catches a mutation`, mounts the hidden-tile case, moves `a` past the undrawn `b`, asserts the real saved order is `['c','b','a']`, then feeds the same comparison a mutated `['c','a','b']` and fails unless it is rejected. It runs only when storage works; otherwise the skip above covers it.
- `hidden-probe` was added to the keys cleared before a run.

## Evidence (headless Chrome, real profile storage)

Served the repository root with `python3 -m http.server` and ran `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --disable-gpu --no-first-run --no-default-browser-check --user-data-dir=... --virtual-time-budget=4000 --dump-dom <url>`.

| Check | Result |
|---|---|
| Fixture, after the fix | `PASS — 9 passed, 0 failed, 0 skipped` (the 8 round-1 checks plus the new saved-check proof) |
| Mutant A: `PREFIX + 'probe'` restored | `PASS — 8 passed, 0 failed, 1 skipped`, with a painted `SKIP` for `saved layout persistence`; no longer a silent pass |
| Mutant B: hidden-slot expectation swapped to `['c','a','b']` | `FAIL — 8 passed, 1 failed, 0 skipped`; `hidden saved tile ... b keeps its saved slot: expected ["c","a","b"], got ["c","b","a"]` |
| Node fixture | `node shared/test/device-tiles-keyboard.js` exits 0 (`keyboard reorder, removal and focus retention passed`) |

Mutant copies were served as temporary files under `shared/test/` and deleted; `git status` showed only the intended `shared/test/device-tiles-keyboard.html` edit before this receipt.

## Limits

- The browser is headless Chrome; no in-app browser, pointer drag, Electron window or device input ran.
- The mutation proof is the fixture's own comparison (`deepEq`) plus the two served mutants above; it does not exercise a closed or quota-full storage inside the editor, only that the saved-layout checks are no longer skipped silently when storage is closed (they are reported skipped).
- The fixture stays optional and manual, outside the hosted gate.

## 2026-12-15 · Expired signing card layout check: hint usability

Implementation sub-agent, round 1/1, on `e82d2d18`, worktree `t3-dab72bd2-0f0eb3788ca67cc8`. Test-only: `mac/dev/ios-sign-layout-check.js`, its fixture `mac/dev/ios-sign-expired.html`, `docs/tests.md` and this receipt. No runtime code changed.

### Why

The round-3 check above measured only each row's `scrollWidth` against `clientWidth`. With the `.ios-expired` wrapping rules removed, the base flex row shrinks the text column (`min-width: 0`) instead of overflowing, so the row report stays at 0 and the check still exited 0. At 320 px the action hint was 53 px wide with its text clipped, and the row grew to 285 px tall.

### What changed

- `mac/dev/ios-sign-expired.html`: each row now also reports `hintOverflow` (the hint's `scrollWidth` minus `clientWidth`) and `hintLines` (the rendered line boxes of the hint's text via a `Range`, deduped by top). Hidden and empty hints report 0 lines.
- `mac/dev/ios-sign-layout-check.js`: `FIXTURE` selects the page, so a disposable copy can be checked. New failures: a visible hint that clips its text, a visible hint that renders no line, and, at the narrowest required width (320 px), a row whose controls are wider than its text column. The last is the squeeze itself: if the controls do not fit, they must wrap under the text rather than take its width. All three are comparisons of measured widths and line counts, with no pinned font, colour or pixel value.
- `docs/tests.md`: the command paragraph and the Mac iOS signing identity row say what the check now asserts and that `FIXTURE` overrides the page.

### Evidence

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin), Chrome `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.

The red proof used a disposable copy: `mac/dev/zz-red-layout.css` was `mac/control-layout.css` with the `.ios-expired` block deleted (0 `.ios-expired` selectors left), and `mac/dev/zz-red.html` was the fixture linking it. Both were deleted afterwards; `git status` shows only the four committed paths.

| Check | Command | Exit |
|---|---|---|
| Green, unchanged runtime | `node mac/dev/ios-sign-layout-check.js` | 0 (`ok: no row or hint of the Expired card overflows, and no hint is starved, at 320, 484 or 760 px, in Direct and Mesh`) |
| Red, wrapping rules removed | `FIXTURE=mac/dev/zz-red.html node mac/dev/ios-sign-layout-check.js` | 1 (8 failures, first `direct f1 row 2: the controls (154 px) squeeze the text (130 px) at 320 px; they should wrap under it`, and `direct f1 row 4: the hint clips its text by 41 px`) |
| No Chrome | `CHROME=/nonexistent/chrome node mac/dev/ios-sign-layout-check.js` | 2 (`skip: no Chrome at /nonexistent/chrome; set CHROME=<path>. Nothing was checked.`) |
| Syntax | `node --check mac/dev/ios-sign-layout-check.js` | 0 |
| UI fixture | `node shared/test/ui-ios-sign.js` | 0 (`ui-ios-sign: ok`) |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

The red run failed in both modes on all three folded rows; the green run has hint overflow 0 on every row of every stage. At 320 px the action hint is 294 px over 3 lines in both modes, against 53 px over 17 lines in the red copy.

### Limits

- The squeeze rule is asserted at 320 px only: at 484 and 760 px the card may share a line with its controls, and the hint still wraps to a readable shape (5 lines at most here).
- The assertions are relational, not the exact widths. Chrome, its fonts and the platform still decide the numbers, which is why none are pinned.
- German copy stands in for long translations, and only the light appearance was rendered, at fixture stage widths, not in a live Mac window or Electron app.
- No runtime edit, device, input, account, contact, stash, signing, push, delegation or heavy build was used.

## 2026-12-15 · Files transfer rows against the device SDK

`ios/test/run-files-view.py` compiles the Files transfer rows against recording SwiftUI stubs, so it records construction and labels but never asks the real SDK to accept them. `ios/test/run-files-transfer-typecheck.py` extracts the same production rows (`transfer`, `transferIcon`, `transferName`, `transferState`, `transferCancel`), the real `Files.Batch`, the real `secondaryButton` and the real `tr`, stands in only for the `Core` they read (a `Files` with the batch list and `cancel`), and typechecks for `arm64-apple-ios16.0` with `-typecheck`. It is offline: no link or run, so no device, simulator, signing or app build. About 3 s, and the same output twice.

| Check | Command | Exit |
|---|---|---|
| Transfer row typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 |
| Same, repeated | `python3 ios/test/run-files-transfer-typecheck.py` | 0 |
| Recording-stub row fixture | `python3 ios/test/run-files-view.py` | 0 |
| Availability the stubs cannot see | `xcrun --sdk iphoneos swiftc -typecheck -target arm64-apple-ios16.0` on a scratch view with an unguarded `.buttonStyle(.glass)` | 1 (`'glass' is only available in iOS 26.0 or newer`) |
| Runner syntax | `python3 -m py_compile ios/test/run-files-transfer-typecheck.py` | 0 |

## Limits

- Compilation only: the typecheck proves the rows are well typed for the SDK, not that they lay out, render, or are spoken as VoiceOver reads them.
- It compiles the extracted declarations, not the whole app target: another file's type or an app-wide setting is not in scope, and `Core` is a minimal stand-in, not the production object.
- The unguarded-`.glass` row is a scratch demonstration that the SDK check catches what the stubs miss; it is not a test in the tree and no production file was changed for it.
- The SDK is the one Xcode installed here (iPhoneOS 27.2); an older SDK could reject or accept differently.
- No product edits. No device, input, contacts, signing, heavy build, stash, push or delegation.

## 2026-12-15 · Photos grid keyboard focus across day headings and tile removal

Worktree `~/.t3/worktrees/twindesk/t3-9c8fad00-b252f7796b232f86`, branch `t3/mac-photos-grid-keyboard-focus`, base `043bbfb2`. Head: this commit (the receipt is committed with it). Keyboard behavior only; the pagination and performance path is untouched. No push, device, input, signing, stash or delegation.

**Checked first, with no change needed.** In the synthetic DOM a day heading is a plain `div` with `role="heading"` and no `tabindex`, so `tabIndex` is -1 and `focus()` on it leaves the active element alone; every `hub-tile` is a `button` and a tab stop in list order. Day headings are already outside the tab order, so that part is evidence only.

**Two reproduced focus losses, both after a deletion.**

1. When a tile was removed by a `media.delete` reply while it held the focus, `drop()` removed the node and the focus fell to the page body. The heading merge in the same path never took it (headings are not focusable).
2. Confirming Remove in Select mode hid the Remove button that had the focus (Select mode ends), so a keyboard user pressing Remove twice lost the focus to the body.

**Fix** (`shared/ui-media.js` only):

- `drop()` remembers the focused tile and its list index, and after the removal and heading prune focuses the next surviving tile, else the tile before it, else `selectBtn`. A heading is never a target.
- `confirmDeletion()` notes whether Remove had the focus before `paint()` and, after it, focuses `selectBtn` (the control that stays).

**Tests** (`shared/test/ui-media.js`). The synthetic DOM now models focus: `document.activeElement`, `focus()`/`blur()`, `tabIndex` (a button or a control with tabindex is focusable, a plain div is not), and clearing the focus when the active node is removed, replaced or hidden. Two tests: the heading/tab-stop check plus focus after removing the focused tile (next tile, merged heading, previous tile at the end, Select when empty), and the Remove confirmation.

Commands and exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0; exit read from the log):

| Check | Exit |
|---|---|
| `node --test shared/test/ui-media.js`, before the fix | 1 (2 fail: focus on the body after each removal) |
| the same, after the fix | 0 (17/17 pass) |
| Mutant: the `drop()` focus block removed | 1 (only the tile-removal test fails) |
| Mutant: the `confirmDeletion()` focus move removed | 1 (only the Remove test fails) |
| `node --check shared/ui-media.js` and `node --check shared/test/ui-media.js` | 0 each |
| Adjacent: `photo-move`, `photo-alerts`, `photo-backup-lazy`, `ui-messages`, `phonehub-link.test` | 0 each |

**Limits.** The fixture is a synthetic DOM in a `vm`: it models focus and the blur on removal or hiding, not real browser focus or tab navigation. No rendered browser check ran, and no visual change was made, so there is nothing to appearance-check. No Android, iOS, Mac or Electron build ran.

## 2026-12-15 · Photos grid keyboard: next survivor chosen before the filter (round 2, SubQ writer FIX)

Worktree `~/.t3/worktrees/twindesk/t3-9c8fad00-b252f7796b232f86`, branch `t3/mac-photos-grid-keyboard-focus`, base `07ce08d7`. Scope: `shared/ui-media.js`, `shared/test/ui-media.js`, `docs/tests.md`, this receipt. No push, device, input, contacts, signing, stash, delegation or heavy build.

**Review HOLD.** After deleting A and B from `[A, B, C, D]` while B held the focus, `drop()` filtered the list first and then indexed it at B's old index (1), so the focus landed on D. It must land on C, the next survivor.

**Fix** (`drop()` in `shared/ui-media.js`): the next survivor is chosen in the list as it was before the filter, as the viewer does for its own next item: the first survivor after the focused tile, else the first before it. The tile lookup and the Select fallback are unchanged, so the previous and empty cases keep their behavior.

**Red-first test** (`shared/test/ui-media.js`): `[a, b, c, d]` focused on `b`, then `a` and `b` deleted, asserts the focus is on `c`; a further single delete at the end keeps the previous-tile fallback, and the last delete keeps the Select fallback.

Commands and exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0; exit read from the log):

| Check | Exit |
|---|---|
| `node --test shared/test/ui-media.js`, before the fix | 1 (1 of 18 fails: `focus moves to the next survivor, C`, actual D) |
| the same, after the fix | 0 (18/18 pass) |
| `node --check shared/ui-media.js` and `node --check shared/test/ui-media.js` | 0 each |
| Adjacent: `photo-move`, `photo-alerts`, `photo-backup-lazy`, `ui-messages`, `phonehub-link.test` | 0 each |

**Limits.** The fixture is a synthetic DOM in a `vm`, not real browser focus. No rendered browser check ran and no visual change was made. No Android, iOS, Mac or Electron build ran.

---

# Audit: deferred upstream `in.kd` mods on the Mac input paths

- Branch: `t3/audit-deferred-input-mods`, base `9015a9a4` (`alexfoxtm/main` in this worktree).
- Compared: TwinDesk `upstream/main` at `3f167159` (the December 15 head UPSTREAMS.md records),
  DuoDesk `duodesk/main` at `50125ca0`, the upstream commit `9683e3cf` (in.kd mods), and the fork's
  Mac implementation `04801e10`.
- No production input file changed. No device, real input, contacts, signing, stash, push,
  delegation or app build.

## What the audit found

| Path | `in.kd` `mods` | Evidence |
|---|---|---|
| Mac screen input, Direct (`mac/input.js`) | Supported: masked to the four bits, Ctrl/Cmd swapped like the code, handed to the helper on key-downs only | `mac/input.js` `modsHere`, `inject`; `mac/test/input-mods.js` |
| Mac screen input, Mesh (`mac/mesh/streams.js`) | Supported: the grant/owner checks run, then the message goes to `input.inject` unchanged | `mac/mesh/streams.js` `_onInput` |
| Mac helper (`Inject.key` + `ModSettle`) | Supported: a modifier the helper pressed that the viewer says is up is released before the next key; a physically held kind is never released | `ModSettle.swift`, `mac-helper/test/mod-settle.swift` |
| App-window input (`mac/appsend.js`, a `wid`) | Not supported: the `ev` carries the swapped code but not `mods` | `mac/appsend.js` `_input`; upstream `mac/appsend.js` drops it too, while upstream Windows/Linux settle in their shared `RemoteInput` |
| Viewer senders | Android, iOS and the Mac viewer window all send `mods`; the Android soft-key tap also carries the held bits | `android/.../viewer.js`, `ios/TwinDesk/Core/Screen.swift`, `mac/viewer-keys.js` |
| DuoDesk | Nothing to port: its viewer sends no `mods` and its Mac helper does not read them | `duodesk/main` `android/.../viewer.js`, `mac-helper/.../Inject.swift` |

The UPSTREAMS row for `9683e3cf` said the Mac host did not read `mods`; the fork has read them
since `04801e10`, so that row is corrected. The app-window path stays a documented limitation, not
a fork regression: upstream's Mac has the same shape.

## License and attribution

- `mac/test/input-mods.js` is not new: it existed at `9015a9a4` and already carried the fork's GPL-3.0 header (TwinDesk, inukaasith, see LICENSE); this change only adds replayed sequences to it. Of the upstream fixtures replayed, only the Linux one (`shared/test/linux-remote-input-mods.js`) carries a GPL header; the Windows one (`windows/test/remote-input.test.js`) starts with `'use strict'`. `UPSTREAMS.md`, `docs/tests.md` and this receipt are prose and carry none.
- The upstream commit is GPL-3.0 and its UPSTREAMS row keeps the commit link and `@InukaAsith`'s
  credit. The replayed fixtures are rewritten for the Mac host, credit the upstream test files and
  author in their comment, and copy no code from DuoDesk.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Mac input mods, upstream fixtures included | `node mac/test/input-mods.js` | 0 (`mac mods input ok`) |
| Same under the runner | `node --test mac/test/input-mods.js` | 0 (1 pass, 0 fail) |
| Viewer bit parity | `node shared/test/viewer-key-mods-parity.js` | 0 |
| Mac text input | `node mac/test/input-text.js` | 0 |
| Mod settle planner | `xcrun swiftc -o ~/orca/tmp/t3-input-mods/mod-settle Sources/macshare-helper/ModSettle.swift test/mod-settle.swift && ~/orca/tmp/t3-input-mods/mod-settle` (from `mac-helper/`) | 0 (`mod settle: ok`) |

# Receipt: a cancelled Reply's re-armed timer really closes the window

- Branch: `t3/notifpop-escape-rearm-test` (from `2798fd03`)
- One commit: the test, its `docs/tests.md` row, this receipt.
- Test-only: `shared/test/notifpop-escape.js`. No renderer or product source changed.

## Why

The test only asserted that a timer handle was truthy after an empty Reply was cancelled with
Escape. A handle proves a timer was set once, not that it will close the window: a mutant that
skips the re-arm could still leave the old handle and pass. The manager's own timers now run on a
controlled clock, so the test advances time and checks the window is actually removed, and that a
protected draft survives while the other windows close.

## What changed

`shared/test/notifpop-escape.js`:

- `makeClock()` replaces `global.setTimeout`/`clearTimeout` around the real manager only;
  `advance(ms)` fires due timers in time-then-id order. The page keeps its injected immediate
  timeout, so nothing else changes.
- Empty cancelled Replies (three windows): typing false, a live timer each, a fourth distinct
  pop-up still opens under the cap, nothing closes at `SHOW_MS - 1`, all close at `SHOW_MS`.
- A non-empty draft: typing stays true, the words stay, and the draft is still there after the
  other windows' timers fire.
- An offer that expired while typing: Escape on the empty box clears typing and the window closes
  on its timer.

`docs/tests.md`: the row now says the clock is controlled, that the windows really close, and that
the skipping mutant turns the test red.

## Tests

Interpreter: Node v26.15.0 on this Mac (`.node-version` pins 22.24.0). Exits read from the log.

| Check | Command | Exit |
|---|---|---|
| Test | `node shared/test/notifpop-escape.js` | 0 (`notifpop escape ok`) |
| Syntax | `node --check shared/test/notifpop-escape.js` | 0 |
| Adjacent shared notification tests | every tracked `shared/test/notif*.js` (13 files, including `notifpop-escape.js`) | 0 each (13 run, 13 passed, 0 failed; re-run on pinned Node v22.24.0) |
| Mutant: `if (w.typing) this._arm(w);` in the typing handler | `node shared/test/notifpop-escape.js` | 1 (`AssertionError: every cancelled Reply holds a live timer`) |
| Mutant reverted | `node shared/test/notifpop-escape.js` | 0 |

## Limitations

- The DOM, Electron windows and IPC are stand-ins; this checks the manager's state, list and timer
  behaviour, not real drawing, focus or window lifetime.
- The clock is controlled: the 7 s delay is advanced, never waited out.
- No real notification, device, input, contact, signing, build, push, stash or delegation ran.

# Receipt: the pop-up test reads the window's closed flag, not only its entry (SubQ writer, round 3/3)

- Worktree: `t3-a29cf792-f5eafb0565ef7bc9` at `622accd7`; this receipt is committed with the change.
- Test-only: `shared/test/notifpop-escape.js`, its `docs/tests.md` row, this receipt. No product source changed.

## Why

HOLD: the test proved a re-armed timer by the entry leaving `pop.wins`. A mutant that removes the
entry from `pop.wins` without closing the actual window passed. The stub `BrowserWindow` already
records `closed` in `close()`, but no assertion read it.

## What changed

`shared/test/notifpop-escape.js` (the stub's `closed` flag is asserted in all three scenarios):

- Three cancelled empty Replies and D: A's window is captured before D opens and is closed when the
  cap evicts it; B, C and D's windows are open at `SHOW_MS - 1` and closed after `SHOW_MS`.
- A protected draft: its window is still not closed after the other windows' timers fire.
- An offer that expired while typing: its window is open while expired and typing, and closed after
  the Escape re-armed timer fires.

`docs/tests.md`: the row now says the stub windows are checked open and closed, and that the
no-close mutant turns the test red alongside the skipped re-arm.

## Exits (read from the log)

Interpreter: `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Green | `node shared/test/notifpop-escape.js` | 0 (`notifpop escape ok`) |
| Adjacent | `node shared/test/notifpop-cap.js`, `node shared/test/notifpop.js` | 0 each |
| Mutant before the change: `_close` removes the entry, no `w.win.close()` | the old test | 0 (HOLD reproduced: it passed) |
| Mutant after: the same | the strengthened test | 1 (`AssertionError: the cap closes A’s window, not just its entry`) |
| The same mutant, A's assertion muted | | 1 (`AssertionError: B: its window really closed, not just its entry removed`) |
| The same mutant, scenarios 1-2 muted | | 1 (`AssertionError: the expired window really closed, not just its entry removed`) |
| Mutant reverted | `node shared/test/notifpop-escape.js` | 0 |

## Limits

- The window is a stub: `closed` is a boolean set by `close()`; `isDestroyed()` always returns
  false. This proves the manager calls close, not a real window's lifetime.
- The draft's `closed === false` is a negative guard. The no-close mutant passes it by
  construction (it is checked with the real code, exit 0); it guards the opposite direction, a
  draft window closed while its entry stays.
- A mutant run stops at the first failed assertion, so the two extra mutant rows mute the earlier
  assertion or scenarios to show each later check is load-bearing.
- No device or input, contacts, signing, stash, push, delegation or heavy build ran.

## 2026-12-15 · Photos day picker reuses its options (round 1, SubQ writer)

Worktree `~/.t3/worktrees/twindesk/t3-39b42931-bce7a782e8b047a2`, branch
`t3/photos-picker-option-reuse`, base `08ebbbe7`. Scope: `shared/ui-media.js`,
`shared/test/ui-media.js`, `docs/tests.md`, this receipt. No device or input, contacts,
signing, stash, push, delegation or heavy build. Day grouping and time-zone code were
left as they are.

**Why.** Every paint in Select mode that saw a changed day signature rebuilt the whole
day `<select>` with `replaceChildren`. Appending a page changed the last day's count,
and removing one item changed one count, so both recreated every option: 3300 option
elements over 10 pages of 120 items (600 days), and 600 more for one removal.

**Fix** (`paint()` in `shared/ui-media.js`): a `dayOptions` map keyed by day key keeps
each option. On a changed signature, options for days no longer loaded are removed,
changed labels are updated in place, missing days get a new option, and
`replaceChildren` runs only when the order or the set changed. Sorting still comes
from `loadedDays()` (newest first), the update still waits while the select has focus
(as before), and `daySelect.value = pickedDay` still restores the choice. Labels use
the same `{day} ({count} loaded)` text.

**Red-first test** (`shared/test/ui-media.js`): the synthetic `el` counts created
`option` nodes (`ops.options`). The paging test asserts exactly 600 options after 10
pages, then removes one item from a loaded day and asserts no new option, the same
option element for an unchanged day, the kept chosen day, and the updated
`(1 loaded)` label.

Commands and exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0; exit read from the log):

| Check | Exit |
|---|---|
| `node --test shared/test/ui-media.js`, before the fix | 1 (1 of 19 fails: `created 3300 picker options for 600 days`) |
| the same, after the fix | 0 (19/19 pass) |
| `node --check shared/ui-media.js` | 0 |
| Adjacent: `photo-move`, `photo-alerts`, `photo-backup-lazy`, `ui-messages`, `phonehub-link.test` | 0 each |

**Limits.** The fixture is a synthetic DOM in a `vm`: it counts option creations and
models the select's children and value, not a real browser's `<select>` popup, focus
or rendering. No rendered browser check ran and no visual change was made. No
Android, iOS, Mac or Electron build ran.

---

# Receipt: Mac Files long names in narrow panels (SubQ writer, round 1/3)

- Worktree: this one (`t3-46d80005`), branch `t3/mac-files-long-name-layout`, base `877033e1`.
  `origin/main` has one later commit (`984910e1`) that this worktree does not carry; nothing was
  merged, rebased or stashed.
- Files: `mac/control-pages.css`, `mac/mesh/control-pages.css`, `shared/test/ui-files-narrow.js`,
  `docs/tests.md`, this receipt. No product JS, no device, input, contact, signing, push or
  delegation, and no heavy build.

## Correction (review HOLD)

The first receipt measured a `.pair` grid that the Files page never builds. `UI.pair`
(`mac/control.js`) returns `UI.dirOne` as soon as a direction is a `.dir-sec`, and `UI.dirSection`
(`shared/ui-look.js`) makes every `UI.dir` one; `mac/ui-files.js:182` passes two of them.
Network folders is therefore `.card-wrap > .card-title + .card.dir-one > .dir-sec + .dir-sec`,
each holding plain flex `.row`s. There is no `.pair` and no grid on this surface, so the
"591.797 px track in a 426 px grid" and "Open and the switch were outside the card" claims are
withdrawn. With `.row .text { flex: 1; min-width: 0 }` and `.row .controls { flex: none }`
(`mac/control.css`), the controls stay inside the card and an unbroken name paints over them.

The first receipt's width basis was also wrong. Its 220 px sidebar and 28 px gutters are
`mac/control.css`'s base values; this window uses `mac/control-layout.css`
(`#sidebar { width: 200px }`, `--page-gutter: clamp(16px, 2.25vw, 24px)`) and
`shared/aurora-shell.css` (`.au-shell #sidebar { width: var(--au-side-w) }`, lowered to 190 px by
its `@media (max-width: 800px)`). At the Mac window's 760 px minimum (`mac/main.js`) that is a
190 px sidebar and 17.1 px gutters (2.25vw), so the page is 535.8 px wide and a card is 533.8 px
inside its 1 px borders. The "484 px page, 482 px card content" figures are withdrawn. All
rendered geometry below is a synthetic CSS stress case, not a measurement of the shipping page.

Finally, the Network labels are not literal strings, and there are no direction heads or chips.
`UI.dir` is called with no role, soon or route (`mac/ui-files.js`), so it returns `UI.dirSection`
→ `UI.dirOne`: plain `.row`s in a `.card.dir-one`. The row labels are `{name}` templates
(`Share a folder with {name}`, `Accept files from {name}`, `Open {name}’s shared folder`) that
`UI.names` (`mac/control.js`) fills through its `[data-peer]` pass with `UI.sidePeer`'s words, the
localized "the other device" ("other devices" in Multi-device); the per-drive rows are literal
and keep the device's own name. The long unbroken strings these rows carry are a folder path or
an error hint, not a device name. The Send progress
lines are `UI.note('info', …)` (`mac/ui-files.js`), a `div.note.info` whose text is set with
`textContent` (`mac/control.js`), not a `span`; a pausable batch is a `UI.row` with a Pause button
instead. The "1005.3 px span" claim is withdrawn. The wrap
rule is unchanged and is still the fix; only the account of what it fixes is corrected.

## Reproduced (synthetic CSS stress case, before the fix)

This is a local headless-Chrome render on macOS, not CI and not the Electron app. It used the
shipping class structure above and the real `mac/control.css`, `mac/control-layout.css`,
`mac/control-pages.css`, `shared/ui-look.css` and `shared/aurora-shell.css`, with synthetic
unbroken strings (a device name, a German file name, a received path) at a constructed width.
The first receipt's exact pixel figures were taken with the wrong 220/28 width basis, so they
are withdrawn and not restated as shipping-layout measurements. What the stress case shows is
directional, and it follows from the source:

| Surface | What the source establishes |
|---|---|
| Network folders (`.card.dir-one > .dir-sec`), narrow, Direct only (Multi-device hides the card: `netFolders.hidden = inMesh`) | each `.row` puts `text { flex: 1; min-width: 0 }` beside `controls { flex: none }`. A long unbroken label or hint cannot widen the text column, so it overflows it and paints over the controls; the card's `overflow: hidden` clips at the card edge |
| Shared folders row, narrow | the same row geometry: the label and hint share the shrinkable text column beside fixed buttons |
| Recent row, narrow | `.hist-text { flex: 1; min-width: 0 }`; `.hist-preview` is one ellipsized line by design |
| Send progress note, narrow | `div.note.info` (textContent) is a flex container with 14 px side padding, so long unbroken text can exceed its content box |

The stress case was read from the rendered DOM's `getBoundingClientRect` and
`scrollWidth`/`clientWidth` in a `--headless=new --dump-dom` run, not from reading pixels; no
screenshot was taken.

The File Shelf panel (a fixed-width panel) was already sound in the same synthetic render: a long
German, Russian or Japanese name wrapped, the name's horizontal overflow was 0, and Show in Finder
ended inside the row. It got coverage only.

## Fix

One scoped rule, in both the Direct and the Multi-device Files stylesheets:

```css
#page-files .row .text,
#page-files .hist-text,
#page-files .note { overflow-wrap: anywhere; }
```

`anywhere` (not `break-word`) also lowers the min-content width, so a name wraps inside its own
column instead of overflowing it.

## Verified

Source check: `#page-files .row .text`, `#page-files .hist-text` and `#page-files .note` set
`overflow-wrap: anywhere` in both `mac/control-pages.css` and `mac/mesh/control-pages.css`, and
the committed fixture (`shared/test/ui-files-narrow.js`) pins those selectors and the layout
facts they depend on. `anywhere` (not `break-word`) also lowers the min-content width, so the
text wraps inside its column.

The first receipt's rendered after-numbers (0 overflow, and the "456 px inside the 484 px note")
were taken at the wrong width basis, and the progress note is a `div`, not a `span`. They are
withdrawn; this round verified against source and did not re-render at 760 px.

## Exits (read from the log; pinned Node 22.24.0)

| Check | Command | Exit |
|---|---|---|
| New fixture | `node shared/test/ui-files-narrow.js` | 0 (3 tests, 0 fail) |
| Mutant: `anywhere` → `break-word` in `mac/control-pages.css` | the same | 1 (`not ok 2 - a long name wraps in the Files page`, expected `anywhere`) |
| Mutant: the rule removed from `mac/mesh/control-pages.css` | the same | 1 (same test) |
| Adjacent files fixture | `node shared/test/label-literal-files.js` | 0 |
| Syntax | `node --check shared/test/ui-files-narrow.js` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Whitespace | `git diff --check` | 0 |

## Limits

- All rendered geometry in this receipt is a synthetic CSS stress case: real stylesheets and the
  shipping class structure, but synthetic unbroken strings at a constructed width. It is not the
  shipping page, not the Electron app, and not CI. The app's window chrome, zoom and user font
  were not exercised.
- The first receipt's pixel figures used a 220/28 width basis this window does not use, and its
  progress note was a `span` where the code makes a `div` with `textContent`. Both are withdrawn
  rather than re-numbered: this round verified against source and did not re-render at 760 px.
- Network folder labels are the localized "the other device" filled by `UI.names`' post-build
  pass, not device names. The long unbroken strings the page really shows are a shared folder's
  path (its leaf is the label, the path and chosen phones the hint) or an error hint (the status
  note), so those, not a device name, are the stress case.
- The committed fixture is a source pin (the wrap rule and the layout facts it depends on), not
  a layout engine.
- The Mac Files page at an enlarged app font, with a live transfer, and the File Shelf on a
  received file were not exercised. No translation file was changed. No push.

---

# Receipt: the reordered SVG portal case asserts the exact rebuilt line

- Worktree: `.t3/worktrees/twindesk/t3-1a9d4885-f54ac62e178909fb`
- Branch: `t3/cursor-portal-svg-regression`, based on `d1327193`
- Files: `shared/test/cursor-portals-ui.js`, this receipt. Test-only: no product code, no docs row
  change (the existing Cursor portal direction row already says focus is kept across a redraw),
  no push.

## Why

The reorder case focused `ord-b`'s saved hit line, redrew with the rules reordered, and then checked
`document.activeElement` by class, rule id and geometry. A redraw that skipped focus restoration
leaves `document.activeElement` on the detached old line, and that detached line still has
`cp-saved-hit`, `data-rule-id: ord-b` and the same `x1, y1, x2, y2`. So all three checks passed while
nothing had been restored. Only node identity tells the rebuilt line from the detached one.

## What the test does

After the reorder it finds the rebuilt `ord-b` line in the redrawn panel and asserts, in both
`cp-mine` and `cp-theirs`, that `document.activeElement` is not the old line and is exactly that
rebuilt node. The existing class, rule-id and geometry checks stay. List rows are untouched.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Portal editor suite | `~/orca/tmp/node-22.24.0/bin/node shared/test/cursor-portals-ui.js` | 0 |
| Mutation: `restoreFocus(savedFocus)` removed from `redraw` (focus restoration skipped) | same command | 1 (`cp-mine: the old hit line was replaced`, caught by the earlier focus block first) |
| Same mutation with the earlier focus block temporarily bypassed, to isolate this case | same command | 1 (`cp-mine: focus left the detached old line`; actual and expected both show `data-rule-id: ord-b` and the same geometry, so the old id+geometry checks would have passed) |
| Same mutation with the earlier focus block bypassed and the two new identity assertions removed, stopped right after the ord-b checks | same command | 0 (the old class/id/geometry checks accept the detached line: the gap above) |

Both temporary edits were reverted: `git diff --quiet shared/ui-cursor-portals.js` passes and the
test file matches its committed form.

## Limits

- Test-only: no product code changed, no build ran, nothing installed.
- The fake DOM is a stand-in page; no real browser, device or input was involved.
- No contacts, signing, stash, push or delegation.

---

# Receipt: stage local distribution build 176 (SubQ writer, round 1/3)

- worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-8fca0e87-4ec80bfff409accd`
- branch: `t3/stage-local-build-176`, base `63ac94ab` (fork main)
- head: this commit (the receipt is committed with it)
- files: `ios/ForkBuild.xcconfig`, this receipt. No other edit.

## Change

`CURRENT_PROJECT_VERSION = 175` -> `176` in `ios/ForkBuild.xcconfig`, once, for the local
distribution build 176. macOS and iOS use it as `CFBundleVersion`; Android adds 100000
(`versionCode` 100176); About pads it to at least three digits (`176`). The comment lines above
the value are unchanged.

## Verify (exit read from the log)

| Check | Command | Result |
|---|---|---|
| Counter parse | `sh mac/scripts/fork-build.sh .` | exit 0, prints `176` |
| Diff | `git diff` | one line changed in `ios/ForkBuild.xcconfig` (`175` -> `176`) plus this appended receipt section; no other file |

## Limits

- No build, no device, no input, no contacts, no signing, no stash, no push, no delegation.
- Nothing is pushed.

---

# Receipt: keep an expired Reply draft reachable (SubQ writer, round 1/3)

- Branch: `t3/preserve-expired-reply-draft`, base `2798fd03` (`alexfoxtm/main` `74c79590` is an ancestor).
- Files: `shared/notifpop-page.js`, `shared/test/notifpop-escape.js`, `docs/tests.md`, this receipt. No push, no device, no build.

## Finding

Escape with a non-empty draft sets `replying = false` and keeps the words in the box (the manager keeps protecting the window). When the offer then expires, the manager's view drops `reply`, so the Reply button is gone; the row stayed hidden and the words had no way back.

## Fix (`shared/notifpop-page.js`)

- `render()` reads the box's trimmed text. When the offer is expired and a draft exists, the Reply row is shown even with `replying` false (`hidden = !replying && !(draft && expired)`). It is not focused, and no logging or persistence is added: the words stay in the DOM input.
- `Send` stays disabled while expired (unchanged), and the form's submit handler refuses an expired offer before calling `api.reply`, because Enter submits even with a disabled Send button.
- Empty Escape is unchanged: it hides the row and sends `typing(false)`. A non-empty Escape still keeps the draft and its protection.

## Tests (`shared/test/notifpop-escape.js`, the real page, preload and manager with a synthetic DOM and IPC)

- Draft, Escape, expiry: the row comes back with the same words, Send is disabled, the page never asks to send, the manager records no reply, the focus count is unchanged and `typing` stays true.
- A different offer reusing the ID opens its own window; the old draft stays readable and unsendable.
- A re-shown item is live and its kept draft sends only in the synthetic manager case, where items have no origin or Reply session; in Direct and Mesh a gone removes the history row and the next post is bound to a new Reply session, so the kept draft stays on its expired window and cannot send.
- Existing cases unchanged: empty Escape releases, the cap, non-empty protection.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version`).

| Check | Command | Exit |
|---|---|---|
| Regression | `node shared/test/notifpop-escape.js` | 0 (`notifpop escape ok`) |
| Mutant: row line reverted to `hidden = !replying` | same | 1 (`the draft row comes back after expiry`) |
| Mutant: submit guard removed | same | 1 (`the page does not even ask to send an expired draft`) |
| Pop-up manager | `node shared/test/notifpop.js` | 0 (`notifpop ok`) |
| Pop-up cap | `node shared/test/notifpop-cap.js` | 0 (`notifpop cap ok`) |
| Related | `notif-pause`, `notif-origin`, `notif-delivery`, `notif-quiet-wiring`, `page-scripts` | 0 each |
| Syntax | `node --check shared/notifpop-page.js shared/test/notifpop-escape.js` | 0 each |

## Limits

Synthetic renderer only: no real notification, window, phone, contacts or device input. In capsule mode the CSS hides the row until the pointer opens the pill, so access there is by hovering, as Reply already is. The page's own refusal is asserted for an expired offer; a replaced offer stays on its pinned old window, which remains expired and unsendable. The same-offer resend is asserted only in the synthetic manager case without origin/session: in Direct and Mesh, gone removes the history row and the next post is bound to a new Reply session (`shared/notifacts.js`), so a real re-post is a new offer and the kept draft cannot send to it. Nothing is pushed.

## Round 2/3: the reviewed timer fixture

- Integrated the reviewed timer fixture from `76ff39ca` ("Verify that cancelled Reply timers close the popup windows") into `shared/test/notifpop-escape.js` only: the manager's own timers run on a controlled clock, so a re-armed timer is proven by the stub window's closed flag, not only by the entry leaving `pop.wins`. All timer, closed-flag and draft assertions are kept, and the real `setTimeout`/`clearTimeout` are restored before the file ends.
- The scope above is corrected: the same-offer resend is asserted only in the synthetic manager case without origin/session. In Direct and Mesh, gone removes the history row and the next post is bound to a new Reply session (`shared/notifacts.js`), so a kept draft cannot send to a real re-post.

| Check | Command | Exit |
|---|---|---|
| Combined fixture | `node shared/test/notifpop-escape.js` (Node 22.24.0) | 0 (`notifpop escape ok`) |
| Pop-up manager | `node shared/test/notifpop.js` | 0 (`notifpop ok`) |
| Pop-up cap | `node shared/test/notifpop-cap.js` | 0 (`notifpop cap ok`) |
| Related | `notif-pause`, `notif-origin`, `notif-delivery`, `notif-quiet-wiring`, `page-scripts` | 0 each |
| Syntax | `node --check shared/test/notifpop-escape.js` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

Round-2 limits: no mutant was rerun; the clock stubs the manager's timers only, and the page keeps its own immediate `setTimeout`, so page-side timing is not modelled. No device, input, contacts, real notification, signing, stash, push, delegation or heavy build ran.

## 2026-12-15 — Photos time-zone regrouping decision

**DROP** the proposed day-index and time-zone changes in 25d78ff6..c2d0ddc3.
This closes the item. No owner decision or further implementation pass is pending.

Independent review reproduced a selection change in the synthetic Photos fixture
after the third round and the extra post-design pass. If the picker has focus
when the time zone changes, clicking Select loaded day can blur the picker first.
The blur repaints the options before the click handler runs. That same click can
then select a different day or include a photo that the previous label excluded.
The button-already-focused tests passed but missed that event order.

The performance gain does not justify selecting unseen items for a possible
Save or Remove action. Leave the candidate out of fork main and retain the
independent picker option reuse from 467ab8b6. No runtime change in this decision.

---

# Receipt: Home controls typecheck against the iPhoneOS SDK at iOS 16

- Worktree: `~/.t3/worktrees/twindesk/t3-57d42247-99dd5ea01ff4affd`
- Branch: `t3/verify-home-control-typechecking`, base `63ac94ab`
- Files: `ios/test/run-home-controls-typecheck.py` (new), `docs/tests.md`, this receipt. Test-only:
  no product code, no change to `shared/test/ios-home-control-row.js`, no revival of the held text
  pin, no push.

## Why

`shared/test/ios-home-control-row.js` is a source-text pin: it proves the `ViewThatFits` wrapper
and the shared `controlButtons` group are shaped as reviewed, but it never compiles them. A
stubbed `ViewThatFits`, `HStack` or `Button` has no generic constraint and no availability, so an
SDK signature change, an API newer than the iOS 16 deployment target, or a generic-inference
failure still passes it. That is a meaningful uncovered gap for the adaptive controls, so this
adds a small standalone extraction fixture in the `run-files-transfer-typecheck.py` pattern.

## What the fixture does

It reads `ios/TwinDesk/UI/HomeView.swift`, extracts the `controls` card and the `controlButtons`
group by their exact declarations, and typechecks them with
`xcrun --sdk iphoneos swiftc -typecheck -target arm64-apple-ios16.0` against the real SwiftUI,
with production `I18n.swift` for `tr`. The Core object (Computer, DevCtl with its Can OptionSet)
and the CardHeader, osSymbol, batteryText, glassCard and secondaryButton stand-ins are minimal.
Nothing links, runs, renders, or needs a device or signing.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Green | `python3 ios/test/run-home-controls-typecheck.py` | 0 |
| Existing text pin (unchanged) | `node shared/test/ios-home-control-row.js` | 0 |
| Mutant: `ContentUnavailableView(...)` (iOS 17) added to the card | text pin | 0 |
| Same mutant | the new typecheck | 1 (`'ContentUnavailableView' is only available in iOS 17.0 or newer`) |
| Mutant: Slider binding's get returns `Double?` | text pin | 0 |
| Same mutant | the new typecheck | 1 (`value of optional type 'Double?' must be unwrapped to a value of type 'Double'`) |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 |

The mutants ran on disposable copies under `~/orca/tmp`; the worktree's `HomeView.swift` was
never edited (`git diff --quiet ios/TwinDesk/UI/HomeView.swift` passes).

## Limits

- Swift typecheck only: no device, simulator, render, Dynamic Type size, VoiceOver or app build is
  exercised, and `-typecheck` proves the declarations compile, not how they lay out.
- Structure is still the text pin's job; this fixture does not assert that `ViewThatFits` remains
  in the card, only that whatever declarations are there compile at iOS 16.
- The extraction assumes the anchored declarations close at four-space indentation; a change to
  that shape exits with a clear message rather than passing silently.
- The glass modifiers and Core types are stand-ins, so their real signatures are not checked here.

---

# Fix: search keeps focus return when its control is replaced

- Branch: `t3/mac-search-focus-return`, base `d1327193` (`alexfoxtm/main` in this worktree).
- Files: `shared/ui-search.js` (the close), `shared/test/search-dismiss.js` (new), `shared/test/search-opens-gear.js` (stub), `docs/tests.md`, this receipt.
- No device, real input, contacts, external copy, signing, stash, push, delegation or app build.

## Why

Search remembered `document.activeElement` when it opened and focused it again when it
closed. A state render can replace that control while the dialog is open (the Aurora shell
rebuilds device cards and pages). `focus()` on a detached node does nothing, so after Escape
or ⌘K the removed input left focus on the page body: a keyboard user lost their place.
Reproduced in Direct and Mesh before the fix.

## What changed

`close()` focuses the remembered control only while it can still take focus (connected, not
disabled, not under `[hidden]`/`[inert]`), and otherwise the shell's `.au-command` Search
button, which both Mac windows keep. Nothing else about search changed.

The existing `search-opens-gear` stub had no `document.querySelector`; a real document has
it, and the new fallback reads it, so the stub now returns null (no shell button there).

## Tests

`shared/test/search-dismiss.js` runs the search in a synthetic DOM for Direct and Mesh:
Escape and ⌘K each close it and return focus to the initiating control, and a control
removed while it is open hands focus to `.au-command`, never `body`. It also checks that both
`mac/control.html` and `mac/mesh/control.html` load `ui-search.js` and `aurora-shell.js`.

| Check | Command | Exit |
|---|---|---|
| Red first | `node shared/test/search-dismiss.js` before the fix | 1 (2 of 8 fail: Direct and Mesh replaced control, actual `body`) |
| Fixed | `node shared/test/search-dismiss.js` | 0 (8/8 pass) |
| Runner | `node --test shared/test/search-dismiss.js` | 0 (8 pass, 0 fail) |
| Same on the gate's Node | `~/orca/tmp/node-22.24.0/bin/node shared/test/search-dismiss.js` | 0 |
| Adjacent | `node shared/test/search-opens-gear.js` (4 pass), `node shared/test/search.js`, `node shared/test/page-scripts.js`, `node mac/test/page-idle.js`, `node shared/test/label-literal-files.js` | 0 each |
| Syntax | `node --check shared/ui-search.js` and `node --check shared/test/search-dismiss.js` | 0 each |

**Limits.** The fixture is a synthetic DOM in a `vm`, not real browser focus or a rendered
window: no Electron run, screenshot or VoiceOver check. The fallback target is the Search
button only. No Android, iOS or Mac build ran. A full shared-suite run was started and
stopped after 101 files; its only failures were `MODULE_NOT_FOUND` (`ws` and similar) in this
worktree, unrelated to search. **Corrected by R2 below:** the run completed 142 tests, 136
passed, 6 failed (5 missing `ws`, 1 `inputlane.js` assertion, not ws).

---

# Receipt R2: search focus return, corrected sweep count and failure list

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-c8e32c73-3e9b4c6b6e21faf7` at `50c10084`.
- Files: this receipt only. No code change, no device or input, no contacts, no signing, no stash, no push, no delegation, no heavy build.

## Corrections to the Limits line above

- **Count:** the run was not 101 files. The completed run in `~/orca/tmp/t3-search-dismiss` (`exits.txt`) has 142 shared tests: 136 exit 0, 6 exit 1.
- **Failures:** they were not "only `ws`". Five are missing `ws` (`Cannot find module 'ws'`, an environment gap on that `NODE_PATH`): `ble-lan.js`, `cableonly.js`, `cam-multi.test.js`, `fx2-welcome.js`, `hub-audio-route.test.js`. The sixth is a real assertion failure in `inputlane.js`, not ws: `two tail resends`, expected 4, got 3, at `shared/test/inputlane.js:210` (`inputlane.js.log`).
- **Unrelated:** `50c10084` touches only `shared/ui-search.js`, `shared/test/search-dismiss.js`, `shared/test/search-opens-gear.js`, `docs/tests.md` and this receipt; `inputlane.js` is not among them.

## Focused rerun (pinned interpreter)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Focused | `node shared/test/search-dismiss.js` | 0 (8 pass, 0 fail) |

## 2026-12-15 · Files Cancel names identical concurrent sends (round 1, from 08ebbbe7)

Worktree this one, branch `t3/ipad-files-voiceover-cancel`, base `08ebbbe7`. Scope: `ios/TwinDesk/UI/FilesView.swift`, `ios/test/run-files-view.py`, the eight `ios/TwinDesk/Lang/*.json` catalogs, `docs/tests.md`, this receipt. No device or input, contacts, signing, stash, push, delegation or heavy build.

**Reachable.** The earlier Cancel-label round reduced each name to its leaf, so two sends running at once with the same leaf still announced the same "Cancel sending {name}". That is reachable: `Files.send()` inserts a new batch per send and the Files page stays usable while transfers run, a one-file batch is named by its leaf (uniquified only inside one send, not across them), and every multi-file batch is named "{count} items", so any two concurrent sends of equal item count collide too. Up to 30 rows show at once, every unfinished outgoing row draws Cancel in both row variants, and each row is a separate VoiceOver element.

**Fix** (`transferCancel` in `FilesView.swift`). The label still names only the leaf. When more than one unfinished outgoing batch shares that leaf, it appends that batch's place among them, oldest first: `Cancel sending {name} ({index} of {count})`. A lone send keeps the old `Cancel sending {name}`. The visible Cancel text, layout, action, the out/in permission rule, and leaf-only privacy are unchanged; only the accessibility label differs.

**Synthetic regression first** (`ios/test/run-files-view.py`). The batch list now reaches the fixture (as the page keeps it, newest first). Two concurrent sends of `Photos/IMG_0001.HEIC` and `Backup/IMG_0001.HEIC`, and two concurrent `2 items` batches, must each produce different Cancel labels for their two batches, while one send's two row variants stay equal and no label contains `/`. The different-name scenario still expects the plain labels.

| Tree | Command | Exit |
|---|---|---|
| Before the fix | `python3 ios/test/run-files-view.py` | 1 (2 FAIL: same leaf names, and equal item counts, had equal Cancel names) |
| After the fix | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`) |

**Other exits** (read from the log).

| Check | Command | Exit |
|---|---|---|
| Device-SDK typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 |
| iOS catalogs | `node shared/test/ios-i18n.js` | 0 (`1195 texts in 8 languages, placeholders checked`) |
| Parse | `xcrun swiftc -parse ios/TwinDesk/UI/FilesView.swift` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`27 reachable, 0 not`) |

**Limits.**

- The fixture records label strings; it does not run VoiceOver, so how the numbered label is spoken, and in what order with the row's name and percent, is untested. No iPad or iPhone was run.
- The number is this moment's place among unfinished same-named sends, so it can renumber when one of them finishes; at any moment it is distinct.
- It counts unfinished outgoing batches even beyond the 30 rows drawn, which cannot be reached anyway.
- The translations are drafted in the catalogs, not reviewed by a speaker.
- No app build; nothing is pushed.

## 2026-12-15 · Files Cancel names when a filename looks numbered (round 2, from 6440839a)

Worktree this one, branch `t3/ipad-files-voiceover-cancel`, base `6440839a`. Scope: `ios/TwinDesk/UI/FilesView.swift`, `ios/test/run-files-view.py`, `docs/tests.md`, this receipt. No catalog changed: the fix reuses the existing numbered key, so the text count stays 1195. No device or input, contacts, signing, stash, push, delegation or heavy build.

**Reachable (reviewer HOLD).** Round 1 numbered only sends that shared a leaf name. A file literally named `2 items (1 of 2)` is a lone send, so its plain label equaled the first of two numbered `2 items` batches, both announcing `Cancel sending 2 items (1 of 2)`.

**Fix** (`transferCancel` in `FilesView.swift`). The label still names only the leaf. Each active (unfinished outgoing) send first gets its round-1 base label. If any two base labels are equal, every active send is instead numbered by its unique place across all active sends, oldest first: `Cancel sending {name} ({index} of {count})`. The place is unique per send, so the final labels are distinct. A lone send with no collision keeps `Cancel sending {name}`. The visible Cancel text, layout, action, the out/in permission rule and leaf-only privacy are unchanged; only the accessibility label differs.

**Synthetic regression first** (`ios/test/run-files-view.py`). Two `2 items` batches plus a file named `2 items (1 of 2)` must give three different Cancel labels, and no label may contain `/`.

| Tree | Command | Exit |
|---|---|---|
| Before the fix | `python3 ios/test/run-files-view.py` | 1 (1 FAIL: the numbered batch and the file named like it had the same Cancel name) |
| After the fix | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`) |

**Other exits** (read from the log).

| Check | Command | Exit |
|---|---|---|
| Device-SDK typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 |
| iOS catalogs | `node shared/test/ios-i18n.js` | 0 (`1195 texts in 8 languages, placeholders checked`) |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`27 reachable, 0 not`) |

**Limits.**

- The fixture records label strings; it does not run VoiceOver, so how the disambiguated label is spoken, and in what order with the row's name and percent, is untested. No iPad or iPhone was run.
- When a collision exists, every active send is renumbered, so an unrelated send's number can change as sends start or finish; at any moment the labels are distinct.
- It counts unfinished outgoing batches even beyond the 30 rows drawn, which cannot be reached anyway.
- The existing numbered translation is reused, not reviewed by a speaker.
- No app build; nothing is pushed.

## 2026-12-15 · Files Cancel labels do linear work per redraw (round 3, from cb727086)

Worktree this one, branch `t3/ipad-files-voiceover-cancel`, base `cb727086`. Scope: `ios/TwinDesk/UI/FilesView.swift`, `ios/test/run-files-view.py`, `docs/tests.md`, this receipt. No catalog changed (the keys and text count stay as in round 2). No device or input, contacts, signing, stash, push, delegation or heavy build.

**Why (reviewer R3).** Every Cancel label rebuilt its base by filtering all active sends and calling `leaf` on each candidate, and that base ran once per active send plus once for the row, in both row variants. With 30 active sends that is 30 × 30 = 900 pairwise leaf comparisons per base pass, 54,000 across 30 rows × 2 variants. Counted as name reads (one `lastPathComponent` each) it is 961 per Cancel and 57,660 per redraw. The page draws up to 30 rows, and each unfinished outgoing row draws Cancel twice through `ViewThatFits`, so this is the real per-redraw cost, not a micro-benchmark.

**Fix** (`transferCancel` in `FilesView.swift`). The labels are unchanged: still leaf-only, still numbered among same-named sends oldest first, still renumbered across all active sends when any two base labels collide, and the button still cancels `b.id`. Only how they are found changed. One pass reads each active send's leaf; `counts` and `places` (and a `leaves` index by `rowID`) are built from that pass; `base` is now a dictionary lookup instead of a scan. The final collision branch and its `active.firstIndex` stay as they were.

**Synthetic work first** (`ios/test/run-files-view.py`). The fixture's `Files.Batch.name` is now a counted getter, so a leaf read is observed rather than timed. A new scenario renders one Cancel with 30 and with 60 active sends and requires at most two name reads per send, plus 60 reads no more than twice 30 plus a constant. Against the round-2 code it printed `measured: 961 leaf reads for 30 active sends, 3721 for 60` and failed three checks; with the fix it prints `measured: 30 leaf reads for 30 active sends, 60 for 60` and passes.

| Tree | Command | Exit | Name reads, one Cancel |
|---|---|---|---|
| Before the fix (`cb727086`) | `python3 ios/test/run-files-view.py` | 1 (3 FAIL) | 961 for 30 sends, 3721 for 60 |
| After the fix | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`) | 30 for 30 sends, 60 for 60 |

That is 1,800 name reads per 30-row redraw after, from 57,660 before (32× less), and the count grows with the sends instead of their pairs.

**Other exits** (read from the log).

| Check | Command | Exit |
|---|---|---|
| Device-SDK typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 |
| Parse | `xcrun swiftc -parse -swift-version 5 ios/TwinDesk/UI/FilesView.swift` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`27 reachable, 0 not`) |

**Limits.**

- The fixture counts name reads, not wall time. `lastPathComponent` is assumed to be the dominant cost of a leaf; the count is the evidence, not a stopwatch.
- It measures one Cancel call. The 30-row redraw figure is that count times the rows and variants the page draws, as the reviewer counted them.
- The label strings are still not spoken by VoiceOver, and no iPad or iPhone was run.
- No app build; nothing is pushed.

---

# Receipt: the expired Reply notice points at the next notification (integrated)

- Worktree: `.t3/worktrees/twindesk/t3-e0742c54-b0019364e11ddea3`
- Branch: `t3/integrate-notice-copy-catalogs`, based on `d79411ea`; integrated `f28308aa`
  ("Clarify the expired Reply notice", reviewed, based on `63ac94ab`).
- Head: this commit (the receipt is committed with it).
- Files: `shared/notifpop-page.js`, the nine `shared/lang/*.js` catalogs,
  `shared/test/notifpop-escape.js`, `docs/tests.md` (its existing pop-up Reply cancellation row),
  this receipt. No push.

## What was integrated

Only `f28308aa`'s copy, catalogs and assertions; its commit was not replayed and none of its
runtime replaced `d79411ea`'s:

- The expired notice now reads "This notification expired. Reply from the next notification.",
  with `f28308aa`'s reason: in Direct and Mesh a `gone` removes the history row, so the next post is
  a new Reply session.
- `d79411ea`'s draft visibility and send guard are kept: the Reply row still comes back for a draft
  after expiry, Send stays disabled, and Enter still refuses an expired offer.
- The old key stays in the catalogs for chat notes (`shared/ui-messages.js`); the new key is added
  beside it in all nine catalogs (`en` source, `de`, `es`, `he`, `pt-BR`, `ru`, `tr`, `zh-CN`,
  `zh-TW`).
- `f28308aa`'s assertions were adapted into `d79411ea`'s existing "An offer that expired while
  typing" case: the exact notice without a draft and with a kept draft, Send disabled both times,
  and the draft words kept. Every earlier draft, replacement-offer, re-shown-offer, timer and
  closed-flag assertion remains.
- `docs/tests.md`'s pop-up Reply cancellation row says the notice points at the next notification
  and Send stays disabled with or without a draft.
- Receipt history is preserved: this section is appended and the earlier receipts are unchanged.

## Tests (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0).

| Check | Command | Exit |
|---|---|---|
| Pop-up Reply fixture | `node shared/test/notifpop-escape.js` | 0 (`notifpop escape ok`) |
| Catalog keys and placeholders | `node shared/test/i18n.js` | 0 (3914 catalog entries) |
| Pop-up manager | `node shared/test/notifpop.js` | 0 (`notifpop ok`) |
| Pop-up cap | `node shared/test/notifpop-cap.js` | 0 (`notifpop cap ok`) |
| Catalog loading | `node shared/test/lang-pick.js` | 0 (9 pages load one language) |
| Syntax | `node --check shared/notifpop-page.js` and `node --check shared/test/notifpop-escape.js` | 0 each |
| Mutation: the old notice restored in the page | `node shared/test/notifpop-escape.js` | 1 (`without a draft: the notice points at the next notification`) |

The mutation was reverted; the restored fixture exits 0.

## Limits

- No device, screen input or taps, contacts, real notifications, signing, stash, push, delegation
  or heavy build.
- Synthetic renderer only: a stand-in DOM and Electron, the real page/preload/manager scripts.
- The assertions read the English source; the eight translations pass the catalog key/placeholder
  check but were not rendered or reviewed by a native speaker.
- Nothing is pushed.

---

# Receipt: the Photos day picker option reuse in a real browser DOM (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-340adc75-a9e9af1c03d1e6e1`, base `63ac94ab`.
- Files: `shared/test/photos-day-picker.html` (new, optional browser fixture), the matching
  `docs/tests.md` row, this receipt. No product code changed. No device or input, real photos,
  contacts, signing, stash, push, delegation or heavy build. No day-grouping or time-zone change
  (no zone regroup work). `AGENTS.md` needed no rule change: the fixture is indexed from
  `docs/tests.md`, which is the doc a session working on this behavior has open.

## Why

The node fixture (`shared/test/ui-media.js`) proved the option reuse in a synthetic DOM in a
`vm`, and its receipt stated the limit: it models the select's children and value, not a real
browser's `<select>`, focus or option identity. This fixture closes the parts a real DOM can:
focus and blur are the browser's, an option is a real `HTMLOptionElement`, `select.value` and
`selectedOptions` follow the browser's rules when options are detached and reattached, and node
identity is the DOM's.

## The fixture

`shared/test/photos-day-picker.html` loads the real `shared/ui-media.js` into the real document
with a minimal UI kit (the same surface the node fixture stubs), mounts the Photos tab, and
delivers synthetic pages through the real `media.list` handler: 120 items a page, 2 items a day,
so 60 new local days a page and 600 over 10 pages. A `MutationObserver` on the day `<select>`
records added and removed option nodes; unique node identities are counted separately from
mutation records, so a reattached option counts once. Seven checks: page append, selection,
real focus, focus defers, blur applies, removal in place, reset.

Run (headless, verdict read from the dumped DOM, not from a notification):

```
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --virtual-time-budget=5000 --dump-dom \
  "file://$PWD/shared/test/photos-day-picker.html" | grep -q '<p id="summary">PASS'
```

Chrome 158.0.8127.108 on this Mac. The page can also be opened in a browser for a person.

## Measurements

| Phase | What the real DOM showed |
|---|---|
| 10 page appends | 600 option elements created, 600 distinct nodes ever added, 600 present; each page created its 60 new days only and the select grew 60 a page |
| Same, mutation records | 3300 additions and 2700 removals of option nodes: `replaceChildren` reattaches every kept option on each append, so identity is linear but DOM mutations are quadratic (page 2 reattaches 60 and adds 60, page 10 reattaches 540 and adds 60) |
| Identity | every first-page option is the same node in the same place after 9 more pages |
| Selection | after choosing a day and appending a page: `select.value` kept and `selectedOptions[0]` is the same option node (660 options) |
| Focus | `select.focus()` puts real focus on it (`document.activeElement`); a page arriving while focused created 0 options and made 0 option mutations, so the select stayed at 660 options |
| Blur | moving to the Select/Done button applied the pending page: 60 options created, the select went from 660 to 720 options, the chosen day kept |
| Removal | deleting one of a day's 2 items created 0 options and made 0 additions; all 720 option nodes kept their identity and order, the target label changed to `(1 loaded)` (only that label was asserted; the other labels were not compared), the chosen day stayed |
| Reset (Videos filter) | 1 option created, all 720 old options removed, 0 stale, the select holds only the new day and picks it |

Mutants (temporary edits to `shared/ui-media.js`, each reverted; `git status` clean for it after):

| Mutant | Fixture verdict |
|---|---|
| A: never reuse (`dayOptions.get` replaced by `undefined`) | FAIL 4: page append (`3300` created, expected 600), selection (selected node changed), blur (`720` created), removal (`720` created) |
| B: no focus guard (`document.activeElement !== daySelect` dropped) | FAIL 1: focus (660 options, then 720 while focused) |
| C: no `daySelect.value = pickedDay` restore | FAIL 2: selection (`2025-04-07`, expected `2026-11-26`), blur (same) |

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Browser fixture, green | the headless command above | 0 (`PASS — 7 passed, 0 failed`) |
| Node Photos suite | `~/orca/tmp/node-22.24.0/bin/node --test shared/test/ui-media.js` | 0 (19/19 pass) |
| Mutants A, B, C | the headless command, each edit | 1 each (`FAIL`, see the table; the grep for `<p id="summary">PASS` finds nothing) |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 |

## Limits

- Headless Chrome on macOS, not the Electron app and not CI: the hosted gate runs
  `shared/test/*.js`, not this page, so this is an optional fixture.
- Synthetic items only: no real photo, phone, thumbnail or permission. The
  `IntersectionObserver` callbacks were not awaited; they do not affect the day picker.
- It measures option element identity, `select.value`/`selectedOptions` and mutation counts,
  not the native select popup drawing (headless cannot open it) or screen-reader behavior.
- The reuse keeps option identity, but each append reattaches the kept options; the fixture
  records the quadratic mutation count rather than claiming "only new days" in DOM terms.
- The filter switch is the reset path measured. The device change runs the same `reset()` and
  `paint()` but also exits Select mode; the node suite covers it.
- One time zone (this Mac's), no localization (`window.I18n` absent, English fallback), and no
  day-grouping or time-zone code was touched.

---

# Receipt: cable relay outage log coalescing (SubQ writer, round 1/3)

- Branch: `t3/coalesce-wired-relay-errors`
- Code head: `d2a3c5e3` ("Coalesce repeated cable relay bind errors per outage")
- This follow-up commit adds only `receipt.md`; it changes no product file.

## Why

A relay that could not bind (`EADDRINUSE` while another process holds 47802) was retried on every poll and printed the same error each time. The retry is wanted; the repeated identical line is not.

## What changed (code commit `d2a3c5e3`)

- `mac/wired.js` and `mac/mesh/wired.js`, `_relay()`: an identical bind error is printed once per outage while retries continue; a different error prints its own line; suppressed attempts are counted; recovery prints `[wired] relay on 47802: bound after N failed attempts`; the count and seen set reset on recovery, so a later identical failure is a new outage.
- `mac/mesh/test/wired.test.js`: the regression stubs the bind for both Wired classes (Direct and Mesh).
- `docs/tests.md`: row "Cable relay outage log".

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Current regression | `node mac/mesh/test/wired.test.js` at `d2a3c5e3` | 0 (`wired: passed`) |
| Baseline regression | disposable `git archive d79411ea`, then the `d2a3c5e3` test file copied in | 1 (`AssertionError: one line per outage, not one per retry`, actual 4, expected 1) |
| Baseline probe, Mesh | disposable probe on `mac/mesh/wired.js` at `d79411ea` | 1 (`PROBE FAIL: one line per outage`) |
| Baseline probe, Direct | disposable probe on `mac/wired.js` at `d79411ea` | 1 (`PROBE FAIL: one line per outage`) |
| Current probe, Mesh | same probe on `mac/mesh/wired.js` at `d2a3c5e3` | 0 (`probe passed`) |
| Current probe, Direct | same probe on `mac/wired.js` at `d2a3c5e3` | 0 (`probe passed`) |

Both implementations were checked on their own: the committed regression loops over both classes but stops at the first (Mesh) on the baseline, so the separate per-module probe is what shows Direct fails on the baseline too and passes on the current code.

## Limits

- Node v26.15.0 on this Mac. The bind is stubbed in-process: no real relay socket, port 47802, ADB device or cable is involved, so a real `EADDRINUSE` and its recovery are not exercised.
- The probe is a disposable scratch file in `$TMPDIR`; it is not committed.
- No device, screen input, contacts, real relay, signing, stash, push, delegation or heavy build ran.


---

# Receipt: Photos viewer closing keeps the keyboard in the grid

- Branch: `t3/photos-viewer-escape-focus`, base `63ac94ab` (fork main).
- Scope: Mac Photos viewer focus only. No picker, zone or heading change.

## Why

Closing the viewer (`Escape`, or the Close button, or a removal that empties the
viewer) hid the focused viewer control, so the browser dropped focus to the page
body. That is an accessibility regression for keyboard users: the same test file
already asserts that a tile removal never lands on the body, but the viewer had
no such rule. It reproduced in the synthetic DOM, which models the blur on
hiding and removal the way a browser does.

## What changed

`shared/ui-media.js` (+32/−2):

- `view()` records the tile that had focus when the viewer opens (never on a
  step or a later picture), and on close calls `returnViewerFocus(last)`.
- `returnViewerFocus()` focuses the opener tile, else the picture last shown,
  else the Select control; it does nothing when the page is hidden or a live
  tile already kept the focus.
- `drop()` closes the viewer after the removal when no survivor is left, so the
  closing focus can never target a tile that is leaving.

`shared/test/ui-media.js` (+36): one synthetic regression test covering Escape
after navigation (opener), a removed opener (last shown tile), and the last
tiles leaving (Select).

`docs/tests.md`: the Photos grid keyboard row now states the viewer-closing
focus rule and its three cases.

## Tests

| Check | Command | Exit |
|---|---|---|
| Regression test before the fix | `node --test shared/test/ui-media.js` | 1 (failed at `Escape returns focus to the opener after navigation`) |
| Suite after the fix | `node --test shared/test/ui-media.js` | 0 (20/20 pass, 0 fail) |
| Syntax, source | `node --check shared/ui-media.js` | 0 |
| Syntax, test | `node --check shared/test/ui-media.js` | 0 |

Mutation checks (each reverted afterwards, file restored from a copy):

- Without the close restore: fails at `Escape returns focus to the opener after navigation`.
- With the opener only, no last-shown fallback: fails at `with the opener gone focus lands on the last viewed tile`.
- With the old close-before-removal order: fails at `with no tile left the focus falls back to Select`.

## Limits

- The test runs in the synthetic DOM of `shared/test/ui-media.js`; it models
  focus, focusability and the blur on hiding or removal, not real browser focus.
- No real photos, device, screen input, contacts, signing, push or heavy build
  were used.
- `receipt.md` keeps the `docs/tests.md` row's status `new`: the rule is asserted
  by the test above, but only in the synthetic DOM.

# Receipt: Photos viewer focus after a removal (review HOLD fix, SubQ writer round 2/3)

- Worktree: `t3-bb5f2800-59ac34f97ef4fc55`, branch base `0203cdd8` (the round-1 viewer-focus commit); this receipt is committed with the change.
- Files: `shared/ui-media.js`, `shared/test/ui-media.js`, `docs/tests.md`, this receipt. No time-zone or picker code changed. No device or input, contacts, signing, stash, push, delegation or heavy build.

## HOLD

Open A, press ArrowRight twice to C, remove A while the viewer is active, then Escape: the focus
landed on B instead of C. Two causes:

1. `drop()` moved the grid focus to the next survivor (B) when the focused opener tile A left,
   even though the viewer was open and owns the keyboard.
2. `returnViewerFocus()` returned early whenever any `hub-tile` held the focus, so the tile that
   `drop()` had just focused was kept instead of the opener → last shown → Select order.

## What changed

`shared/ui-media.js`:

- `drop()`: the grid focus restore runs only when no viewer is open (`!viewing`). A removal
  behind the viewer moves no focus; closing the viewer returns it.
- `returnViewerFocus()`: the `hub-tile` early return is gone. Closing always applies the one
  order, the opener, else the picture last shown, else Select (the `page.hidden` guard stays).

`shared/test/ui-media.js` (+36): two synthetic regressions. The first opens A, steps to C with
ArrowRight (the focus stays on the opener, no viewer control is focused), removes A, asserts no
tile took the keyboard, and asserts Escape lands on C. The second opens from B, focuses C behind
the open viewer, and asserts Escape lands on B (the opener), not C.

`docs/tests.md`: the Photos grid keyboard row now states both rules.

## Exits (read from the log; pinned Node 22.24.0)

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `node --test --test-name-pattern 'removing the opener\|focused behind' shared/test/ui-media.js` | 1 (both fail; Escape actual B, expected C; stray focus actual C, expected B) |
| Suite after the fix | `node --test shared/test/ui-media.js` | 0 (22/22 pass, 0 fail) |
| Mutant: both fixes reverted (HEAD `0203cdd8` code) | the same two tests | 1 (both fail) |
| Mutant: only the `drop()` guard reverted | the same two tests | 1 (`the grid takes no keyboard while the viewer is open`) |
| Mutant: only the `returnViewerFocus()` early return restored | the same two tests | 1 (the stray-focus test; expected B, actual C) |
| Syntax | `node --check shared/ui-media.js` · `node --check shared/test/ui-media.js` | 0 each |
| Whitespace | `git diff --check` | 0 |

Each mutant was reverted and the suite re-run green (22/22).

## Limits

- The test runs in the synthetic DOM of `shared/test/ui-media.js`: it models focus, focusability
  and the blur on hiding or removal, not real browser focus or a rendered viewer.
- No real photos, device, screen input, contacts, signing, push or heavy build were used.
- No time-zone or day-picker behaviour was touched; the `TZ` pin of the suite is unchanged.

---

---

# Receipt: portal accept timing regression (SubQ writer)

- worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-8a7486f8-472810881d42c93e`
- branch: `t3/stabilize-cursor-portal-kvm-test`, at `c2f17b2d` (the commit this receipt documents)
- files: this receipt only. No other edit.

## Change

`c2f17b2d` ("test(kvm): wait for the accept before counting the driver watch") is a test-only fix in
`shared/test/cursor-portals-kvm.js`. Before the two driver watch-count assertions, the fixed 20 ms
`tick()` is replaced by `waitAccept(route)`, which resolves on the `KVM_ACCEPT` for the current route
and is bounded at 2000 ms. `docs/tests.md` (Cursor portal quick return) gains one sentence: the watch
count waits for the accept itself, and a take that starts no watch fails it. No product code changed.

This receipt is appended after the fact because the commit shipped without one. Nothing else is
touched, and no earlier receipt is edited.

## Why

The accept reaches the driver after two async hops. Under load that is later than 20 ms, so the watch
count read 2 instead of 3 (or 1 instead of 2) and the test failed while the product was fine. The
bound only turns a missing accept into a failed assertion instead of a hang; it does not weaken any
assertion.

## Verify (every exit is from a run in this session, read from the log)

Interpreter: `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version`). Command in every row:
`node shared/test/cursor-portals-kvm.js`. Mutants ran on disposable copies under
`~/orca/tmp/portal-accept-verify/` (rsync of the worktree without `.git`); the worktree itself stayed
clean and held only this receipt change.

| Check | Mutation | Exit |
|---|---|---|
| Baseline | none, committed tree | 0 (`cursor portals: two-peer routing and return passed`) |
| Delayed accept | deliver `KVM_ACCEPT` 300 ms late | 0 |
| Old tick, first wait | same 300 ms delay, first `waitAccept` reverted to `await tick()` | 1 (line 128, `the accept starts the driver watch`, `0 !== 1`) |
| Old tick, second wait | same 300 ms delay, second `waitAccept` reverted to `await tick()` | 1 (line 213, `the accept starts the watch`, `1 !== 2`) |
| Past the bound | deliver `KVM_ACCEPT` 2500 ms late | 1 after ~2.6 s, no hang |
| Missing watch | accept delivered, `crossingWatch` send skipped for that route | 1 (line 213, `the accept starts the watch`, `5 !== 6`) |

## Limits

- Test-only: no product code, no build, nothing installed.
- The test runs two in-process `Kvm` objects against a stubbed helper, display map and server; no real
  Mac, pointer, display, device or input was involved.
- The delay was injected only for `KVM_ACCEPT` in the test's `server.sendToClient`; every other message
  was delivered as before. The missing-watch mutant gated the `crossingWatch` send on one route.
- When the accept arrives past the bound, the driver's own `KVM_TAKE_TIMEOUT_MS` (1000 ms) returns it home before
  `waitAccept`'s 2000 ms bound resolves null, so the first failing assertion is the mode check
  (`'home' !== 'driving'`, line 122), not the watch count. The bound is a backstop and the test still
  fails instead of hanging.
- No existing run log from the original writer was inherited; all exits above were produced now.
- No contacts, device input, signing, stash, push, delegation or heavy build. Nothing is pushed.

---

# Receipt: Photos day-picker append keeps its options (R1)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-b9d280e7-749b05cd4832da38`
- Files: `shared/ui-media.js`, `shared/test/ui-media.js`, `docs/tests.md`, this receipt.
- No device or input, no contacts, no signing, no stash, no push, no delegation, no heavy build.
- No time-zone regrouping was imported, and no browser fixture was edited.

## Why

`paint()` rebuilt the whole `<select>` with `daySelect.replaceChildren(...options)` whenever
the option list changed shape. Appending a page only adds days after the loaded ones, so every
page detached all earlier options and reattached them with the new ones: 10 pages of 120 items
over 600 days reattached 3300 options and removed 2700.

## What changed

`shared/ui-media.js`: after the existing per-day update (reuse the option, update its label,
drop options whose day left), the picker is reconciled in place:

```js
for (let i = 0; i < options.length; i++) {
  if (daySelect.children[i] === options[i]) continue;
  daySelect.insertBefore(options[i], daySelect.children[i] || null);
}
```

An option already in its position is untouched; only an out-of-place one is moved. The
focus/blur guard (`document.activeElement !== daySelect`), `daySelect.value = pickedDay`,
the count label update, the day-signature reset and the `dayOptions` reuse are unchanged, so
the selected option element, a count change, a reorder and a reset behave as before.

`shared/test/ui-media.js`: the synthetic DOM counts option attachments and removals
(`ops.optionMoves`, `ops.optionRemoves`) and gains
`Paging a large library reattaches each day option once and removes none`: 10 pages, 600
days, then a removal of one item (one count change, option reused, chosen day kept) and a
later out-of-order day (one option moved, the rest keep identity).

## Exits (read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Red first (before the fix) | `node --test shared/test/ui-media.js` | 1 (`reattached 3300 options, removed 2700`, expected `[600, 0]`) |
| Fixed | `node --test shared/test/ui-media.js` | 0 (20 tests, 20 pass, 0 fail) |
| Syntax | `node --check shared/ui-media.js` and `node --check shared/test/ui-media.js` | 0 each |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Limits

The fixture is a synthetic DOM in a `vm`, not a real browser: it counts option attaches and
removals, and models focus, focusability and the blur on removal, but no native `<select>`
popup, rendering or screen reader ran. The 600/0 bound is for the append scenario in the
test, not a measured wall-clock time. No Mac, iOS or Android build or device ran.

---

# Receipt: Activity repaint ages an unchanged list in place

- Branch: `t3/mac-notification-history-performance` (from fork main `9015a9a4`)
- Code head: `8859ee84` (this receipt commit is on top; code diff vs `9015a9a4` is four files: the renderer, its test, the docs row and the new benchmark)

## Why

The Mac lists notification history on the Activity page (`shared/ui-timeline.js`), rendered on every state push and again every 15 s by the timer that exists only to age relative times (`mac/ui-start.js`). Its paint key carried `Math.floor(Date.now() / 15000)`, so a list whose content had not changed was fully rebuilt every bucket: up to 400 rows replaced, each with its icon, title, hint spans and Copy/Show buttons. The rebuild also dropped whatever had focus and reset any state a click had left on a row's button.

Scope: the renderer only. No popup, no notification rules, no IPC, no device, no real notification.

## What changed (`8859ee84`)

`shared/ui-timeline.js` (+57/−23):

- A row is described first (`describe`): its kind, title, literal flag, extra label, detail, whether it can copy or reveal. `describeKey` is that description; the relative time is not in it.
- The paint key no longer includes the clock bucket.
- When the key is unchanged and the bucket moved, the descriptors are recomputed and compared. Equal: every row keeps its node, its origin-bound button closures, its focus and its click state, and only the time span's text is rewritten (`setTime`). Different: the list rebuilds exactly as before, so a real change is never lost.
- Filtering (category, search query, the 400 cap) is recomputed on every paint exactly as before.

`shared/test/timeline.js` (+77): with a fake clock and a controllable `ago`, crossing a bucket keeps the row node and its Copy button, keeps `Copied` on it, and the button still copies its own row. A search filter keeps exactly its matching row across a bucket. An edited title with the same id and time still rebuilds.

`docs/tests.md`: one coverage row. `mac/bench/notif-history-bench.js`: the benchmark (not part of CI).

## Measured

`BENCH_REPS=7 node mac/bench/notif-history-bench.js 10 90` - 900 unchanged pushes (10/s for 90 s), 600 synthetic multi-device items, 400 shown, a fresh `structuredClone` per push, median of 7, fake DOM. `BENCH_REPS` defaults to 5, so a median of seven needs it in the command.

The 300 notifications are a stress, not the real size: the Mac keeps 50 (`mac/notifs.js:340`) and the shared pop-up/history list keeps 50 (`shared/notifacts.js:176`). At the real cap the same benchmark (a scratch runner that reads the file, replaces the notification loop's 300 with 50 and corrects the printed item count; `mac/bench/notif-history-bench.js` is unchanged and the worktree stayed clean) has 350 items, all shown under the 400 cap.

| State | Code | list rebuilds | rows rebuilt | nodes created |
|---|---|---|---|---|
| stress: 300 notifications, 600 items, 400 shown | before `9015a9a4` | 6 | 2,400 | 23,736 |
| stress: 300 notifications, 600 items, 400 shown | after `8859ee84` | 0 | 0 | 0 |
| real cap: 50 notifications, 350 items, 350 shown | before `9015a9a4` | 6 | 2,100 | 20,700 |
| real cap: 50 notifications, 350 items, 350 shown | after `8859ee84` | 0 | 0 | 0 |

The counts are deterministic and reproduce. The ms is not evidence and is not compared here: the same runs give advancing/frozen pairs of 2,186.7/5,058.6 (stress before), 4,682.7/1,765.3 (stress after), 1,747.2/1,855.2 (cap before) and 2,847.5/1,023.3 (cap after), while an earlier run recorded 9,342.3/4,433.6 and 8,316.0/9,313.9. The sign and size move with machine load, and advancing also pays the in-place ageing work, so the advancing-minus-frozen delta does not isolate the rebuilds; the earlier "about half the push time" cannot be concluded from it.

## Tests

| Check | Command | Result |
|---|---|---|
| Activity renderer | `node shared/timeline.js` (from the repo root: `node shared/test/timeline.js`) | pass; the new row-identity assertion fails on `9015a9a4` (verified before the fix) |
| Syntax | `node --check shared/ui-timeline.js shared/test/timeline.js mac/bench/notif-history-bench.js` | pass |
| Mac feature wiring | `node shared/test/i18n-mac-features.js` | pass |
| Actual pages | `node shared/test/kinds-mac-window.js` | skipped, not passed: with no Electron it prints `kinds-window: run with Electron to check the actual pages` and exits 0; Electron is not installed in this worktree |

## Limits

- The per-push formatting is still there and still measured: `TL.build` over the whole state, the two filters and the key stringify (about 2.5 s of the 900 pushes for build alone in a split profile). The renderer receives a fresh structured clone on every push, so there is no object identity to memoize on, and an exact content signature would duplicate `timeline.js`'s field knowledge in the renderer. Left alone rather than made unsafe.
- The benchmark's DOM is a stub, so its ms is not a real window's time; only the rebuild and node counts are used as evidence. Nothing was measured on a real window.
- `shared/ui-history.js`'s notification list branch is only created with `{list: true}`, which no Mac page passes, so there was no work to measure there.
- No real notification, device, input, contact, signing, stash, push, delegation or heavy build. The commits are local.

---

# Receipt: Activity Copy stays current across a clock tick

- Worktree: `~/.t3/worktrees/twindesk/t3-946867ed-f7dc12f478802edb`
- Base: `ead95b4c` (the Activity repaint benchmark receipt)
- Files: `shared/ui-timeline.js`, `shared/test/timeline.js`, `docs/tests.md`, this receipt. No push, no device, no real notification, no signing, no build.

## Finding

The reviewer reproduced a stale Copy across ticks: the notification had the same id and time and the same first 400 characters, only its suffix changed, and Copy still wrote the old suffix.

The 15 s in-place path (`8859ee84`) kept the row nodes but replaced `rows` with fresh descriptor objects. A row's Copy and Show buttons close over the descriptor object they were built with, so after a tick they still held the previous `d.it`. `describeKey` compares what the row shows: for a notification its title is `title — subtitle — body`, and `body` is capped at `TL.BODY` (400) while `copyText` keeps up to `TL.COPY` (8000). A suffix changed past 400 characters therefore passed both the paint key (`id`, `at`, `meta.state`, `meta.copy`, `meta.historyId`) and the describe comparison, the row was aged in place, and its buttons kept acting on the old item.

## Fix

In the in-place branch, refresh the existing descriptor object instead of replacing it: `Object.assign(d, next[i], { timeEl: d.timeEl })`, then `setTime(d)`. The buttons' closure now sees the current `it` (and every other field) on the same object, so Copy and Show stay exact with no rebuild. The rebuild path is unchanged, so a change the preview key does cover still replaces the row.

## Tests

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `node shared/test/timeline.js` | 1 (`Copy reads the current item, not the stale one`: got `... first`, expected `... second`) |
| After the fix | `node shared/test/timeline.js` | 0 |
| Feed wiring | `node shared/test/ui-feed.js` | 0 (3 pass) |
| Mac feature wiring | `node shared/test/i18n-mac-features.js` | 0 |
| Syntax | `node --check shared/ui-timeline.js shared/test/timeline.js` | 0 each |

The regression is synthetic: a 400-character prefix plus a changed suffix, a fake clock crossing one bucket, and the same row and button asserted before the click.

## Benchmark (counts unchanged)

`BENCH_REPS=3 node mac/bench/notif-history-bench.js 10 90` - 900 unchanged pushes, 600 synthetic multi-device items, 400 shown, median of 3. Its 300 notifications are a stress; the Mac keeps 50 (`mac/notifs.js:340`), and the cap-50 run is in the repaint receipt above.

| | list rebuilds | rows rebuilt | nodes created |
|---|---|---|---|
| `ead95b4c` (receipt's recorded counts) | 0 | 0 | 0 |
| this change | 0 | 0 | 0 |

The fix runs only on the in-place branch and writes no DOM, so the deterministic counts are unchanged. The ms from these runs is machine noise and is not used as evidence.

## Limits

- The fake DOM makes the ms not a real window's time; nothing was measured on a real window.
- No real notification, device, input, contact, signing, stash, push, delegation or heavy build.
- The per-push normalization (`TL.build`, the filters, the key stringify) is unchanged.

---

# Receipt: Files transfer focus keeps its own batch (SubQ writer, round 1/3)

- Worktree: this one (`t3-1c619832-8a5cbd26a9405df1`), branch `t3/mac-files-transfer-focus`,
  base `d79411ea` (the parent of the focus fix `18974c35`; `alexfoxtm/main` is an ancestor).
  Nothing was merged, rebased or stashed. The branch also carries `df500649` and `63ac94ab`,
  whose receipts are already in this file.
- Files: `shared/test/ui-files-transfer-focus.js`, one clause in its `docs/tests.md` row, this
  receipt. No product code changed; no device, input, contacts, signing, stash, push,
  delegation or heavy build.
- Why: `18974c35` added the fixture and its `docs/tests.md` row, but no `receipt.md` section, so
  the union in this file lacked one for the Files focus fix.

## Regression (the test at `18974c35`, strengthened)

The fixture renders the real `mac/ui-files.js` in Direct and Multi-device and
`shared/ui-outbox.js` in a synthetic DOM that models the blur on detach. Its focus checks now
name the transfer, not the row position: the page tags each Pause with `dataset.pauseBatch` and
each Resume with `dataset.resumeSend`, and the test reads `document.activeElement`'s tag.

Added after the existing redraw checks:

| Case | Asserts |
|---|---|
| Reorder (Files) | `b2`'s Pause is focused in `[b1, b2]`; the redraw as `[b2, b1]` keeps the focus on `b2`, now the first row, not on the old index |
| Absence (Files) | with `b2`'s Pause focused, a redraw as `[b1]` leaves the focus on the body and no Pause tagged |
| Reorder (outbox) | `o2`'s Resume is focused in `[o1, o2]`; the redraw as `[o2, o1]` keeps it on `o2`, now first |
| Absence (outbox) | a removed focused entry leaves the focus on the body and no Resume tagged |

## Exits (read from the logs; pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin`)

| Check | Command | Exit |
|---|---|---|
| Green on head | `node shared/test/ui-files-transfer-focus.js` | 0 |
| Synthetic red on a disposable baseline (`d79411ea` archived into a temp dir, the head test copied in) | the same | 1 (`Direct: focus stays on the same batch's Pause`) |
| Mutant: the restore always focuses the last Pause/Resume (disposable head copy) | the same | 1 (`Direct: after a reorder the focus is on the same batch`, `'b1' !== 'b2'`) |
| Mutant: when the focused transfer is gone, focus the first remaining Pause/Resume (disposable head copy) | the same | 1 (`Direct: a gone batch leaves the focus on the body`) |
| Syntax | `node --check shared/test/ui-files-transfer-focus.js` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Whitespace | `git diff --check` | 0 |

## Limits

- Synthetic DOM only: `focus()` sets `document.activeElement` and detach models the blur; no real browser focus/blur events, `:focus-visible`, pixels, Electron, device or input.
- The disposable baseline is the archived parent tree with the head test; it has no identity tags, so it stops at the first focus assertion before the reorder and absence cases. Those two are shown by the mutants, not by the baseline.
- The mutants ran in disposable copies of the head tree with both product files mutated together; the Files assertion fails first, so the outbox reorder/absence assertions are green at head but not mutation-isolated.
- The host Node is 26.15.0; the pinned 22.24.0 (`.node-version`) produced the recorded exits.
- Nothing is pushed.

## 2026-12-15 · Mac discovery across interfaces when one send fails (R1, from 41ad0dfd)

Worktree this one, branch `t3/fix-mac-discovery-recovery`, base `41ad0dfd`. Scope: `mac/test/permission-reset-entrypoints.js`, `docs/tests.md`, this receipt. No production file changed. No device or input, contacts, signing, stash, push, delegation or heavy build; no network traffic and no real logs.

**Why (R1).** Startup logged `discovery send ... EHOSTDOWN / EHOSTUNREACH` to an IPv4 link-local broadcast. The question is whether that failure loses discovery on the other interfaces or leaves the Local Network status stuck.

**Reproduced? No loss of discovery.** `_send` gives every target its own send callback, `_targets()` is recomputed from `os.networkInterfaces()` on every beacon and probe, and a link-local interface is already excluded from the Local Network block inference (`1ce5f643`). With a synthetic stub that answers `EHOSTUNREACH` or `EHOSTDOWN` for `169.254.255.255` only, the other targets are still sent, the next round retries the failed one, beacons from both a LAN and a link-local peer are still found, and a LAN success after a LAN error restores access while the link-local link keeps failing. No production change was needed.

**Regression** (`discoveryInterfaceIndependence()` in `mac/test/permission-reset-entrypoints.js`). Stubs `os.networkInterfaces` with an en0 LAN, an en1 link-local and a /32 utun0, and a socket whose `send` records the address and answers per address. It asserts the full target list on each round, that status stays unblocked with no block history for both link-local codes, that `list()` still finds peers from both interfaces, that a LAN error sets the block, and that a later LAN success clears it while the link-local failure continues.

| Tree | Command | Exit |
|---|---|---|
| Before and after (the new checks pass against the unchanged discovery) | `node mac/test/permission-reset-entrypoints.js` | 0 (`permission entrypoints: app-owned grants, Location completion and Settings recovery, no automatic resets`) |
| Parse | `node --check mac/test/permission-reset-entrypoints.js` | 0 |

**Limits.**

- The interfaces and the send errno are synthetic stubs. The real macOS route table, libuv/dgram delivery and the actual `EHOSTDOWN`/`EHOSTUNREACH` values from a live link are not exercised; no packet is sent.
- It does not assert what a LAN broadcast `EHOSTDOWN` should mean. The code treats only `EHOSTUNREACH`, `EPERM` and `EACCES` as a Local Network block, and this change leaves that alone.
- Link-local classification keys on the interface's own address prefix (`i.address.startsWith('169.254.')` in `mac/discovery.js`), not on the broadcast string or the netmask. A 169.254 interface on a wider-than-/16 netmask is still excluded; a non-169.254 interface whose computed broadcast happened to fall in 169.254.0.0/16 would not be. No normal macOS interface has the latter shape, and this change does not alter it.
- No app build; nothing is pushed.

## 2026-12-15 · Mac discovery regression rounds 3–4 and its bite proof (R2, from 14ee9e6b)

Worktree this one, branch `t3/fix-mac-discovery-recovery`, base `14ee9e6b`. Scope: `mac/test/permission-reset-entrypoints.js`, `docs/tests.md`, this receipt. No production file changed. No device or input, contacts, signing, stash, push, delegation or heavy build; no network traffic and no real logs.

**Why (R2).** Astra held R1 on three points: rounds 3–4 of the regression did not clear `sent` and assert the full target list, nothing proved a mutant would fail, and receipt.md:6957 said link-local classification keys on the broadcast string while `mac/discovery.js` checks the interface address.

**What changed.** `discoveryInterfaceIndependence()` clears `sent` before each of the LAN-error and LAN-success probes and asserts the full target list after each. The docs row now says every target is still sent on each round, including the failed link. The limit line was corrected: classification keys on `i.address.startsWith('169.254.')`, not on the broadcast string or the netmask.

**Bite proof.** An in-memory mutant of `_targets()` drops `169.254.255.255` once `169.254.255.255:EHOSTDOWN` is recorded. A runner monkey-patches the prototype before requiring the test, so no file is mutated. It fails at the R2-added round-3 assertion; rounds 1–2 still pass under it, which is why the pre-R2 test missed it.

| Tree | Command | Exit |
|---|---|---|
| After R2 | `node mac/test/permission-reset-entrypoints.js` | 0 (`permission entrypoints: app-owned grants, Location completion and Settings recovery, no automatic resets`) |
| Parse | `node --check mac/test/permission-reset-entrypoints.js` | 0 |
| Mutant (skip link-local after `EHOSTDOWN`) | `node <tmp>/discovery-mutant-run.js` | 1 (`AssertionError: a LAN error does not stop the other sends either`; actual is missing `169.254.255.255`) |

**Limits.**

- The same synthetic stub as R1: no real socket, route table, or live `EHOSTDOWN`/`EHOSTUNREACH`; the mutant lives in memory and is not a production change.
- The mutant models one failure shape, dropping the target once the `EHOSTDOWN` key is recorded. It does not enumerate every way link-local could be skipped.

# Receipt: Mac Files rendered layout regression (SubQ writer)

- Worktree: the T3 worktree on branch `t3/mac-files-rendered-regression`, base `d1327193`
  (`Check Mac modifier forwarding against selected upstream sequences`).
- Files: `mac/dev/files-rendered.html`, `mac/dev/files-layout-check.js`, `docs/tests.md`, this
  receipt. No production file is edited and no CSS rule is added or duplicated.
- Direction: independent new coverage from `d1327193`. The wrap fix lives only on another line
  (`5d6d3a6d`), so its CSS is used from disposable scratch for the green run and this tree's CSS is
  the red run. Nothing is installed, signed, stashed, pushed or delegated.

## What the regression does

`mac/dev/files-rendered.html` builds the real Files page: the shipping `mac/ui-files.js` builder on
the real UI kit (`mac/control.js`, `shared/ui-look.js`, `shared/ui-feed.js`, `shared/ui-shelf.js`,
`shared/ui-new.js`, `shared/ui-share-lists.js`, `shared/ui-localsend.js`, `shared/ui-drive.js`,
`shared/ui-outbox.js`). `window.macshare` is a no-op surrogate and the state is synthetic: invented
device names, file names and `/Users/example/...` paths, with no real data.

`mac/dev/files-layout-check.js` reads the stylesheet list of `mac/control.html` (Direct) or
`mac/mesh/control.html` (Multi-device), so the page is measured with that window's shipping CSS, in
headless Chrome, at 760 px (the window minimum) and 1200 px (wide). Per run it asserts: the page is
the requested width; `UI.inMesh()` follows the window; Network folders is shown in Direct and hidden
in Multi-device; Across devices is the reverse; the Shared folders tab is in the build; each long
folder path, Recent path, progress note and pausable progress row is either measured or explicitly
unsupported. A measured target must have no text or hint scroll overflow, a wrapped hint, a controls
cell, no painted text reaching its controls, and no control outside its card.

`FILES_CSS_DIRECT` / `FILES_CSS_MESH` replace only that window's `control-pages.css`; every other
stylesheet stays the shipping one. A wrong override path fails instead of silently measuring base.

## Exits (read from the logs)

| Run | Command | Exit |
|---|---|---|
| Red, base CSS | `node mac/dev/files-layout-check.js` | 1 (`46 failure(s)`) |
| Green, `5d6d3a6d` CSS in scratch | extract both `control-pages.css` from `5d6d3a6d` under `$HOME/orca/tmp/files-css`, then `FILES_CSS_DIRECT=... FILES_CSS_MESH=... node mac/dev/files-layout-check.js` | 0 (`ok: ... at 760 and 1200 px in Direct and Multi-device`) |
| Syntax | `node --check mac/dev/files-layout-check.js` | 0 |

Both runs used the installed Google Chrome (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`).

## Measurements (base CSS, 760 px, Direct; Multi-device is the same for these rows)

| Target | Text cut by | Painted over controls |
|---|---|---|
| Network folder path (Choose + switch) | 1208 px | 1195.8 px |
| Recent path (Show) | 1311 px | 1299 px |
| Progress pause row (Pause) | 759 px | 747.3 px |
| Shared folder path (Devices + Stop sharing) | 1267 px | 1255.2 px |
| Progress note | 673 px | 673 px outside its card |

At 1200 px the same targets still fail (Network 802/789.6, Recent 905/892.9, pause 353/341.2,
shared 861/849, note 267/266.9). With the `5d6d3a6d` CSS every measured target reports 0 overflow
and 0 overlap at both widths in both windows.

## Unsupported states, not passes

- Network folders is hidden in Multi-device (`mac/ui-files.js` sets `netFolders.hidden = inMesh`), so
  that path is recorded unsupported there instead of passing or failing.
- A state without `files` or `smb` returns before the page is painted; the probe records that the
  built page is left as it was, which is unmeasurable.
- The fixture loads the cards the shell loads; if an optional module is ever absent the check prints
  it as an unsupported state rather than counting it green.

## Limits

English only; one synthetic state; Chrome's macOS rendering and the installed fonts decide the exact
pixels. The check is not in hosted CI (it needs Chrome). No Android, iOS, Windows or Linux page is
rendered, no real file, folder, device, contact or app is read, and no input is sent.

---

# Receipt: Mac Files rendered layout, round 2 (R2 findings)

- Worktree: the T3 worktree on branch `t3/mac-files-rendered-regression`, R2 base `160321ac`.
- Files: `mac/dev/files-layout-check.js`, `mac/dev/files-rendered.html`, `docs/tests.md`, this
  receipt. No production file is edited, the CSS included.

## R2 findings and how each is closed

1. **Every target could be missing and the run still passed.** The check now owns the list of five
   targets and requires each exactly once per window and width. Only `network-folder-path` may be
   unsupported, and only in Multi-device when the record itself names that the card is hidden there.
   A vanished target, a duplicate, any other unsupported record and an unexpected target all fail.
2. **Only the `.controls` wrapper was checked.** The fixture now reports every button and switch in
   each measured row with its own box: label, kind, visible, width, height, and how far it reaches
   outside its row and its clipping card. The check requires each expected control once (Choose…
   and the Share a folder switch, Show, Pause, Devices… and Stop sharing), visible and inside both
   boxes, so a hidden switch or a button pushed past the wrapper still fails.
3. **The missing-state claim was unmeasured.** A state without files and one without smb are probed
   separately, and the painted page must be unchanged after each; the old "unmeasurable" string is
   gone. A probe that throws or changes the page fails, and the two are reported by name.
4. **Before/after and mutations.** Exits below. Each mutant runs in a scratch mirror that symlinks
   the repository and copies only the fixture or `mac/ui-files.js`, so no source file is edited.

## Exits (read from the logs)

| Run | Command | Exit |
|---|---|---|
| Red, base CSS | `node mac/dev/files-layout-check.js` | 1 (`46 failure(s)`) |
| Green, `df500649` CSS in scratch | extract both `control-pages.css` from `df500649` under `$HOME/orca/tmp/files-css`, then `FILES_CSS_DIRECT=... FILES_CSS_MESH=... node mac/dev/files-layout-check.js` | 0 (`ok: ... at 760 and 1200 px in Direct and Multi-device`) |
| Mutant: Network mark no longer matches | same, scratch fixture copy | 1 (`network-folder-path: unsupported (not built)`, both widths) |
| Mutant: Share a folder switch hidden | same, scratch fixture copy | 1 (`switch "Share a folder" is not visible`, `648.4 px outside its card` and row) |
| Mutant: CSS shifts every `.controls .btn` 900 px right | same, scratch CSS copy | 1 (`button "Choose…" is 837.8 px outside its card`, `838` outside its row; Pause too) |
| Mutant: files-missing render clears the sections | same, scratch `mac/ui-files.js` copy | 1 (`a state without files left the page changed`, all four runs) |
| Mutant: smb-missing render clears the sections | same, scratch `mac/ui-files.js` copy | 1 (`a state without smb left the page changed`, all four runs) |
| Syntax | `node --check mac/dev/files-layout-check.js` | 0 |

Both real runs and every mutant used the installed Google Chrome
(`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`).

## Limits

English only; one synthetic state; Chrome's macOS rendering and installed fonts decide the exact
pixels. The check is not in hosted CI because it needs Chrome. No device, simulator or emulator is
touched, no screen input is sent, no contact is messaged, nothing is signed, and no real file,
folder, app or device is read. The control labels are the English copy, so a copy change updates the
check; the in-bounds test is geometric (row and card boxes), not a visual judgement.

---

# Receipt: Mac Files rendered layout, round 3 (R3 findings)

- Worktree: the T3 worktree on branch `t3/mac-files-rendered-regression`, R3 base `d8b806b9`.
- Files: `mac/dev/files-layout-check.js`, `mac/dev/files-rendered.html`, `docs/tests.md`, this
  receipt. No production file is edited, the CSS included, and no source file is mutated.

## R3 findings and how each is closed

1. **Overlap was measured from a scroll width against the `.controls` wrapper, not from what the
   text paints against each control.** The fixture now takes every line rectangle of the `.text`
   contents (`Range.getClientRects()`, so a wrapped hint is several) and reports, per control, the
   worst overlap with that control's own box on a shared line band. `paintOverControls` uses the
   same rectangles against the wrapper. The check fails on any per-control overlap.
2. **Visibility was the element's own style, so `opacity: 0` passed.** Visibility is now effective:
   the box must be non-empty, no ancestor may be `display: none` or `visibility: hidden`, and
   opacity is composed down the whole ancestor chain. The page's entry animation (`@keyframes
   rise` in `mac/control.css`) is finished first (`document.getAnimations().forEach(a =>
   a.finish())`), otherwise every card content reads as opacity 0 at dump time; the check would
   have been green for the wrong reason.
3. **The missing-state probe compared `innerHTML`, so hiding `#page-files` itself passed.** It now
   snapshots the page's content, its attributes, whether it is painted (effective visibility) and
   its box, and reports which of them changed. Hiding the page with a `hidden` attribute, or an
   ancestor at `display: none` (which leaves the page's own attributes untouched), both fail, and
   the two missing states are still probed separately.

## Exits (read from the logs)

| Run | Command | Exit |
|---|---|---|
| Red, base CSS at `d1327193` | `node mac/dev/files-layout-check.js` | 1 (`66 failure(s)`) |
| Green, `df500649` CSS in scratch | extract both `control-pages.css` from `df500649` under `$HOME/orca/tmp/files-r3-css`, then `FILES_CSS_DIRECT=... FILES_CSS_MESH=... node mac/dev/files-layout-check.js` | 0 (`ok: ... at 760 and 1200 px in Direct and Multi-device`) |
| Syntax | `node --check mac/dev/files-layout-check.js` | 0 |
| Mutant: Pause shifted 80 px left under its text, inside its card (old check) | scratch mirror, `position: relative; left: -80px` on the Pause button | 0 |
| Same mutant, this check | same | 1 (`the text paints 56.2 px over button "Pause"`, four runs) |
| Mutant: Pause at `opacity: 0` (old check) | scratch mirror, inline opacity on Pause | 0 |
| Same mutant, this check | same | 1 (`button "Pause" is not visible (opacity 0)`, four runs) |
| Mutant: a missing files state sets `#page-files` `hidden` (old check) | scratch mirror, `mac/ui-files.js` copy | 0 |
| Same mutant, this check | same | 1 (`a state without files left the page changed: attributes (... -> ... hidden=""); painted (true -> false); box (... -> 0x0)`, four runs) |
| Mutant: a missing files state sets `display: none` on `#page-files`' ancestor (old check) | scratch mirror, `mac/ui-files.js` copy | 0 |
| Same mutant, this check | same | 1 (`a state without files left the page changed: painted (true -> false); box (... -> 0x0)`, four runs) |

The red run's new per-control failures at 760 px Direct: Network folder text 1208 px cut, 74.6 px
over Choose… and 38 over its switch; Recent 1311 cut, 52.9 over Show; Pause 759 cut, 56.2 over
Pause; shared folder 1267 cut, 76.4 over Devices… and 93.5 over Stop sharing; progress note 673 px
outside its card. R2 recorded 46 failures before the per-control overlap assertions; the count is
not comparable, the exit is the same 1.

## Mutant mirror

Each mutant runs in `$HOME/orca/tmp/files-r3-mirror`, a scratch mirror made with
`cp -Rs <repo>/mac <repo>/shared` so every file is a symlink to the repository except the one
copied over: the check, the fixture or `mac/ui-files.js`. The check itself must be a real copy, not
a symlink: Node resolves a symlinked script to its real path, so a symlinked check would silently
measure the repository fixture instead of the mutant. The old-check rows use
`git show d8b806b9:mac/dev/...` for both the check and the fixture. Every mutant ran with the
`df500649` CSS. The Pause shift and opacity logs each contain four expected control failures and
four additional hidden-page failures. Their exit codes alone do not isolate the cause. All runs used the
installed Google Chrome (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`).

## Limits

English only; one synthetic state; Chrome's macOS rendering and installed fonts decide the exact
pixels. The check is not in hosted CI because it needs Chrome. No device, simulator or emulator is
touched, no screen input is sent, no contact is messaged, nothing is signed, and no real file,
folder, app or device is read. The control labels are the English copy, so a copy change updates
the check; the overlap and in-bounds tests are geometric, not a visual judgement.

## 2026-12-15 — Files layout check integration

The old stylesheets came from d1327193. The installed wrap rules in fork main
match df500649. In a scratch checkout named `check space`, the original runner
ignored both explicit overrides and passed with the old CSS requested (exit 0).
Decode the shell URLs before matching paths and require one target per override.

With Node 22.24.0 and headless Chrome, the integrated runner passed in both the
regular and spaced paths (exit 0 each). In the spaced path, overriding both
stylesheets with d1327193 now fails with 66 diagnostics (exit 1). Removing or
duplicating the Direct stylesheet link in scratch failed with the expected count
of zero or two (exit 1 each). Syntax passed. Synthetic page only, no device input.

---

# Receipt R1: the Photos day picker fixture pins the append counts (SubQ writer, review round 1)

- Worktree: `.t3/worktrees/twindesk/t3-29fde6be-671bd6126e551103`
- Branch: `t3/probe-photos-day-picker`, base `98368f53` (the fixture commit under review).
- Reviewed against: production `shared/ui-media.js` from `6d03475b` (the appending picker), in a
  throwaway copy only.
- Files: `shared/test/photos-day-picker.html`, the matching `docs/tests.md` row, this receipt.
  No product code (`shared/ui-media.js` untouched), no zone or day-grouping code. No device or
  input, real photos, contacts, real profile, signing, stash, push, delegation or heavy build.
  `AGENTS.md` needed no change: the fixture is indexed from `docs/tests.md`.

## Why (the R1 finding)

The fixture recorded the mutation counts (`metrics.pagingReattach`) but asserted none of them, so
it stayed green whether the picker attached each option once or reattached the whole list per
page. It could not tell the `6d03475b` picker (600 attachments, 0 removals) from the base picker
(3300 attachments, 2700 removals).

## What changed

- Optional explicit probe: `?probe=append` pins the appending picker (10 pages: exactly 60
  attachments per page, 600 total, 0 removals); `?probe=rebuild` pins the base picker's totals
  (3300 attachments, 2700 removals). An unknown probe value fails. With no probe the seven
  ordinary checks are exactly as they were, green on either picker.
- The per-page metrics now carry `removeRecords`.
- The fixture's header comment documents both probes and how to point the page at another
  implementation's `ui-media.js` in a throwaway tree (copy `shared/ui-media.js` and
  `shared/test/photos-day-picker.html` into one `shared/`), so `6d03475b` can be checked without
  editing the production file in place.
- `docs/tests.md`: the Photos day headings row says what the probe pins.

## Verification

Headless Chrome 158.0.8127.108. The exit is the grep for a PASS summary, read from the dumped
DOM:

```
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --disable-gpu --virtual-time-budget=5000 --dump-dom \
  "file://<page>?probe=append" | grep -q '<p id="summary">PASS'
```

| Implementation (page) | Query | Exit | Summary |
|---|---|---|---|
| base `98368f53` (in place) | none | 0 | PASS — 7 passed, 0 failed |
| base `98368f53` | `?probe=append` | 1 | FAIL — 7 passed, 1 failed (`expected 600, got 3300`) |
| base `98368f53` | `?probe=rebuild` | 0 | PASS — 8 passed, 0 failed |
| `6d03475b` (disposable copy) | none | 0 | PASS — 7 passed, 0 failed |
| `6d03475b` (disposable copy) | `?probe=append` | 0 | PASS — 8 passed, 0 failed |
| `6d03475b` (disposable copy) | `?probe=rebuild` | 1 | FAIL — 7 passed, 1 failed (`expected 3300, got 600`) |

| Check | Command | Exit |
|---|---|---|
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

Each implementation passes its own pin and fails the other's, so the counts are real browser
counts, not a vacuous assertion.

## Limits

- Headless Chrome on macOS, not the Electron app and not CI: the hosted gate runs
  `shared/test/*.js`, not this page, so it is still an optional fixture.
- Synthetic items only, one time zone, English fallback; the native select popup and screen
  readers are not exercised (headless cannot open the popup).
- The `6d03475b` runs read only the throwaway copy (`~/orca/tmp/photos-probe.*`); the base runs
  read the repository's own `shared/ui-media.js` in place, read-only.
- The probe totals are for this synthetic library (10 pages, 120 items a page, 2 a day); another
  page size gives different totals.

---

# Receipt R2: empty probe rejected, append comment corrected, day row matches cb8ba73e (SubQ writer, review round 2)

- Worktree: `.t3/worktrees/twindesk/t3-29fde6be-671bd6126e551103`
- Branch: `t3/probe-photos-day-picker`, base `98368f53`; HEAD before this commit `ed289169` (R1).
- Files: `shared/test/photos-day-picker.html`, the matching `docs/tests.md` row, this receipt.
  No product code (`shared/ui-media.js` untouched). No device or input, real photos, contacts,
  real profile, signing, stash, push, delegation or heavy build. `AGENTS.md` needed no change:
  the fixture is indexed from `docs/tests.md`.

## Why (the R2 findings)

1. `?probe=` (present but empty) was read as "no probe", because the check was `if (probe)`, so an
   explicit empty value silently ran the ordinary checks instead of being rejected as unknown.
   Only an absent parameter should do that.
2. The comment above `metrics.pagingReattach` still said `replaceChildren` removes and reinserts
   the kept nodes. That is true only of the rebuilding picker; the appending picker attaches each
   new option and moves none.
3. The Photos day headings row had drifted from the accepted `cb8ba73e` row and lost the
   `98368f53` baseline label.

## What changed

- The probe check is `probe !== null`: absent (`null`) runs the ordinary checks, while a present
  value, including an empty `?probe=`, goes through `PROBES` and fails as unknown. The result
  line names an empty value `(empty)`.
- The `pagingReattach` comment now says the records are the browser's own and distinguishes the
  appending from the rebuilding counts; the header comment says an empty or unknown value fails.
- `docs/tests.md`: the row is `cb8ba73e`'s exactly (keeping "two class toggles per page" and
  "appending the pages attaches each option once and removes none") plus the R1 probe sentence,
  and it labels `98368f53` as the baseline where `replaceChildren` reattached.

## Verification

Headless Chrome 158.0.8127.108, in a disposable tree (`~/orca/tmp/photos-probe-r2.*`, script
`~/orca/tmp/photos-probe-r2-run.sh`): `shared/test/photos-day-picker.html` beside either this
branch's `shared/ui-media.js` or `cb8ba73e`'s from `git show`. The exit is the grep for a PASS
summary, read from the dumped DOM:

```
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --disable-gpu --virtual-time-budget=5000 \
  --user-data-dir=<scratch>/profile --dump-dom "file://<page><query>" | grep -q '<p id="summary">PASS'
```

| Picker (page) | Query | Exit | Summary |
|---|---|---|---|
| `cb8ba73e` (scratch copy) | none | 0 | PASS — 7 passed, 0 failed |
| `cb8ba73e` | `?probe=append` | 0 | PASS — 8 passed, 0 failed |
| `cb8ba73e` | `?probe=rebuild` | 1 | FAIL — 7 passed, 1 failed |
| `cb8ba73e` | `?probe=` | 1 | FAIL — 7 passed, 1 failed |
| `cb8ba73e` | `?probe=bogus` | 1 | FAIL — 7 passed, 1 failed |
| base `98368f53` (this branch) | none | 0 | PASS — 7 passed, 0 failed |
| base | `?probe=append` | 1 | FAIL — 7 passed, 1 failed |
| base | `?probe=rebuild` | 0 | PASS — 8 passed, 0 failed |
| base | `?probe=` | 1 | FAIL — 7 passed, 1 failed |
| base | `?probe=bogus` | 1 | FAIL — 7 passed, 1 failed |

The empty case before the fix, same page and base picker: `?probe=` exited 0 with
`PASS — 7 passed, 0 failed`; now it exits 1 with `unknown probe ""; use append or rebuild`.
Each picker still passes its own pin and fails the other's.

| Check | Command | Exit |
|---|---|---|
| Inline scripts parse | `node --check` on each `<script>` body of the fixture | 0 each |
| Product untouched and parses | `node --check shared/ui-media.js` | 0 |
| Node suite | `node --test shared/test/ui-media.js` | 0 (19 tests, 19 pass, 0 fail) |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

The interpreter is `~/orca/tmp/node-22.24.0/bin/node` (22.24.0, the `.node-version` pin).

## Limits

- Headless Chrome on macOS, not the Electron app and not CI: this page is still an optional
  fixture, outside the hosted gate.
- The `cb8ba73e` product change is not an ancestor of this branch. The row now describes it, as
  instructed, while this branch's `shared/test/ui-media.js` is the `98368f53` version; the
  append assertions in the row come from `cb8ba73e`'s node test, not this branch's.
- Synthetic items only, one time zone, English fallback; the native select popup and screen
  readers are not exercised.

---

# Receipt: a Files transfer redraw does not pull the scroll (SubQ writer, round 1/3)

- Worktree: this one (`t3-9b51d156-4d478fca9b3b6a6c`), branch `t3/prevent-files-transfer-scroll`, base `302e4a92` (the reviewed focus fix). Nothing was merged, rebased or stashed.
- Files: `mac/ui-files.js`, `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, one clause in its `docs/tests.md` row, this receipt. No device, input, contacts, signing, stash, push, delegation or heavy build.

## Finding (reviewer concern at `302e4a92`)

The redraw restores the keyboard focus with a plain `.focus()`. A browser brings a focused element into view, so if the person focused Pause (or Resume), scrolled it away, and a progress redraw then ran, the page was pulled back to that button. Reproduced in the synthetic DOM before changing product code: `scrollTop` 0 went back to 100.

## Fix

Both restores now call `.focus({ preventScroll: true })`. Nothing else changed: the button is still the one tagged with the same batch or entry id, and its click still pauses or resumes that same id; the test asserts both after a redraw.

## Regression (added first, in the existing fixture)

The fixture's synthetic `focus()` now models the browser rule: the nearest ancestor with a `clientHeight` is the scroll container, rows are 20 tall, and a focus without `preventScroll` moves it to the focused row. For Files in Direct and Multi-device and for the outbox: focus the 8th Pause/Resume (10 rows, 60 in view, so `scrollTop` 100), scroll back to 0, redraw the focused transfer's progress; `scrollTop` stays 0, the focus is on the same transfer, and its click calls `pauseSend`/`resumeSend` with that id.

## Exits (read from the logs; pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin`)

| Check | Command | Exit |
|---|---|---|
| Base `302e4a92` with only the new test | `node shared/test/ui-files-transfer-focus.js` | 1 (`Direct: a progress redraw does not pull the scroll back to the focused Pause`, `100 !== 0`) |
| Green on head | the same | 0 |
| Mutant: `mac/ui-files.js` restore without `preventScroll` | the same | 1 (the same Files assertion) |
| Mutant: `shared/ui-outbox.js` restore without `preventScroll` | the same | 1 (`an outbox redraw does not pull the scroll back to the focused Resume`) |
| Adjacent Files fixture | `node shared/test/ui-files-narrow.js` | 0 (3 pass) |
| Syntax | `node --check` on the three changed `.js` | 0 each |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Whitespace | `git diff --check` | 0 |

## Limits

- Synthetic DOM only: the scroll is the fixture's model (row index × 20 against a container `clientHeight` the test sets), not a real browser layout, and no real focus/blur event, pixel, Electron, device or input is involved.
- Each mutant reverts one product file at a time; both are caught.
- The host Node is 26.15.0; the pinned 22.24.0 (`.node-version`) produced the recorded exits.
- Nothing is pushed.

---

# Fix receipt: Fold-cover file transfer actions stay whole (SubQ writer, round 1/3)

- worktree: this checkout (`.t3/worktrees/twindesk/t3-c4a7581d-19299ee528388f06`), branch `t3/fold-transfer-controls`, base `d1327193`.
- scope: `android/app/src/main/java/com/twindesk/android/LocalSendUi.kt`, the new `android/app/src/test/java/com/twindesk/android/FileTransferActionsLayoutTest.kt`, one `docs/tests.md` row, this receipt. Nothing else.
- direction: check the Android file transfer actions on the Galaxy Fold cover (360 dp) at the largest font (font scale 2) with a long file name for unreachable or clipped controls. Fix only what reproduced. No device or input, contacts, signing, stash, push, delegation or app build.

## Finding (reproduced)

The LocalSend transfer row for a live outgoing transfer that asks for its PIN put the 110 dp PIN field, Send and Cancel in one shared `Row` inside `MacRow`. `MacRow` measures that `Row` at the content width (272 dp after the page's 24 dp and the row's 20 dp each side), so the field and Send took 110 + 8 + 89 dp and Cancel was measured with the remaining 65 dp; it shrank to its 58 dp minimum (57 dp after rounding) and its `maxLines = 1` label was clipped. Cancel was still tappable but unreadable. The other transfer actions (offer Decline/Accept, waiting Resume/Remove, in-progress Pause/Cancel, copied Copy/Save, address Add, peer Send…) measured at or above their label width and fit.

## Fix

The PIN controls now stack: a `Column` with the PIN field, then a `Row` of Send and, while the transfer is live, Cancel. Nothing else in the row changed, and a transfer that does not ask for a PIN keeps its single Cancel as before. The comment in the code says why the stack is there.

## Regression test

`FileTransferActionsLayoutTest.aTransferAskingForItsPinKeepsSendAndCancelWhole` renders the real `LocalSendCards` in a 360 dp Compose view with `fontScale = 2`, one live outgoing transfer asking for a PIN and a 72-unit file name, and native graphics for real text widths. It first measures an unconstrained `LocalSendButton("Cancel")` (110 dp), then asserts the row's Cancel keeps that width and that Send and Cancel are inside the screen.

## Exits (read from the logs)

The compile slot `~/orca/tmp/twindesk-compile-slot` was taken and released by hand with `tools/build/local-build.sh`'s lock protocol (that script only builds APKs). From `android/`:

| Check | Command | Exit |
|---|---|---|
| Red: fix reverted (mutant) | `./gradlew --no-daemon :app:testFullDebugUnitTest --tests 'com.twindesk.android.FileTransferActionsLayoutTest' --offline` | 1 (`AssertionError at FileTransferActionsLayoutTest.kt:67`: `Cancel is squeezed to 57.0 dp; its label needs 110.0 dp, so it is clipped`) |
| Green: fix in place | the same | 0 (1 test, 0 failures; `BUILD SUCCESSFUL`) |
| Adjacent: LocalSend open routing | `./gradlew --no-daemon :app:testFullDebugUnitTest --tests 'com.twindesk.android.LocalSendOpenTest' --offline` | 0 (3 tests, 0 failures) |

## Limits

- Robolectric only: a Compose layout at the cover's width and the largest font, with real text widths, but no Galaxy Fold or other device, no touch, and no TalkBack run. The buttons' bounds and widths are asserted; a rendered screenshot is not.
- Only the PIN transfer row reproduced, and it is the only one the committed test covers. The other actions (offer Decline/Accept, waiting Resume/Remove, in-progress Pause/Cancel, copied Copy/Save, address Add, peer Send…) were measured in an exploratory pass during this check; none was squeezed below its label width or placed outside 360 dp.
- Nothing is pushed, and no app build or signing ran.

---

# Fix receipt: a transfer's actions wrap when the language is longer (SubQ writer, round 2/3)

- worktree: this checkout (`.t3/worktrees/twindesk/t3-c4a7581d-19299ee528388f06`), branch `t3/fold-transfer-controls`, base `71ad11d9` (round 1). Head: this commit (the receipt is committed with it).
- scope: `android/app/src/main/java/com/twindesk/android/LocalSendUi.kt`, `android/app/src/test/java/com/twindesk/android/FileTransferActionsLayoutTest.kt`, one `docs/tests.md` row, this receipt. Nothing else.
- direction: Astra's HOLD on round 1: after the PIN field moved, Send and Cancel still shared a non-wrapping Row. Reproduce the real translated Compose widths first, cover both buttons' natural widths in English and Russian, let the actions wrap or stack when needed, keep the actions and the no-PIN behavior. Offline targeted unit tests only; no device or input, contacts, signing, stash, push, delegation or heavy builds.

## Correction to the round-1 receipt

Round 1's Limits said the other actions "measured at or above their label width and fit" and the row's actions "stay whole". That pass was English only, and it asserted only Cancel. It overstated the coverage: with the same layout, Russian at the same 360 dp and font scale 2 does not fit on one line (below). That claim is withdrawn; the committed test now covers what the docs row says it does.

## Finding (reproduced with real Compose widths)

`FileTransferActionsLayoutTest` renders the real `LocalSendCards` at 360 dp and font scale 2 with a 72-unit file name, in English and in Russian (`I18n.init` reading the app's `assets/i18n/ru.json`, as on the phone), measures each button's natural width on its own, then compares with the laid-out width. Before the fix:

| Language | Send | Cancel | Together (with the 8 dp gap) | Available | Cancel laid out |
|---|---|---|---|---|---|
| English | 89 dp | 110 dp | 207 dp | 272 dp | 110 dp, whole |
| Russian | 163 dp | 124 dp | 295 dp | 272 dp | 101 dp, 23 dp clipped |

The inner Row did not wrap, so Cancel, measured last, got what was left and its single-line label was clipped. Send kept its width only because it is measured first. German was not measured; the estimate in the brief was 277 dp together, also over 272.

## Fix

The Send/Cancel Row is a `FlowRow` now (`Arrangement.spacedBy(8.dp, Alignment.End)` across, `Arrangement.spacedBy(8.dp)` down): one right-aligned line when both fit (English, 207 of 272), Cancel under Send when they do not (Russian, 295 of 272). The PIN field still sits above them in its Column, a transfer that does not ask for a PIN still gets its single Cancel, and no action was removed or renamed.

## Regression test

- `aTransferAskingForItsPinKeepsEveryActionWholeInEveryLanguage`: for English and Russian, measures Send and Cancel on their own, then asserts each laid-out button keeps its natural width (±0.5 dp), stays inside the 360 dp screen, and that the two share a line when they fit or stack when they do not.
- `aTransferWithoutItsPinKeepsItsOneWholeCancel`: in Russian, a live transfer without a PIN shows one Cancel, whole and inside the screen.

## Exits (read from the logs)

The compile slot `~/orca/tmp/twindesk-compile-slot` was taken and released by hand with `tools/build/local-build.sh`'s lock protocol (that script only builds APKs). From `android/`:

| Check | Command | Exit |
|---|---|---|
| Red: before the `LocalSendUi.kt` fix | `./gradlew --no-daemon :app:testFullDebugUnitTest --tests 'com.twindesk.android.FileTransferActionsLayoutTest' --offline` | 1 (`AssertionError`: `ru: Отмена is 101.0 dp wide; its label needs 124.0 dp, so it is clipped`; 2 tests, 1 failed, the no-PIN test passed) |
| Green: fix in place | the same | 0 (2 tests, 0 failures) |
| Adjacent: LocalSend open routing | `./gradlew --no-daemon :app:testFullDebugUnitTest --tests 'com.twindesk.android.FileTransferActionsLayoutTest' --tests 'com.twindesk.android.LocalSendOpenTest' --offline` | 0 (2 + 3 tests, 0 failures; `BUILD SUCCESSFUL`) |

## Limits

- Robolectric only: a Compose layout at the cover's width and the largest font with real text widths, but no Galaxy Fold or other device, no touch and no TalkBack. Bounds and widths are asserted; no screenshot is.
- Two languages: English and Russian. German was estimated but not measured, and no other language is covered.
- Only the PIN row's actions are laid out. The PIN field's own width (110 dp) is not asserted, and no other transfer row is covered.
- Nothing is pushed, and no app build or signing ran.

---

# Fix: search dismissal focus when CSS hides the initiating control (R1)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-ca5440f4-28933c2cd80d5bac`
- Branch: `t3/fix-search-dismiss-focus`, base `302e4a92`.
- Files: `shared/ui-search.js` (the `close` focus), `shared/test/search-dismiss.js`, `docs/tests.md`, this receipt. No other product change, no browser-fixture edit, no arrow-navigation edit.
- No device or input, real data, signing, stash, push, delegation or heavy build.

## Why

`close()` accepted the initiating control when it was connected, enabled and not under `[hidden]`/`[inert]`, then called `focus()` on it. A control, or an ancestor, hidden only by CSS (`display: none`, no hidden attribute) passes that test, but the browser silently refuses focus, so a keyboard user was dropped on `body`. The 7b1aab2b browser fixture recorded exactly this as a limit: its "hidden only by CSS" cases asserted that focus stays on the body.

## What changed

`close()` now checks the actual result: `focus()` the candidate and keep it only when `document.activeElement` is that node. If not, it tries the shell's `.au-command` Search button the same way. Disconnected, disabled and `[hidden]`/`[inert]` controls are still rejected before trying.

## Tests

`shared/test/search-dismiss.js`: the harness's `focus()` now refuses a node, or a node under an ancestor, whose `style.display` is `none`, as a browser does. Two cases per mode (Direct, Mesh) were added: a CSS-hidden control and a CSS-hidden ancestor hand focus to `.au-command`, never `body`. Existing cases are unchanged.

| Check | Command | Exit |
|---|---|---|
| Red first | `node shared/test/search-dismiss.js` before the fix | 1 (4 of 12 fail: the 4 CSS-hidden cases, actual `body`) |
| Fixed | `node shared/test/search-dismiss.js` | 0 (12 pass) |
| Fixed, pinned Node | `~/orca/tmp/node-22.24.0/bin/node shared/test/search-dismiss.js` | 0 |
| Browser fixture, pre-fix | `node shared/test/search-focus-browser.js` from a disposable copy of 7b1aab2b at `~/orca/tmp/search-focus-r1` | 0 (PASS 20/20: the CSS-only limit is asserted as body focus, so it passes while recording the defect) |
| Browser fixture, post-fix | the same copy with this `ui-search.js`; only the copy's two CSS limit assertions were changed to expect `.au-command` | 0 (PASS 20/20) |
| Browser fixture, pinned Node | `~/orca/tmp/node-22.24.0/bin/node shared/test/search-focus-browser.js` | 0 |
| Adjacent | `node shared/test/search-opens-gear.js`, `node shared/test/search.js`, `node shared/test/page-scripts.js` | 0 each |
| Syntax | `node --check shared/ui-search.js`, `node --check shared/test/search-dismiss.js` | 0 each |

Chrome 158.0.8127.108 headless with a throwaway profile. The disposable copy is under `~/orca/tmp`; the worktree was never used for the baseline.

## Limits

- The node fixture is a synthetic DOM: focus refusal is modeled from `style.display`, not the browser's full focusability rules (visibility, `inert` interaction, shadow DOM). The browser fixture covers the real DOM, but only as a disposable-copy run.
- The two CSS limit cases in the browser fixture on branch `t3/verify-ui-search-focus` (7b1aab2b) now describe fixed behavior; per the brief that fixture was not edited here, so run unchanged against this fix they would fail.
- A hidden or missing `.au-command` still leaves focus on `body` with no exception, unchanged.
- Headless Chrome only: no rendered window, screenshot, VoiceOver or Electron run. The host Node is 26.15.0; the pinned 22.24.0 produced the recorded exits too.
- Nothing is pushed.

---

# Receipt: Mac proximity lock documentation (SubQ writer, round 1/3)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-2287154c-7a7526899d5a0d3f`
- Branch: `t3/document-mac-proximity-lock`, base `bed42130` (this worktree's starting commit)
- Head: this commit (the receipt is committed with it)
- Files: `docs/permissions.md`, `docs/tests.md`, this receipt. No product code, no guide or other external copy, no push, no device.

## Why

The optional Mac proximity lock (General › Security › Lock Mac when the phone disconnects) existed in code and tests but in no doc. `docs/permissions.md` is where who-may-do-what lives, and `docs/tests.md` is the coverage map.

## Verified from the sources

Read: `shared/proximity-lock.js`, `shared/proximity-lock-prompt.js`, `shared/preload-proximity-lock.js`, `shared/proximity-lock.html`, `mac/proximity-lock.js`, `mac/main.js`, `mac/mesh/main.js`, `mac/ipc.js`, `mac/mesh/ipc.js`, `mac/store.js`, `mac/ui-general.js`, `shared/test/proximity-lock.js`, `shared/test/i18n-mac.js`, `shared/test/i18n-mac-general.js`.

| Behavior | Where |
|---|---|
| Off by default; only an explicit boolean opts in | `mac/store.js` (`proximityLock: false`, sanitized with `=== true`), `mac/ipc.js` / `mac/mesh/ipc.js` `setProximityLock` (non-boolean ignored), `shared/test/i18n-mac.js` (a stored string cannot opt in) |
| Arms only on an unexpected close of the exact tracked, authenticated, unreleased phone session, with no other paired phone | `shared/proximity-lock.js` `connected` / `disconnected` / `_eligible`, `shared/test/proximity-lock.js` |
| 15 seconds from when Cancel is visible, not from the drop; ticks recheck the guards; one lock | `shared/proximity-lock.js` `COUNTDOWN_MS`, `_tick`, `shared/proximity-lock-prompt.js` `ready`, `shared/test/proximity-lock.js` |
| Cancel, a paired phone reconnecting, Forget, manual disconnect, setting off, suspend, lock-screen, unlock-screen, quit or mode switch | `shared/test/proximity-lock.js` subtest "cancellation consumes the attempt" (it calls `cancel`, `connected`, `forget`, `reset` and `shutdown`, not the app's listeners) |
| Session change, resume, leaving the Wi-Fi group, Bluetooth off, a welcome | The app wiring: `mac/proximity-lock.js` `user-did-*` and `resume` power listeners; `proximityLock.reset()` in `mac/main.js` and `mac/mesh/main.js` `join.stop` when `svc.net.onGroup`; `setNet` in `mac/ipc.js` and `mac/mesh/ipc.js` (Bluetooth off); and `mac/main.js:892` (`link.on('welcome')`), which cancels in Direct only: Mesh has no welcome cancel, so a computer's welcome leaves a countdown running. No test asserts these. |
| Wi-Fi joining guard | `occupied` includes `svc.net.state === 'joining'` in both `mac/main.js` and `mac/mesh/main.js`, so a join in progress blocks arming and cancels a running countdown at the next tick. No test asserts it. |
| Lock guards: awake, unlocked, active session, helper running, not occupied or being replaced, still paired, system active or idle; the lock itself only while the console is this user's and unlocked | `mac/proximity-lock.js` `canLock` and `lock`, `consoleUnlocked` |
| Close classification: only a genuine loss is unexpected; graceful, BYE, released, refused, forgotten, shutdown and Bluetooth-to-IP fallback are not | `shared/test/proximity-lock.js` against `mac/server.js` and `mac/mesh/server.js` classes |
| Platform limit: the Mac app only; phones trigger it, are never locked, and no other platform installs it | `mac/proximity-lock.js` is the only installer; `shared/proximity-lock.js` accepts only `P.isPhoneOs` sessions; the prompt is an Electron `BrowserWindow` |

## Docs added

- `docs/permissions.md`, a row in "Pairing and the session": allowed and denied paths, the countdown, the cancel paths and the platform limit.
- `docs/tests.md`, one Existing coverage row for the proximity lock test.

No new doc file was created, so no router row was needed.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` is 22.24.0; the host node is 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Proximity lock, first run | `node shared/test/proximity-lock.js` | 1 (15 pass, 2 fail: both "Cannot find module 'ws'" from `mac/embedded-media.js`, reached through `mac/server.js` and `mac/mesh/server.js`) |
| Proximity lock with `ws` | `NODE_PATH=<another worktree>/mac/node_modules node shared/test/proximity-lock.js` | 0 (17 pass, 0 fail) |
| Mac settings default and IPC | `node shared/test/i18n-mac.js` | 0 |
| General settings switch | `node shared/test/i18n-mac-general.js` | 0 |

The first run's two failures are the host close-classification subtests, which load the real Mac server classes; the 13 pure proximity subtests passed. With `ws` on `NODE_PATH` (the hosted gate installs it) all 17 pass. The log is `~/orca/tmp/proximity-lock.log`.

## Limits

- The prompt window was never shown, no Mac was locked, and the helper was never run: this is the synthetic test plus source reading only.
- The guide pages still do not mention this setting. They are user-facing copy and were left alone.
- Nothing is pushed.

---

# Receipt: proximity lock cancel claims corrected (SubQ writer, R2)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-2287154c-7a7526899d5a0d3f`
- Branch: `t3/document-mac-proximity-lock`, base `87fbb444`
- Head: this commit (the receipt is committed with it)
- Files: `docs/permissions.md`, this receipt. Docs only: no product code, no test, no push, no device.

## Why

The proximity lock row in `docs/permissions.md` and the documentation receipt above said, unqualified, that "a welcome" cancels the countdown, and the receipt cited the shared test for cancel paths it does not assert. Reading the two app entries shows they differ.

## Verified from the sources

| Claim | Actual |
|---|---|
| A welcome cancels | Only in Direct: `mac/main.js` `link.on('welcome', () => { proximityLock.cancel(); ... })`. Mesh has no such call: its `hub.bus.onPeer('welcome', ...)` handlers start apps, the pad and devctl. A phone connecting still cancels through `ProximityLock.connected` in both modes |
| Leaving the Wi-Fi group cancels | Both: `proximityLock.reset()` in `join.stop` when `svc.net.onGroup` (`mac/main.js`, `mac/mesh/main.js`) |
| A Wi-Fi join in progress | Both: `occupied` includes `svc.net.state === 'joining'` (`mac/main.js`, `mac/mesh/main.js`), so it blocks arming and cancels a running countdown at the next tick |
| Bluetooth off cancels | Both: `setNet` calls `proximityLock.reset()` when `ble` turns false (`mac/ipc.js`, `mac/mesh/ipc.js`) |

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0). No install in this worktree; `NODE_PATH` pointed at an existing worktree's `node_modules`.

| Check | Command | Exit |
|---|---|---|
| Proximity lock | `NODE_PATH=<existing worktree>/node_modules ~/orca/tmp/node-22.24.0/bin/node shared/test/proximity-lock.js` | 0 (17 pass, 0 fail) |

The test's cancellation list covers Cancel/Escape, a paired phone reconnect, Forget, manual disconnect, setting off, suspend, lock-screen, unlock-screen and quit/mode switch. It does not cover welcome, Wi-Fi join or leave, Bluetooth off, resume or session change; those rows rest on source reading.

## Limits

- Docs only. No Mac was locked, the prompt was never shown, and no device or input was touched.
- The existing `docs/tests.md` proximity row is left as is: it lists only the cancel paths the test asserts and makes no welcome claim.

---

# Receipt: proximity lock Wi-Fi leave claim qualified (SubQ writer, R3)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-2287154c-7a7526899d5a0d3f`
- Branch: `t3/document-mac-proximity-lock`, base `0d8354c7` (R2)
- Head: this commit (the receipt is committed with it)
- Files: `docs/permissions.md`, this receipt. Docs only: no product code, no test change, no push, no device.

## Why

R2's row listed "leaving the Wi-Fi group" beside cancels that always run. The reset is conditional: `join.stop` calls `proximityLock.reset()` only when `svc.net.onGroup`, which means a live session still sits on the group. In Direct a phone loss clears the session before the Wi-Fi teardown, so the countdown that loss started keeps running.

## Verified from the sources

| Claim | Actual |
|---|---|
| The cancel is conditional | `shared/netlink.js:81-84`: `onGroup` requires `current()` non-null, not Bluetooth, and an address in `GROUP_NETS`. `mac/main.js:1865` and `mac/mesh/main.js:1705`: `if (svc.net.onGroup) proximityLock.reset();` in `join.stop` |
| The teardown that calls it | `mac/main.js:1904` `peer.on('closed', () => svc.net.ended())`; `shared/netlink.js:475-481` `_down()` calls `join.stop()` when the state was joining or joined |
| Direct clears first | `mac/server.js:128-131`: `this.current = null` before `this.emit('closed', ...)`. The outbound link clears its own ctx before its `closed` (`mac/link.js:387-389`). So at the leave no live session is on the group and no reset runs |
| Welcome distinction from R2 kept | Direct `link.on('welcome')` cancels (`mac/main.js:892`); Mesh has no welcome cancel, so a computer's welcome leaves a countdown running |

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Proximity lock | `NODE_PATH=<coordinator worktree>/node_modules ~/orca/tmp/node-22.24.0/bin/node shared/test/proximity-lock.js` | 0 (17 pass, 0 fail) |
| Same without `ws` on `NODE_PATH` | the same | 1 (15 pass, 2 fail: both real-server subtests, `Cannot find module 'ws'`) |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

The test covers the R2 cancel list (Cancel/Escape, a paired phone reconnecting, Forget, manual disconnect, setting off, suspend, screen lock and unlock, quit or mode switch) and not welcome, Wi-Fi join or leave, Bluetooth off, resume or session change; those rows rest on source reading.

## Limits

- Docs only. No Mac was locked, the prompt was never shown, and no device, screen or input was touched. Nothing was signed and nothing is pushed.
- The Wi-Fi leave path itself has no automated test; the qualification comes from reading the wiring.

---

# Receipt: Photos viewer close focus in a real browser DOM (7622389d)

- Branch: `t3/viewer-close-focus-regression` (HEAD `98368f53`); it does **not** contain `7622389d`.
- Verified commit: `7622389d` ("Keep the viewer's focus off other tiles when it closes"), parent/base `0203cdd8`.
- Files in this receipt commit: `shared/test/photos-viewer-focus.html` (new), `docs/tests.md`, this receipt. No production file changed; `shared/test/photos-day-picker.html` untouched.

## What was verified

The same fixture, with the real `shared/ui-media.js` and three synthetic items (`a`, `b`, `c`; no user profile, no phone, no real photo), was run against exact git blobs in a scratch tree:

| Tree | `shared/ui-media.js` source | SHA-256 |
|---|---|---|
| base | `0203cdd8:shared/ui-media.js` | `5fd0ee3880c4c01b9d1074249590ac8c9dce71f98e7b16464a975a5a99bbeae2` |
| fix | `7622389d:shared/ui-media.js` | `4d54d3d0727742311e708b1c04607d61dee09f2e8bd9dc6e469462ec48f97173` |

Command (per tree, from `~/orca/tmp/verify-7622389d`, headless Chrome 158.0.8127.108, scratch `--user-data-dir`, no real browser profile):

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --user-data-dir="$PWD/<tree>/chrome" --virtual-time-budget=5000 --dump-dom \
  "file://$PWD/<tree>/test/photos-viewer-focus.html"
```

The three checks: (1) open A, two ArrowRights to C, Escape returns to A; (2) open A, two ArrowRights to C, remove A while the viewer is open, no grid tile may take the focus, Escape returns to C; (3) remove the last tiles while the viewer is open, the focus goes to Select, never the body.

## Actual results (three runs each, read from `#summary` in the dumped DOM)

| Tree | Run 1 | Run 2 | Run 3 | Chrome exit |
|---|---|---|---|---|
| base `0203cdd8` | `FAIL — 2 passed, 1 failed` | `FAIL — 2 passed, 1 failed` | `FAIL — 2 passed, 1 failed` | 0 each |
| fix `7622389d` | `PASS — 3 passed, 0 failed` | `PASS — 3 passed, 0 failed` | `PASS — 3 passed, 0 failed` | 0 each |
| this branch HEAD `98368f53` | `FAIL — 2 passed, 1 failed` | — | — | 0 |

The only failing check on base and on this branch is the removal case: after `a` leaves while C is shown, `document.activeElement` is tile `b` (the message reads `a grid tile took the focus behind the open viewer: tile b`). On `7622389d` the same point is `body` and Escape lands on tile `c`. The opener and empty-fallback checks pass on both trees, so the fixture isolates the removal regression.

Node Photos suite on this branch, for comparison (the commit's node regressions are not on this branch): `node --test shared/test/ui-media.js` → exit 0, 19/19 pass.

## Limits

- Headless Chrome on macOS only, not Safari/WebKit, not the Electron app, and not the hosted gate (`test.yml` runs `shared/test/*.js`, not this page). The fixture is optional and manual.
- Synthetic items and a synthetic UI kit: no real phone, photo, thumbnail, album or permission; `media.view` asks are recorded, not answered.
- One mount, three scenarios in sequence: scenario 2 runs after scenario 1's Escape, and scenario 3 after scenario 2, so the tiles are `a,b,c` → `b,c` → none.
- `window.I18n` is absent, so labels are the English fallback; one time zone (this Mac's).
- Focus and blur are the browser's own, but headless has no user input and no screen reader; the checks use programmatic `focus()`, `onclick()` and dispatched `keydown`.
- The in-repo fixture is red on this branch by design: the branch does not carry `7622389d`. It turns green when that commit is applied (shown above in scratch).

---

# Receipt: Photos viewer close focus browser fixture, integrated on 4a57358d

- Worktree: this one; branch `t3/integrate-photos-viewer-focus`, base `4a57358d`. Nothing was
  merged, rebased or stashed.
- Files: `shared/test/photos-viewer-focus.html` (new, from the reviewed `a374a342`), the
  `Photos grid keyboard` row in `docs/tests.md` (kept from this tree and extended, not
  replaced), this receipt. No production file changed.
- This tree already carries the close-focus fix as `00c87a6f` ("Restore Photos viewer focus to
  the opener or last surviving picture"), the equivalent of the `7622389d` measured in the
  historical receipt above. The fixture is therefore green here, and that receipt's
  "red on this branch" line describes `98368f53`, not this tree.

## Exits (read from the logs; pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin`, Chrome 158.0.8127.108)

Each scratch tree has `ui-media.js` at its root and the fixture under `test/`; the command is:

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --user-data-dir="$D/chrome" --virtual-time-budget=5000 --dump-dom \
  "file://$D/test/photos-viewer-focus.html"
```

| Check | Command | Exit |
|---|---|---|
| Base `0203cdd8` plus the fixture, 3 runs | the command above, `ui-media.js` from `0203cdd8` | 0 each; `FAIL — 2 passed, 1 failed` each (`a grid tile took the focus behind the open viewer: tile b`) |
| Integrated `4a57358d` plus the fixture, 3 runs | the same, `ui-media.js` from this tree | 0 each; `PASS — 3 passed, 0 failed` each |
| Node Photos suite | `node --test shared/test/ui-media.js` | 0 (23 tests, 23 pass, 0 fail) |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Whitespace | `git diff --check` | 0 |

## Limits

- Headless Chrome on macOS only, not Safari/WebKit, not the Electron app, and not the hosted
  gate (`test.yml` runs `shared/test/*.js`, not this page). The fixture is optional and manual.
- Synthetic items and a synthetic UI kit: no real phone, photo, thumbnail, album or permission;
  `media.view` asks are recorded, not answered.
- The open is a synthetic `onclick()`, not a real click, so nothing focuses the tile for us: the
  opener check calls `focus()` explicitly and asserts the opener keeps the focus through two
  ArrowRights. Programmatic `focus()`, `onclick()` and dispatched `keydown` are used; headless
  has no user input and no screen reader.
- One mount, three scenarios in sequence: scenario 2 runs after scenario 1's Escape, and
  scenario 3 after scenario 2, so the tiles are `a,b,c` → `b,c` → none.
- `window.I18n` is absent, so labels are the English fallback; one time zone (this Mac's).

---

# Receipt: Activity Copy stays current inside one clock bucket

- Worktree: this one, base `f428c5a3` (the Activity repaint and cross-tick Copy receipts above)
- Files: `shared/ui-timeline.js`, `shared/test/timeline.js`, `docs/tests.md`, this receipt. No push, no device, no real notification, no signing, no build.

## Finding

The cross-tick fix above refreshed a row's descriptor only when the 15 s bucket moved. Inside one bucket `paint()` returned before that: `if (key === lastKey) { if (bucket === lastBucket) return; ... }`. The paint key is `[category, query, [id, at, meta.state, meta.copy, meta.historyId]]`, and a notification's `body` is capped at `TL.BODY` (400) in the title while `copyText` keeps up to `TL.COPY` (8000). A notification whose suffix changed past 400 characters therefore kept the same key and the same bucket, the row was not touched, and its Copy button still closed over the item it was built with.

## Fix

In the same-bucket early return, keep each row's item current in place: `for (let i = 0; i < rows.length; i++) rows[i].it = shownItems[i];`. The key is unchanged, so the rows and `shownItems` have the same length and order. No row is rebuilt, no time text is rewritten, and the bucket check still skips `describe`, `setTime` and `replaceChildren`. The bucket-change path and the rebuild path are unchanged.

## Tests

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Regression before the fix (+1 ms, same bucket, same id/time/400-char preview, changed suffix) | `node shared/test/timeline.js` | 1 (`Copy reads the current item within the bucket too`: got `... first`, expected `... second`) |
| After the fix | `node shared/test/timeline.js` | 0 |
| Feed wiring | `node shared/test/ui-feed.js` | 0 (3 pass) |
| Mac feature wiring | `node shared/test/i18n-mac-features.js` | 0 |
| Syntax | `node --check shared/ui-timeline.js shared/test/timeline.js` | 0 each |

## Benchmark (counts unchanged)

`BENCH_REPS=3 node mac/bench/notif-history-bench.js 10 90` - 900 unchanged pushes, 600 synthetic multi-device items, 400 shown, median of 3, fake DOM.

| | list rebuilds | rows rebuilt | nodes created |
|---|---|---|---|
| clock advancing (real bucket) | 0 | 0 | 0 |
| clock frozen | 0 | 0 | 0 |

The added work is one property assignment per shown row on a same-bucket push (at most 400), with no DOM write; the benchmark's ms is machine noise and is not used as evidence.

## Limits

- The regression is synthetic: a fake clock, a 400-character prefix plus a changed suffix, and a DOM stub. The ms is not a real window's time; nothing was measured on a real window.
- Displayed title, extra and detail can still lag a same-bucket change until the next bucket rebuilds the row; only the item the buttons act on is refreshed here.
- No real notification, clipboard, device, input, contact, signing, stash, push, delegation or heavy build. The commit is local.

---

# Receipt: Activity rows agree with what they show inside a bucket

- Worktree: `~/.t3/worktrees/twindesk/t3-40199bab-b2df1d002b0e48a1`, base `4e3821f1`
- Files: `shared/ui-timeline.js`, `shared/test/timeline.js`, `mac/bench/notif-history-bench.js`, `docs/tests.md`, this receipt. No push, no device, no real notification, no signing, no build.

## Finding

R2 review (Astra) held: a visible edit +1 ms later, inside one 15 s bucket, changed a row's title from `Room A` to `Room B`. The same-bucket path refreshed only `rows[i].it`, the object the buttons close over, and wrote no DOM. The row still displayed `Room A` while its Copy read `Room B`: what was shown and what the action used disagreed.

The paint key (`[category, query, [id, at, meta.state, meta.copy, meta.historyId]]`) does not cover a title, a detail, a path, or whether Copy exists, so the edit reached the reuse branch.

## Fix

`sync(next, age)` replaces both the same-bucket assignment and the bucket-moved describe comparison:

- Each row is described (`describe`), and `sameKey` compares `describeKey` field by field.
- Equal: the existing descriptor object is refreshed in place (`Object.assign(d, next[i], { timeEl: d.timeEl })`), so a suffix past the 400-char preview stays current for Copy, and its time is aged only when the bucket moved. The node, its buttons, their state and focus stay.
- Different: only that row is rebuilt (`list.replaceChild(rowOf(next[i]), list.children[i])`); the other rows keep their nodes and buttons.
- A changed paint key still does the full rebuild.

The test harness and the benchmark gained `replaceChild` to mirror the DOM; the benchmark counts a replaced row in `rowsBuilt`.

## Tests

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; host 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Regression before the fix (visible title edit, +1 ms, same bucket) | `node shared/test/timeline.js` | 1 (`the edited title is shown, not the old one`) |
| After the fix | `node shared/test/timeline.js` | 0 |
| Feed wiring | `node shared/test/ui-feed.js` | 0 (3 pass) |
| Mac feature wiring | `node shared/test/i18n-mac-features.js` | 0 |
| Syntax | `node --check shared/ui-timeline.js shared/test/timeline.js mac/bench/notif-history-bench.js` | 0 |

The regression: two notifications, the first titled `Room A`; +1 ms and the title becomes `Room B`; the row must show `Room B`, the unchanged second row must keep its node and button, and the first row's Copy must read `Room B\nhello`.

## Benchmark (counts unchanged)

`BENCH_REPS=3 node mac/bench/notif-history-bench.js 10 90` - 900 unchanged pushes, 600 synthetic multi-device items, 400 shown, fake DOM. The base `4e3821f1` was run from a temp copy of the tree, not a second worktree.

| | list rebuilds | rows rebuilt | nodes created |
|---|---|---|---|
| `4e3821f1` (base) | 0 | 0 | 0 |
| this change | 0 | 0 | 0 |

The extra work is per row per push: `describe` plus a field-by-field key compare for up to 400 rows, with no DOM write. The ms is not evidence: the same code gave 11,785.1/3,503.8 and 4,210.7/5,659.4 (advancing/frozen, medians of 3 and 5) against the base's 1,291.2/1,299.3, so it moves with machine load.

## Limits

- The regression is synthetic: a fake clock and a DOM stub. Nothing ran in a real window.
- A row whose visible fields or actions changed is now rebuilt, but the check costs `describe` over every shown row on every push; the benchmark's ms shows that cost only as noise.
- `sameKey` trusts the paint key for ordering: when it is unchanged the rows and shown items have the same length and ids, so index-wise replacement is exact. A reorder or a removal changes the paint key and still takes the full rebuild.
- No real notification, clipboard, device, input, contact, signing, stash, push, delegation or heavy build. The commit is local.

---

# Receipt: a real-browser Files Pause/Resume focus and scroll fixture

- Worktree: this one (`t3-97fbf09b-1a3768396f9517a1`), branch `t3/files-pause-resume-dom-fixture`, at `4a57358d`. Nothing was merged, rebased or stashed.
- Files: `shared/test/files-transfer-focus.html` (new), one row in `docs/tests.md`, this receipt. No runtime file changed: `mac/ui-files.js` and `shared/ui-outbox.js` keep the shipping `focus({ preventScroll: true })` restores.

## What it checks

An optional standalone page loads the real `mac/ui-files.js` and `shared/ui-outbox.js` unchanged with script tags, with a stand-in UI kit and synthetic batches and outbox entries, in Direct and Multi-device. In the browser's own DOM it asserts, after a redraw: the exact new Pause/Resume node is `document.activeElement` (not the detached one), the second row stays second (`s0`/`s1`/`s2`, `o0`/`o1`/`o2`), the focused button still calls Pause/Resume for its own id, and a Pause or Resume focused below the fold and then scrolled out of view leaves `scrollTop` at 0. It reuses the scenario recorded in `~/orca/tmp/files-scroll-substantiate/RESULT.md` (read only) and the checks in `~/orca/tmp/files-transfer-focus.913KJu` (read only).

## Exits (read from the logs)

The headless command was Chrome 158 with a fresh `--user-data-dir`, `--headless=new --disable-gpu --allow-file-access-from-files --dump-dom`, piped to `grep -q 'id="summary">PASS'`; the exit is the pipeline's.

| Check | Command | Exit |
|---|---|---|
| Shipping runtime, real DOM | the headless pipeline on `file://$PWD/shared/test/files-transfer-focus.html` | 0 (`PASS - 8 passed, 0 failed`) |
| Old runtime `302e4a92`, real DOM | the same pipeline on a scratch tree holding `302e4a92`'s two runtime files and a copy of the page | 1 (`FAIL - 4 passed, 4 failed`: Pause scroll 0 -> 202, Resume 0 -> 121, Direct and Multi-device) |
| Existing synthetic fixture | `node shared/test/ui-files-transfer-focus.js` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Whitespace | `git diff --check` | 0 |

## Limits

- Real Chrome DOM, but the UI kit is a stand-in and the rows are synthetic. Row heights are pinned by the page's CSS, so the exact `scrollTop` numbers belong to that layout; the 0 versus non-zero comparison is the asserted evidence.
- The old-runtime run copied `302e4a92`'s files from the git object into `~/orca/tmp/files-focus-old`; the repository was not edited for it, and no stash was used.
- Direct and Multi-device load the same `mac/ui-files.js`; the page only toggles `UI.inMesh`, as `mac/mesh/control.html` does with `<base href="../">`.
- No device, input, contact, signing, push, delegation or heavy build. Optional and manual: not in the hosted gate.

---

# 2026-12-15 · Search keyboard navigation moves only the changed rows (round 1, from bed42130)

- Branch: `t3/mac-search-keyboard-navigation`, base `bed42130`.
- Files: `shared/ui-search.js` (the selection mark), `shared/test/search-keyboard.js` (new), `docs/tests.md`, this receipt.
- No device or input, contacts, real profile, signing, stash, push, delegation or heavy build. Dismissal and the browser fixture are untouched.

## Why

`mark()` walked every rendered result on each ↑/↓ and, for each row, toggled `on` and wrote
`aria-selected`. `classList.toggle` skips an unchanged row, but `setAttribute` does not: a move
over 12 rows made 12 `aria-selected` writes where only the row left and the row entered change.
The writes are per move and per row, so they grow with the list.

**Measured first, in real Chrome (scratch, not committed).** The real `shared/ui-search.js`
in a real document, a query whose `S.match` returns 2000 entries, 200 ↓ and 50 ↑:

| | Result nodes added/removed | Same nodes kept | Focus events | Focus after | `aria-selected` writes | Class changes |
|---|---|---|---|---|---|---|
| Before | 0 / 0 | yes | 0 | the input | 3000 | 500 |
| After | 0 / 0 | yes | 0 | the input | 500 | 500 |

So there was no DOM replacement and no focus loss: those two were already correct and are now
guarded by the test. The one unnecessary full rewrite was the selection pass.

## What changed

`mark()` remembers the row it marked last (`marked`, reset to -1 whenever `draw()` replaces the
rows) and rewrites only the row it leaves and the row it enters. It still sets the input's
`aria-activedescendant` and scrolls the active row into view on every move, and an empty list
still clears the attribute. Nothing else about search changed.

## Tests

`shared/test/search-keyboard.js` runs the real `shared/ui-search.js` in a synthetic DOM in a
`vm`: a 5000-entry catalog (the dialog renders its 12 capped results), then 100 ↓ and 100 ↑.
It asserts no `replaceChildren` during the moves, the same 12 row nodes, focus still on the
input, exactly one selected row pointed at by `aria-activedescendant`, at most two
`aria-selected` writes and two class changes per move, and one scroll per move.

| Check | Command | Exit |
|---|---|---|
| Red first | `node shared/test/search-keyboard.js` before the fix | 1 (`aria-selected writes: 2400, expected at most 400`) |
| Fixed | `node shared/test/search-keyboard.js` | 0 (1 pass) |
| Runner | `node --test shared/test/search-keyboard.js` | 0 (1 pass, 0 fail) |
| Same on the gate's Node | `~/orca/tmp/node-22.24.0/bin/node shared/test/search-keyboard.js` | 0 |
| Adjacent | `node shared/test/search-dismiss.js`, `search-opens-gear.js`, `search.js`, `page-scripts.js`, `mac/test/page-idle.js`, `label-literal-files.js` | 0 each |
| Syntax | `node --check shared/ui-search.js` and `node --check shared/test/search-keyboard.js` | 0 each |

## Limits

- The committed test is a synthetic DOM in a `vm`, not real browser focus or rendering. The
  Chrome run above is scratch evidence (`~/orca/tmp/td-search-kbd`), not committed, and is not
  the Electron app.
- The dialog caps results at 12, so the saving per move is small today; the 5000-entry catalog
  only shows that a move's cost does not follow the catalog. No screen reader was run.
- The cap means the committed test never renders a large list: it proves the per-move property,
  not a large-list timing.

---

# 2026-12-15 · Search keyboard navigation: initialize every option and check every press (round 2, from 74eec9c7)

- Branch: `t3/mac-search-keyboard-navigation`, base `74eec9c7` (round 1).
- Files: `shared/ui-search.js` (option creation), `shared/test/search-keyboard.js`,
  `docs/tests.md` (its existing row), this receipt.
- No device or input, contacts, real profile, signing, stash, push, delegation or heavy build.
  Dismissal (`search-dismiss.js`) is untouched.

## Why (reviewer HOLD)

Round 1 only rewrote the row left and the row entered, but it created each option with
`role="option"` alone. A row that a move never entered therefore had no `aria-selected` at all,
where the old full pass always wrote one: after a draw only the first row carried the attribute
(`true`) and the other 11 carried none. A screen reader reading a row the selection had not yet
touched lost its "not selected" state. The round-1 test checked only the end of a 200-move run,
and by then every row had been entered, so it passed over the gap. It also did not check the
selected row itself, the focus, the writes or the scroll target after a single press, so a ↓ that
moved back, an ↑ that moved down, or a focus that left the input and returned within a press
would all have passed.

## What changed

`shared/ui-search.js`: each `li` is created with `attrs: { role: 'option', 'aria-selected': 'false' }`.
`mark()` still turns only the active row `true`; the per-move two-write budget is unchanged.

`shared/test/search-keyboard.js`: after the draw it asserts every option has `aria-selected`
(first `true`, other 11 `false`), the input points at the first row and only it is marked, then
does the same after a redraw. Every ↓/↑ press is checked on its own: the expected row (tracked by
the test, wrapping both ways) is the only `aria-selected="true"` and the only marked row, the input
still has focus with zero focus calls (not even a brief one), the input points at that row, exactly
one scroll and it targets that row, and at most two `aria-selected` writes and two class changes.
The harness now records focus calls and scroll targets for this.

## Tests (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0).

| Check | Command | Exit |
|---|---|---|
| Red first: option init reverted | `node shared/test/search-keyboard.js` | 1 (`every other row is aria-selected=false`, expected 11, actual 0) |
| Fixed | `node shared/test/search-keyboard.js` | 0 (1 pass, 0 fail) |
| Runner | `node --test shared/test/search-keyboard.js` | 0 (1 pass, 0 fail) |
| Mutant: ↑ moves down (`at + 1`) | the same | 1 (`ArrowUp to 3: row 3 is selected, not another`) |
| Mutant: focus a row then the input in `mark()` | the same | 1 (`ArrowDown to 1: no element is focused, not even briefly`, expected 0, actual 2) |
| Syntax | `node --check shared/ui-search.js`, `node --check shared/test/search-keyboard.js` | 0 each |

The mutants were temporary edits, reverted; the restored tree exits 0.

## Limits

- Synthetic DOM in a `vm`, not real browser focus or rendering. It proves the per-press property
  and the initial attribute state, not timing, and no screen reader was run.
- The focus check counts `focus()` calls; a blur with no later focus would change
  `activeElement` without a call, but the harness has no blur path and the implementation never
  blurs the input.
- The dialog caps results at 12, so a move's cost is checked per move, not on a large rendered list.

---

# 2026-12-15 · Search keyboard rounds integrated onto 8d2c22d1

- Integrated `bed42130..a9673d7f` (`74eec9c7`, `a9673d7f`) onto `8d2c22d1`.
- Kept the CSS-hidden opener fix in `shared/ui-search.js` (focus is kept only when `focus()` took it) and the CSS-hidden dismissal tests in `shared/test/search-dismiss.js`.
- `docs/tests.md`: only the new Search keyboard navigation row was added; every existing row, including the CSS-hidden Search dismissal text, is unchanged.
- No device or input, contacts, signing, stash, push, delegation or heavy build.

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0). Exit codes read from the log.

| Check | Command | Exit |
|---|---|---|
| Search | `node shared/test/search.js` | 0 (`search: ok`) |
| Search dismissal, CSS-hidden cases included | `node shared/test/search-dismiss.js` | 0 (12 pass, 0 fail) |
| Search opens the gear | `node shared/test/search-opens-gear.js` | 0 (4 pass, 0 fail) |
| Search keyboard navigation | `node shared/test/search-keyboard.js` | 0 (1 pass, 0 fail) |
| Syntax | `node --check shared/ui-search.js`, `node --check shared/test/search-keyboard.js` | 0 each |

The keyboard test still checks the optimization: after every press at most two `aria-selected` writes and two class changes, the same 12 nodes, the input still focused, and one scroll targeting the expected row. The dismissal suite's 12 passes include both CSS-hidden cases (a control, and an ancestor, hidden only by `display: none`).

## 2026-12-15 · Search focus browser fixture integrated after the CSS-hidden fix (R4)

- Worktree: this one, branch `t3/search-focus-browser`, base `b50a972a`.
- Scope: `mac/dev/search-focus-browser.html`, `mac/dev/search-focus-browser.js`, `docs/tests.md`,
  this receipt. No product edit: `git diff --quiet b50a972a -- shared/ui-search.js
  shared/test/search-dismiss.js` passes. No device or input, contacts, signing, stash, push,
  delegation or heavy build; Chrome runs use a throwaway `--user-data-dir`.
- The historical receipts R1-R3 above (search focus in a browser DOM, the move to `mac/dev`, the
  report contract) stand as recorded; this section adds the integration and its new exits.

**Why.** `b50a972a` made `close()` keep a `focus()` only when it actually took, so a control, or an
ancestor, hidden by CSS now falls back to `.au-command`. The optional browser fixture from
`41ad0dfd..1e39b622` still asserted the old limit (CSS-hidden control leaves focus on `body`) and
had no CSS-hidden ancestor case, so run unchanged against this runtime it would fail. It was
integrated and its cases updated; the hidden Search button limitation stays.

**What changed.**

- `mac/dev/search-focus-browser.html`: 11 checks per mode (`CHECKS_PER_MODE = 11`, expected 23):
  the CSS-hidden control case now expects the Search button, a CSS-hidden ancestor case is added,
  and the hidden Search button limit is kept. Direct and Mesh.
- `mac/dev/search-focus-browser.js`: Fable option 2. Comments and `<script>` bodies are removed
  before the scan; every `<pre>` opening tag is tokenized quote-aware and exactly; the whole
  attribute text must be consumed; a repeated attribute name is an error; exactly one `<pre
  id="report">` is required; `data-verdict`, `data-pass`, `data-fail` and `data-expected` are read
  by exact name. The R3 decimal safe-integer and consistency checks are unchanged.

**Runs** (Chrome 158.0.8127.108 headless, throwaway profile; pinned Node v22.24.0 at
`~/orca/tmp/node-22.24.0/bin`; exits read from the log).

| Tree | Command | Exit | Report |
|---|---|---|---|
| This tree | `node mac/dev/search-focus-browser.js` | 0 | PASS 23/23 |
| Old runtime, `b50a972a^:shared/ui-search.js` in a disposable copy | runner copied beside it | 1 | FAIL 19/23: the 4 CSS-hidden control/ancestor cases focus `body`; ordinary dismissal, the attribute-hidden cases and the limit pass |

**Report contract proofs** (disposable copies in `~/orca/tmp/r4-search-focus`, each the real page
plus one override, throwaway Chrome profile; exits read from the log).

| Report | Exit |
|---|---|
| `data-fail` renamed to `data-data-fail` | 1, `the report is malformed: fail=null is not a decimal safe integer` |
| `data-verdict="PASSX"` (a prefixed verdict) | 1, `the report is malformed: verdict="PASSX"` |
| A comment holding a PASS report before the real FAIL report | 1, `the report says FAIL, not PASS` and `1 check(s) failed` (the real report was read, the comment was skipped) |
| Two `<pre id="report">` elements | 1, `the page produced 2 reports; exactly one is required` |
| `data-pass="1e3"` (non-decimal) | 1, `the report is malformed: pass="1e3" is not a decimal safe integer` |
| `data-pass="22"` with expected 23 | 1, `the page reports 22 passed, expected 23` |

**Other exits** (pinned Node v22.24.0).

| Check | Command | Exit |
|---|---|---|
| Node focus fixture | `node shared/test/search-dismiss.js` | 0 (12 pass) |
| Search index | `node shared/test/search.js` | 0 (`search: ok`) |
| Gear open | `node shared/test/search-opens-gear.js` | 0 |
| Page scripts | `node shared/test/page-scripts.js` | 0 (`page-scripts: ok (the tour offers only the Mac)`) |
| Syntax, runner | `node --check mac/dev/search-focus-browser.js` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

**Limits.**

- Headless Chrome only: no rendered window, screenshot, VoiceOver or Electron run.
- The hidden Search button limit remains: focus stays on `body`, no exception.
- The parser proves what Chrome serializes; a duplicate attribute name cannot be produced by the
  DOM, so its rejection is read by inspection.
- The no-browser skip branch was not exercised on this Mac (Chrome is installed).
- Nothing is pushed.

---

# Receipt: Files Cancel labels built once per page render (SubQ writer)

- Worktree: this one, branch `t3/ios-files-voiceover-performance`, base `bed42130`.
- Files: `ios/TwinDesk/UI/FilesView.swift`, `ios/test/run-files-view.py`,
  `ios/test/run-files-transfer-typecheck.py`, `docs/tests.md`, this receipt. No catalog changed.
  No device or input, contacts, real data, signing, stash, push, delegation or heavy build.

## Why

Round 3 made one Cancel linear, but every Cancel still rebuilt the whole active-send group:
filter, leaf reads, counts, places, base labels and the collision check. The page draws up to 30
rows, each unfinished outgoing row draws Cancel twice through `ViewThatFits`, so a 30-row render
repeated that pass 60 times. The work per render was rows times sends, not sends.

## Fix

`cancelLabels()` in `FilesView.swift` builds the final accessibility label for every running
send once: active sends oldest first, one leaf read each, counts and places by name, the same
round-1 numbering, and the same renumber-everything branch when any two base labels collide. The
page body calls it once before the rows and hands the `[UUID: String]` map to `transfer`, which
passes it to both `transferCancel` variants. A row is now a dictionary lookup; its fallback (only
when the map has no entry) still reduces a name to its leaf, and the button still cancels
`b.id`. Labels, their uniqueness, leaf-only privacy, oldest-first ordering and the action are
unchanged.

## Regression first

`ios/test/run-files-view.py` gained a whole-visible-list benchmark: 30 (then 60) active sends,
every row rendered through `transfer`, batch-name reads counted. Run against the round-3 code
with each row computing its own labels:

| Tree | Command | Exit | Name reads, 30-row list |
|---|---|---|---|
| Before the fix (`bed42130` shape) | `python3 ios/test/run-files-view.py` | 1 (3 FAIL) | 1860 for 30 rows, 7320 for 60 |
| After the fix | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`) | 90 for 30 rows, 180 for 60 |

90 is one leaf per send (30) plus the two name texts each row draws (60). The budget allows
`sends + 2 * rows + 4`; a labels pass rebuilt per row fails it by a wide margin. The per-Cancel
bound stays: `measured: 30 leaf reads for 30 active sends, 60 for 60`.

## Other exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Device-SDK typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 (`files-transfer-typecheck: the Files transfer rows typecheck against the iPhoneOS SwiftUI SDK`) |
| Parse | `xcrun swiftc -parse -swift-version 5 ios/TwinDesk/UI/FilesView.swift` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`27 reachable, 0 not`) |

## Limits

- The fixture records label strings and counts name reads; it does not run VoiceOver, layout or a
  device. The page body is pinned in text, not compiled: the pins check that it builds the labels
  once and hands them to the rows, but the whole page is not typechecked.
- A label is this moment's number among active sends, so it can renumber as sends start or finish;
  at any moment the labels are distinct.
- It counts unfinished outgoing batches beyond the 30 rows drawn, which cannot be reached anyway.
- The translations are existing catalogs, not reviewed by a speaker.
- No app build; nothing is pushed.

---

# Receipt: Files Cancel labels pin and leaf-read accuracy (R2, SubQ writer)

- Worktree: this one, branch `t3/ios-files-voiceover-performance`, base `b263681f`.
- Files: `ios/test/run-files-view.py`, `docs/tests.md`, this receipt. `FilesView.swift` is
  unchanged; a mutant was applied and restored to demonstrate the gap. No catalog changed.
  No device or input, contacts, real data, signing, stash, push, delegation or heavy build.

## Why (R2)

The round-4 fixture pinned the page by substring: it checked that `let cancels = cancelLabels()`
and `transfer(b, cancels)` appear somewhere in the body. A reviewer moved the call inside the
`ForEach` - so every row rebuilt the whole labels pass again, the exact regression round 4 fixed -
and the fixture stayed green. The whole-list benchmark did not catch it either: it calls
`testCancelLabels()` itself and then renders each row with the map, so it measures the harness
loop, not the page's.

## Fix

`run-files-view.py` now pins the page's shape, not just its words: `cancelLabels()` appears
exactly once in the page body and its line is strictly before the first `ForEach(`. A moved call
fails with `the page builds the Cancel labels inside the row loop; build them once before it`,
and a second call fails too.

The leaf-read claims are qualified: one leaf per send holds in the ordinary case, where no two
labels collide. When a numbered name equals another send's plain name the renumber branch runs
and reads each leaf once more, so its bound is two per send. A new collision case (27 distinct
sends, two `2 items`, one file named `2 items (1 of 2)`) measures 60 reads, two per send, and
checks the bound; the docs now say ordinary case for the 90-read figure.

## Mutant demonstration

Moved `let cancels = cancelLabels()` inside the `ForEach` in `FilesView.swift`, then restored the
file from a scratch copy (its `git diff` is empty after).

| Tree | Test | Exit | Result |
|---|---|---|---|
| Mutant: call inside `ForEach` | the `b263681f` `run-files-view.py` | 0 | `files-view: send row and transfer rows passed` - the gap |
| Mutant: call inside `ForEach` | new `run-files-view.py` | 1 | `FAIL: the page builds the Cancel labels inside the row loop; build them once before it` |
| Restored `FilesView.swift` | new `run-files-view.py` | 0 | `files-view: send row and transfer rows passed` |

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Files fixture | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`; `measured: 30 leaf reads for 30 active sends, 60 for 60`; `measured: 90 leaf reads for the 30-row list, 180 for 60`; `measured: 60 leaf reads for 30 sends whose labels collide`) |
| Device-SDK typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 (`files-transfer-typecheck: the Files transfer rows typecheck against the iPhoneOS SwiftUI SDK`) |

## Limits

- The page is still pinned in text, not compiled: the pin proves the single call sits before the
  `ForEach` line, not that the closure never calls it again through some other expression. The
  rows themselves are compiled.
- The collision read count is an upper-bound check; it would not fail if the renumber branch were
  later optimized to avoid the reread.
- The fixture records label strings and counts name reads; it does not run VoiceOver, layout or a
  device.
- No app build; nothing is pushed.

---

# Receipt: the Cancel labels pin counts calls, not lines (R3, SubQ writer)

- Worktree: this one, branch `t3/ios-files-voiceover-performance`, base `9eb19695`.
- Files: `ios/test/run-files-view.py`, this receipt. `FilesView.swift` is unchanged; mutants
  were applied and restored to demonstrate the gap. No docs line became false, so none moved.
  No device or input, contacts, real data, signing, stash, push, delegation or heavy build.

## Why (R3)

The round-4 pin counted *lines* that mention `cancelLabels()`, so a single line could call it
twice and still count as one. A reviewer's shape,
`let cancels = cancelLabels().isEmpty ? [:] : cancelLabels()`, rebuilds the whole labels pass on
every row render on the same line as the shared one, and the fixture stayed green.

## Fix

`run-files-view.py` now counts occurrences, `line.count("cancelLabels()")`, and sums them. The
loop check still uses the first calling line's index, so a single call moved into the `ForEach`
fails exactly as before. A line with two calls fails with
`the page calls cancelLabels() 2 times; build the labels exactly once`.

## Mutant demonstration

Applied each mutant to `FilesView.swift`, ran the fixture, then restored the file from a scratch
copy (its `git diff` is empty after).

| Tree | Test | Exit | Result |
|---|---|---|---|
| Mutant: `let cancels = cancelLabels().isEmpty ? [:] : cancelLabels()` | the `9eb19695` `run-files-view.py` | 0 | `ok: the page builds the Cancel labels exactly once, before the rows` - the gap |
| Mutant: same line | new `run-files-view.py` | 1 | `FAIL: the page calls cancelLabels() 2 times; build the labels exactly once` |
| Mutant: call moved inside `ForEach` | new `run-files-view.py` | 1 | `FAIL: the page builds the Cancel labels inside the row loop; build them once before it` |
| Restored `FilesView.swift` | new `run-files-view.py` | 0 | `files-view: send row and transfer rows passed` |

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Files fixture | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`; `measured: 30 leaf reads for 30 active sends, 60 for 60`; `measured: 90 leaf reads for the 30-row list, 180 for 60`; `measured: 60 leaf reads for 30 sends whose labels collide`) |
| Device-SDK typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 (`files-transfer-typecheck: the Files transfer rows typecheck against the iPhoneOS SwiftUI SDK`) |

## Limits

- The page is still pinned in text, not compiled. The count is textual: a call split across
  lines (`cancelLabels(` then `)`) is not seen, and a comment in the body that mentions
  `cancelLabels()` counts as a call and fails the pin.
- It proves where the call text sits relative to the first `ForEach(` line, not that the closure
  never calls it again through another expression. The rows themselves are compiled.
- The fixture records label strings and counts name reads; it does not run VoiceOver, layout or a
  device.
- No app build; nothing is pushed.

---

# Receipt: Home Customize reorder follows the drawn direction in Hebrew RTL

- Branch: `t3/verify-rtl-home-reorder`, from fork `main` (`1eebaf69`)
- Scope: `shared/ui-device-parts.js` tiles editor, its two fixtures, `docs/tests.md`. No profile,
  device/input, contact, signing or build change. No stash, push or delegation.

## Why

Hebrew is a supported language and `mac/i18n.js` / `web/app.js` set
`documentElement.dir = 'rtl'`, so the shipping CSS grid puts the first tile at the right and the
arrow row runs right to left. The editor still mapped ArrowLeft to earlier and ArrowRight to later,
and the earlier control always showed `←`. In RTL a right arrow therefore moved the tile left, and
the visible controls pointed away from where they moved the tile.

## What changed

- `shared/ui-device-parts.js`: a `rtl()` read of `document.documentElement.dir`; arrow-key steps are
  multiplied by the direction (right is earlier in RTL); the earlier/later controls repaint their
  glyph per direction (`→` / `←` in RTL). Logical order, hidden saved tiles, modifiers, Delete and
  focus retention are unchanged.
- `shared/test/device-tiles-keyboard.js`: regression cases for RTL arrow mapping, all four
  modifiers, visible control glyphs and their moves, a hidden saved tile stepped over with its slot
  kept over a round trip, and the LTR mapping restored afterwards.
- `shared/test/device-tiles-keyboard.html`: RTL cases in a real browser DOM with the real
  stylesheets: computed `direction` of the grid and of the arrow button's own row, first tile
  rightmost, right arrow moves the tile right in the one-row fixture, the controls' glyphs and
  their left/right placement, and the hidden tile.
- `docs/tests.md`: the two Mac Home tiles rows now say what the RTL cases assert.

## Tests (actual exits)

| Check | Command | Exit | Result |
|---|---|---|---|
| Regression before the fix | `node shared/test/device-tiles-keyboard.js` | 1 | `RTL ArrowRight from the middle: the order right after the key` — expected `['b','a','c']`, got `['a','c','b']` |
| Node suite after the fix | `node shared/test/device-tiles-keyboard.js` | 0 | `keyboard reorder, removal, focus retention and RTL direction passed` |
| Syntax | `node --check shared/ui-device-parts.js` | 0 | |
| Related suites | `node shared/test/device-overview-top.js` · `profile-apps-visibility.js` · `phone-apps-ui.test.js` · `i18n-mac-features.js` | 0 each | |
| Real browser fixture | headless Chrome `--dump-dom` over `python3 -m http.server`, `shared/test/device-tiles-keyboard.html` | 0 | `PASS — 12 passed, 0 failed, 0 skipped` (the three RTL cases included; localStorage available, so the saved-slot checks ran) |

The first browser run was 1 failed: my own geometry assertion compared the moved tile with the
wrong neighbour (`b` against `c`). It was corrected to compare `b`'s left edge with its own earlier
position; the product code was not changed for it.

## Limits

- The Node fixture models direction with `documentElement.dir` and a disposable DOM; it has no real
  layout, font or focus.
- The browser fixture is headless Chrome on macOS, optional and outside the hosted gate. It proves
  the computed direction and geometry of the shipping CSS, not Hebrew text shaping or Electron.
- Only the tiles editor is exercised; drag reordering, the `−` badge position and tile text alignment
  were not in scope.
- The left/right geometry checks assume one row (`rows: 1`, three small tiles). RTL reverses the
  logical earlier/later order, but with several rows the packer may put a moved tile in another
  row, so a tile can move vertically or keep its position while the logical order changes.

---

# Receipt: Home tiles RTL browser evidence, reviewer round (SubQ writer)

- Worktree: `~/.t3/worktrees/twindesk/t3-f0577298-693bcfdbc1357715`, head `4cf59973`
- Scope: `shared/test/device-tiles-keyboard.html`, `docs/tests.md`, this receipt. No runtime change;
  no device/input, contact, signing, stash, push or delegation.

## Finding

`shared/test/device-tiles-keyboard.html:311` asserted the computed `direction` of
`editor.querySelector('.dv-tiles-row')`. The editor appends the Rows/Reset row first
(`shared/ui-device-parts.js:314`) and the arrow row second (`:316`), so `querySelector` matched the
Rows/Reset row, not the row holding the Earlier/Later arrows.

## Correction

The case now anchors on the Earlier button's own `.dv-tiles-row` ancestor. The RTL rules are stated
as they are: RTL reverses the logical earlier/later order (ArrowRight is earlier, ArrowLeft later).
The physical left/right assertions are shown for the one-row fixture only; with several rows the
packer may move a tile vertically or keep its position while its logical order changes.
`docs/tests.md` (both Mac Home tiles rows) and the receipt section above now say that.

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Node suite | `node shared/test/device-tiles-keyboard.js` | 0 (`keyboard reorder, removal, focus retention and RTL direction passed`) |
| Browser fixture | headless Chrome `--dump-dom` over `python3 -m http.server`, `shared/test/device-tiles-keyboard.html` | 0; `PASS — 12 passed, 0 failed, 0 skipped` (all three RTL cases ok, localStorage available) |

## Limits

- The browser fixture is headless Chrome on macOS, optional and outside the hosted gate; it proves
  the shipping CSS's computed direction and one-row geometry, not Hebrew text shaping or Electron.
- The geometry checks cover a one-row layout only; multirow packing is not asserted.

---

# Receipt: RTL rightmost assertion checks every tile, not just the next (SubQ writer, R3)

- Worktree: `~/.t3/worktrees/twindesk/t3-f0577298-693bcfdbc1357715`, base `851140fb`.
- Scope: `shared/test/device-tiles-keyboard.html`, this receipt. Optional browser fixture only; no
  runtime change; no device/input, contact, signing, stash, push, delegation or heavy build.

## Finding (reviewer R3)

The RTL case `the arrow follows the drawn direction, and the first tile is rightmost` asserted
`left('a') > left('b')` only. With three tiles in the row, "a is rightmost" also requires it to be
past `c`, so a layout that put `c` rightmost (a still right of b) passed the claim it did not meet.

## Correction

The assertion is now `left('a') > left('b') && left('a') > left('c')`, with a comment stating that
rightmost means past every other tile in the row. The rest of the record is unchanged.

## Exits (read from the log)

Headless Chrome (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`), `--dump-dom` over
`python3 -m http.server` from the repository root; the exit is the summary line in the dumped DOM.

| Run | Fixture | Exit | Summary |
|---|---|---|---|
| Green, this branch | in place | 0 | `PASS — 12 passed, 0 failed, 0 skipped` |
| Node suite | `node shared/test/device-tiles-keyboard.js` | 0 | `keyboard reorder, removal, focus retention and RTL direction passed` |
| Negative control A: `c` rightmost, strengthened check | scratch mirror, layout `c,a,b` | 1 (record) | `RTL: ... the first tile is rightmost — the first tile is not the rightmost in RTL`; summary `FAIL — 11 passed, 1 failed` |
| Negative control B: `c` rightmost, old `a > b` check | same mirror, check reverted to `a > b`, the two later order expectations set to `c,b,a` / `c,a,b` | 0 | `PASS — 12 passed, 0 failed, 0 skipped` |

The two controls use one scratch mirror (`$HOME/orca/tmp/tiles-r3-mirror`, `shared` mirrored by
symlink, the fixture a real copy). With `c` placed rightmost the old assertion still passes the whole
record, while the strengthened one fails exactly on the rightmost line: the extra comparison is what
catches it, and it is not vacuous.

## Limits

- Headless Chrome on macOS, optional and outside the hosted gate; it proves the shipping CSS's
  computed direction and one-row geometry, not Hebrew text shaping or Electron.
- The geometry checks cover a one-row layout only; with several rows the packer may move a tile
  vertically or keep its position while the logical order changes, so rightmost is only asserted in
  the one-row fixture.

---

# Integration receipt: Home RTL, 1eebaf69..0ab3c89e onto 864f71d0 (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-f5b0bd06-f8874266ebfa5d01`, branch `t3/integrate-home-rtl`
- Base: `864f71d0`; source range `1eebaf69..0ab3c89e` (`4cf59973`, `851140fb`, `0ab3c89e`); the merge base of the two is `1eebaf69`
- Scope: `shared/ui-device-parts.js`, both tiles fixtures, `docs/tests.md`, this receipt. No device/input, contact, signing, stash, push, delegation or heavy build.

## What was integrated

The product and test files are the source's bytes: after applying the range's diff to
`shared/ui-device-parts.js`, `shared/test/device-tiles-keyboard.html` and
`shared/test/device-tiles-keyboard.js`, `git diff 0ab3c89e --` those three is empty. None of them
changed between `1eebaf69` and `864f71d0`.

`docs/tests.md`: only the two Mac Home tiles rows were replaced with the source's final text (the
RTL rules and the one-row limit). Every intervening row is kept, including the Mac proximity lock
row added after them on the base; the change against the base is the same two lines as the
source's.

`receipt.md`: the source range's three sections (Home RTL fix, reviewer round, R3) were appended
once; nothing existing was replaced.

## Verification (exit read from the log)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Node suite | `node shared/test/device-tiles-keyboard.js` | 0 (`keyboard reorder, removal, focus retention and RTL direction passed`) |
| Browser fixture (optional) | headless Chrome `--dump-dom` over `python3 -m http.server`, `shared/test/device-tiles-keyboard.html` | 0 (`PASS — 12 passed, 0 failed, 0 skipped`) |
| Related suites | `device-overview-top.js`, `profile-apps-visibility.js`, `phone-apps-ui.test.js`, `i18n-mac-features.js` | 0 each |
| Code/test content | `git diff 0ab3c89e --` the three product and test files | empty |

## Limits

- The Node fixture is a synthetic DOM in a `vm`: no real browser focus, layout or font.
- The browser fixture is headless Chrome on macOS, optional and outside the hosted gate; it proves
  the shipping CSS's computed direction and one-row geometry, not Hebrew text shaping or Electron.
- Nothing is pushed; no device, screen input, contact, signature or heavy build was involved.

---

# Receipt: German Files layout at 760 px, Direct and Multi-device

- Worktree: this T3 worktree of the TwinDesk fork.
- Files: `mac/dev/files-layout-check.js`, `mac/dev/files-rendered.html`, `docs/tests.md`, this receipt. No runtime file changed.
- Direction: fixture-only evidence. No push, no device or screen input, no contacts, no signing, no stash, no delegation, no heavy build.

## What changed

- The check now runs English at 760 and 1200 px as before, and German at 760 px in both Direct and Multi-device. The German page is the same fixture with `?language=de`; the page's own `shared/lang/pick.js` loads the real `shared/lang/de.js`, and `mac/i18n.js` applies it, so the measured text is the shipping catalog, not a copy.
- Control expectations are keyed by the English source string (`Choose…`, `Share a folder`, `Show`, `Pause`, `Devices…`, `Stop sharing`). The fixture reports `I18n.t(key)` for each, and the check matches those rendered labels, so English and German assert the same controls without a second catalog in the check.
- The fixture finds the Network folders and Across devices cards, the Shared folders tab and the pausable row through `I18n.t(...)` or the row's `data-pause-batch`, not English literals.
- Each control's own label is measured (`scrollWidth - clientWidth`), and the page's controls, card titles, notes, hints, labels and row text are scanned in the open tab and then in every tab. An element counts only when its box really clips (`overflow` not `visible`), so text that merely paints outside is left to the geometric row checks.
- Each Chrome run uses its own profile directory. The Files page remembers its open tab in `localStorage`; with one shared profile the next width or language started on the tab the previous run left open, and four of the six runs measured hidden rows.

## Finding: no reproducible translation clipping

With the shipping stylesheets, German at 760 px passes in Direct and Multi-device: no target text or hint overflows, no text paints over a control, every expected control is visible and inside its row and card, no control label is cut, and the page-wide scan of every tab finds no clipped element. German is longer than English and still fits: the shared-folder hint wraps to 7 lines instead of 6, `Auswählen …` is 95.6 px instead of 74.6, `Freigabe beenden` is 123.9 px instead of 93.5.

## Exits (read from the logs)

Chrome: installed `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. No Node pin was needed; the check uses only built-in modules.

| Run | Command | Exit |
|---|---|---|
| Green, shipping CSS | `node mac/dev/files-layout-check.js` | 0 (`ok: ... English at 760 and 1200 px and German at 760 px ...`) |
| Green, `df500649` CSS in `$HOME/orca/tmp/files-css-df` | `FILES_CSS_DIRECT=... FILES_CSS_MESH=... node mac/dev/files-layout-check.js` | 0 |
| Red, `d1327193` CSS in `$HOME/orca/tmp/files-css` | `FILES_CSS_DIRECT=... FILES_CSS_MESH=... node mac/dev/files-layout-check.js` | 1 (`99 failure(s)`: 19 per Direct run, 14 per Multi-device run) |
| Syntax | `node --check mac/dev/files-layout-check.js` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

Under the old CSS, the German 760 px Direct run is the same failing rows as English with longer text: Network folder cut 1229 px and 141.6 over its controls (95.6 over `Auswählen …`, 38 over the switch); Recent 1333 and 74.4 over `Anzeigen`; Pause 759 and 56.2; shared folder 1294 and 205.1 (73.2 over `Geräte …`, 123.9 over `Freigabe beenden`); progress note 673 px outside its card. English at the same run: Network 1208 and 74.6 + 38; Recent 1311 and 52.9; Pause 759 and 56.2; shared 1267 and 76.4 + 93.5; note 673. Multi-device has 14 failures per run (Network folders is hidden there).

## Limits

One synthetic state, one width for German (760 px), and only the German catalog among the eight non-English ones. Chrome's macOS rendering and installed fonts decide the exact pixels, so the numbers are not portable. The page-wide scan covers controls, card titles, notes, hints, labels and row text, not every DOM node; the per-tab scan runs after the measured rows. No real file, folder, app or device is read. The check needs Chrome and is not in hosted CI.

## AGENTS.md

No change: no line became false. Its translation rule (English source is the key, render with `textContent`) and its test rules already cover this fixture, and `docs/tests.md` carries the coverage row.

---

# Receipt: German Files layout check proves German, round 1/3 (R2 HOLD)

- Worktree: this T3 worktree of the TwinDesk fork (`t3-9a602930-88343da847056c5f`).
- Branch: `t3/german-files-layout-check`, base `169c5970` (the German Files layout round).
- Files: `mac/dev/files-layout-check.js`, `docs/tests.md`, this receipt. No runtime file changed.
- Direction: fixture-only evidence. No push, no device or screen input, no contacts, no signing, no stash, no delegation, no heavy build.

## Finding (R2 HOLD)

The German run only asserted `I18n.locale === 'de'`. The page's `I18n.create('de')` keeps locale `de` even when `shared/lang/de.js` never loads, and every `t()` then falls back to English. So the run passed while measuring English text, and a missing catalog was invisible.

## What changed

- The check loads the shipping catalogs itself (`require` of `shared/lang/en.js` and `de.js`; a missing file is a named failure, exit 1) and requires each of the six control labels it asserts by name (`Choose…`, `Share a folder`, `Show`, `Pause`, `Devices…`, `Stop sharing`) to equal that catalog's text; every other string, such as `Clear`, is only scanned for a cut, not compared with the catalog. The page's labels are still produced by the fixture from `I18n.t(key)`, but they are now compared with an independent copy, not trusted.
- A translated sentinel is required in every German run: at least one measured control must render the catalog's German label where German differs from English. `Pause` is the same in both and cannot serve; `Show`/`Anzeigen`, `Devices…`/`Geräte …` and `Stop sharing`/`Freigabe beenden` are measured in Direct and Multi-device, and the Network folder controls add `Choose…`/`Auswählen …` and `Share a folder`/`Ordner freigeben` in Direct.
- Negative control: `FILES_LANG_OMIT=de` withholds the fixture's `pick.js` script for that language, which is what an absent `de.js` looks like (locale `de`, English text). The shipping page and fixture are untouched; only the check's generated copy for that run omits it.
- `docs/tests.md` and this receipt now name what is measured: the six control labels are compared with the catalog, and buttons and switches, tab buttons, card titles, notes, hints, page head, labels and row text are scanned for a cut. The native `<select>` in the outbox is not measured, neither its closed box's selected option nor its popup (both are drawn by Chrome), so no row claims "every control".

## Exits (read from the logs)

Chrome: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. Logs in `$HOME/orca/tmp/files-lang-*.log`.

| Run | Command | Exit |
|---|---|---|
| Green, shipping CSS | `node mac/dev/files-layout-check.js` | 0 (`ok: ... English at 760 and 1200 px and German at 760 px, in Direct and Multi-device`) |
| Negative control, catalog withheld | `FILES_LANG_OMIT=de node mac/dev/files-layout-check.js` | 1 (`12 failure(s)`) |
| Syntax | `node --check mac/dev/files-layout-check.js` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

The negative control's 12 failures: in both `de direct 760 px` and `de mesh 760 px`, the five labels `Choose…`, `Share a folder`, `Show`, `Devices…` and `Stop sharing` render English instead of the catalog's German, and each run reports `no measured control shows a translated German label, so English could pass as German`.

## Limits

One synthetic state, German only at 760 px, and only the German catalog among the eight non-English ones. Chrome's macOS rendering and installed fonts decide the pixels, so the numbers are not portable. The page-wide scan covers the selectors above, not every DOM node; the native outbox `<select>` is skipped, its closed box's selected option as well as its popup. The old-CSS (`d1327193`, 99 failures) and `df500649` (0) numbers in `docs/tests.md` are inherited from the previous round and were not rerun here; this round ran the green check and the negative control. No real file, folder, app or device is read. The check needs Chrome and is not in hosted CI.

## AGENTS.md

No change: no line became false. Its translation rule (English source is the key, render with `textContent`), its "read the exit code from the log" rule and its test rules already cover this check, and `docs/tests.md` carries the coverage row.

## R3 docs fix (2026-12-15)

- Finding: this receipt and `docs/tests.md` said every rendered label is compared with the catalog. The check compares only the six labels the fixture reports (`Choose…`, `Share a folder`, `Show`, `Pause`, `Devices…`, `Stop sharing`); every other string, such as `Clear` (`mac/ui-files.js:210`), is only scanned for a cut.
- The native `<select>` in the outbox stays unmeasured, now stated for its closed box's selected option as well as its popup: Chrome draws both.
- No code changed. Verified at `52659050` by reading `mac/dev/files-layout-check.js` (the `out.labels` comparison and the `out.scan` cut loop) and `mac/dev/files-rendered.html` (the six-key `labels` object and the `scanPage()` selectors, which include `.btn` but no `select`).
- Reachability after the docs edit: `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` exits 0.
- Left as is, since this fix changes no code: the check's own header comment (`mac/dev/files-layout-check.js:12`) still says "every rendered control label must equal its catalog text".

---

# Receipt: whole FilesView typecheck against the device SDK, body included

- Worktree: this T3 worktree of the TwinDesk fork (`t3-c4964ec5-1d2c014bc91238e8`), based at `55528218`.
- Files: `ios/test/run-files-transfer-typecheck.py`, `docs/tests.md`, this receipt. No product file changed, and no second runner was added.
- Direction: fixture-only evidence. No push, no device or screen input, no contacts, no signing, no stash, no delegation, no heavy build.

## What changed

- `ios/test/run-files-transfer-typecheck.py` now typechecks the complete production `FilesView` declaration (`struct FilesView: View` through its closing brace at column zero), body and transfer rows together, instead of only the transfer row helpers. It reads the current tree (`ROOT` from the script's own path); no revision is pinned.
- Extracted from the current tree: the whole `FilesView`, `Device` from `Proto.swift`, `PickedFile` from `HomeView.swift`, all of `Glass.swift`, all of `I18n.swift`, and `Files.Batch` from `Files.swift`.
- Minimal stand-ins, only the app objects the page reads: `Core` (`connected`, `state`, `files`, `host`, `fclip`), `Host` (a name), `Fclip` (an offer with files and names, and `save`), and `Files` (the production `Batch`, the batch list, `receivedDir`, `adopt`, `flushShares`, `cancel`).
- Row coverage is preserved: the six row declarations (`transfer`, `transferIcon`, `transferName`, `transferState`, `transferCancel`, `cancelLabels`) are still pinned by exact line inside the extracted declaration, so a renamed or deleted row fails with its own message.
- The typecheck is `xcrun --sdk iphoneos swiftc -typecheck -swift-version 5 -target arm64-apple-ios16.0` (iPhoneOS 27.2 SDK in this run). No link, no run, no device, simulator or signing.
- `docs/tests.md`: the run instruction and the coverage row now describe the whole-page typecheck and list `Proto.swift` and `HomeView.swift` as sources.

## Proof: a body-only type error the old runner misses

Disposable scratch (`~/orca/tmp/twindesk-files-typecheck-proof.U17TWD`): `git archive HEAD ios` into a fresh directory, then one FilesView body change, `PageScroll(title: tr("File Sharing"))` to `PageScroll(title: 42)`. The old runner is `git show HEAD:ios/test/run-files-transfer-typecheck.py`; the new one is this working tree's file. Both run in the same mutated tree.

| Run | Command | Exit |
|---|---|---|
| Old runner, mutated body | `python3 <scratch>/ios/test/run-old-typecheck.py` | 0 (`files-transfer-typecheck: the Files transfer rows typecheck against the iPhoneOS SwiftUI SDK`) |
| New runner, mutated body | `python3 <scratch>/ios/test/run-files-transfer-typecheck.py` | 1 (`files-view.swift:704:27: error: cannot convert value of type 'Int' to expected argument type 'String'`, in the assembled harness) |

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| Recording-stub fixture | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`) |
| Whole-view typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 (`files-view-typecheck: the whole FilesView, body and transfer rows, typechecks against the iPhoneOS SwiftUI SDK`) |
| Runner syntax | `python3 -m py_compile ios/test/run-files-transfer-typecheck.py` | 0 |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Limits

- The typecheck proves compilation for the iPhoneOS SDK at arm64 and iOS 16 in Swift 5 language mode; it proves nothing about layout, rendering, VoiceOver, a device or a Split View resize.
- It compiles all of `Glass.swift` and `I18n.swift` beside the page, so a break in an unrelated view there also fails this fixture. That is intended: the page uses those production helpers and none of them is stubbed.
- The app-object stand-ins have only the members the page reads, so a new page read needs a stub member added.
- The exact SDK and Swift versions are the installed ones (iPhoneOS 27.2, Swift 6.4.2 in Swift 5 language mode), so compiler messages can differ across toolchains.
- Offline and outside hosted CI; it needs macOS with Xcode.

## AGENTS.md

No change: no line became false. The runner keeps the repository's extraction style, reads the exit code from the log, and `docs/tests.md` carries the coverage row.

---

# Receipt: Activity repaint benchmark in a real browser DOM

- Branch: `t3/activity-performance-benchmark` (from fork main `302e4a92`)
- Files: `mac/bench/activity-repaint.html` (new), `mac/bench/activity-repaint-bench.js` (new), `docs/tests.md` (one benchmark command, one row extended), this receipt. No product code.
- head: this commit (the benchmark, the docs row and the receipt are one commit)

## Why

The existing benchmark (`mac/bench/notif-history-bench.js`) runs the renderer in a `vm` over a fake DOM with 300 notifications, six times the Mac's cap, and its stub models no focus: it can count rebuilds, but it cannot show that the focused Copy button and the state a click left on it survive the 15 s repaint. This adds the real browser check at the real size, and it can run another revision of the page from scratch, so shipping and pre-optimization are compared with one harness.

## What it is

`mac/bench/activity-repaint.html` loads the real `shared/timeline.js` and `shared/ui-timeline.js` (or `?timeline=<file URL>`) with a stand-in UI kit over the real DOM. Its synthetic state is 50 notifications (the Mac's cap, `mac/notifs.js`), 180 clipboard rows, 80 files and 40 calls: 350 items, all shown under the 400 cap. It renders once, focuses a notification row's Copy button and leaves `Copied` on it, then pushes a fresh `structuredClone` of the state 900 times (`?pushes=`) with `Date.now` advancing 100 ms per push, so six 15 s buckets pass. It counts `replaceChildren` calls on `.tl-list` (list rebuilds), their rows, and the elements the kit created, then reports whether the row node, the button, focus and the label survived, whether the time text aged, and what Copy reads.

`mac/bench/activity-repaint-bench.js` is the runner. It finds Chrome (`CHROME` overrides), runs the page with `--dump-dom`, reads `#bench-result`, prints the counts and asserts: 50 notifications, 350 shown, at least one bucket crossed, zero rebuilds and rows, the row and button kept, focus kept, the label kept, the time aged, and Copy equal to the row's current text. With `TIMELINE` it checks the other revision the same way; a pre-optimization page is expected to fail. Exit 0 pass, 1 a failure or page error, 2 no Chrome.

## Counts (deterministic; two runs of each were identical)

Command: `node mac/bench/activity-repaint-bench.js`, pinned Node 22.24.0.

| Renderer | list rebuilds | rows rebuilt | nodes created | row kept | focus kept | label kept | time aged |
|---|---|---|---|---|---|---|---|
| shipping `shared/ui-timeline.js` | 0 | 0 | 0 | yes | yes | yes | yes |
| pre-optimization `f428c5a3^` (scratch `~/orca/tmp/activity-bench/ui-timeline-preopt.js`) | 6 | 2,100 | 16,500 | NO | NO | NO | NO |

The pre-optimization copy is `git show f428c5a3^:shared/ui-timeline.js` (219 lines) in scratch; nothing in the repository was reverted. Its 6 rebuilds are one per 15 s bucket, 350 rows each: exactly the pushes the shipping page ages in place. The shipping Copy after the ticks reads `Messages title 0\nA notification body ... #0`, its own row's current text.

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| Shipping | `node mac/bench/activity-repaint-bench.js` | 0 (`ok: time-only ticks rebuilt nothing and kept the row, its focus and its Copy state`) |
| Pre-optimization comparison | `TIMELINE=~/orca/tmp/activity-bench/ui-timeline-preopt.js node mac/bench/activity-repaint-bench.js` | 1 (8 failures: 6 list rebuilds, 2,100 rows, the row node, the Copy button, focus, the label, the time, and Copy read `""`) |
| Push-count override | `PUSHES=300 node mac/bench/activity-repaint-bench.js` | 0 (2 buckets crossed) |
| No Chrome | `CHROME=/nonexistent/chrome node mac/bench/activity-repaint-bench.js` | 2 (`skip: no Chrome ... Nothing ran.`) |
| Activity renderer fixture | `node shared/test/timeline.js` | 0 |
| Syntax | `node --check mac/bench/activity-repaint-bench.js` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Limits

- The UI kit is a stand-in: real DOM elements, but not the full Mac window, its stylesheets or Electron. Focus is the browser's real `document.activeElement`; layout, scrolling and paint cost are not measured.
- There is no timing threshold and no ms is compared; only the DOM counts and the focus/Copy state are evidence.
- The state is synthetic and already in memory; no real notification, clipboard, device, input or network is touched.
- Chrome is used as installed (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`); with none found the runner skips with exit 2.
- No product edit, no CI glob change, no push, no signing, no heavy build.

---

# Receipt R2: Activity repaint benchmark measures the live row and labels its counter

- Worktree: this one (`t3-30a2d441-5a4bdb1750f96180`), branch `t3/activity-performance-benchmark`, on `83a39123`.
- Files: `mac/bench/activity-repaint.html`, `mac/bench/activity-repaint-bench.js`, `docs/tests.md` (the run line and the coverage row), this receipt. No product code.
- Direction: fix the R2 HOLD only. No push, no device, no input, no signing, no stash, no heavy build.

## R2 HOLD and what was wrong

1. **Detached row read.** The page captured the notification row's time span and Copy button at the first paint. A rebuild detaches them. On the pre-optimization renderer the live row read ` · ago 85` (the last 15 s bucket boundary) while the benchmark read the detached node's frozen ` · ago 4`; `timeAdvanced` was therefore a false reading about an old paint. `sameButton` was false, so the Copy click was skipped: `copyText: ""` was **absence, not a wrong copy**.
2. **Counter label.** It was printed as "DOM nodes created" but incremented only in `UI.el`. `UI.icon` makes SVG elements, `UI.button` makes buttons, and text is set with `textContent`. It is UI.el calls, nothing more.

## Fix

- After the pushes, time and Copy are read from the **live** notification row, looked up again in `.tl-list` (same `.tl-kind.notif` selector). `timeAfter` is its time text; the Copy button in that row is clicked and its text recorded.
- If the live row or its Copy button is absent, `timeAfter`/`copyText` are `null` and the runner reports **UNMEASURED**, then fails with that message, rather than reading a detached node.
- `expectedCopy` is the `copyText` of the first notification in the page's own `TDTimeline.build` + `filter` order, not a hard-coded `state.notifs.history[0]`.
- Identity and focus failures stay: `sameRow`, `sameButton`, `focusKept`, `copyLabelKept` are still asserted and reported.
- The counter is `elCalls` everywhere (page, JSON, runner, docs row, this receipt), and the exclusions are stated in each place: no SVG icons, no buttons, no text nodes.

## Counts after the fix (deterministic; two runs of each were byte-identical)

`node mac/bench/activity-repaint-bench.js`, pinned Node 22.24.0.

| Renderer | list rebuilds | rows rebuilt | UI.el elements | row kept | button kept | focus kept | label kept | live time | live Copy |
|---|---|---|---|---|---|---|---|---|---|
| shipping `shared/ui-timeline.js` | 0 | 0 | 0 | yes | yes | yes | yes | aged (` · ago 4` -> ` · ago 85`) | matches its item |
| pre-optimization `f428c5a3^` (scratch `~/orca/tmp/activity-bench/ui-timeline-preopt.js`) | 6 | 2,100 | 16,500 | NO | NO | NO | NO | aged (` · ago 4` -> ` · ago 85`) | matches its item |

The pre-optimization red now has 6 failures, all real: 6 rebuilds, 2,100 rows, the row node, the Copy button, focus, and the label. Its live row ages and its live Copy is current, so those two are no longer falsely counted as failures.

## Exits (read from the logs, `~/orca/tmp/activity-r2-logs`)

| Check | Command | Exit |
|---|---|---|
| Shipping | `node mac/bench/activity-repaint-bench.js` (twice) | 0 each, identical output |
| Pre-optimization comparison | `TIMELINE=~/orca/tmp/activity-bench/ui-timeline-preopt.js node mac/bench/activity-repaint-bench.js` (twice) | 1 each, identical output (6 failures) |
| Push-count override | `PUSHES=300 node mac/bench/activity-repaint-bench.js` | 0 (2 buckets crossed) |
| No Chrome | `CHROME=/nonexistent/chrome node mac/bench/activity-repaint-bench.js` | 2 (`skip: no Chrome ... Nothing ran.`) |
| TIMELINE missing | `TIMELINE=/nonexistent/timeline.js node mac/bench/activity-repaint-bench.js` | 1 (`TIMELINE points at nothing: ...`) |
| Activity renderer fixture | `node shared/test/timeline.js` | 0 |
| Syntax | `node --check mac/bench/activity-repaint-bench.js` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Corrections to the receipt above (`83a39123`)

- "nodes created" means **UI.el elements only** (0 shipping, 16,500 pre-optimization), not all DOM nodes.
- The pre-optimization "time aged: NO" and "Copy read `""`" rows were the detached node and the skipped click, not the live row's behavior. The live row ages and its Copy works; the real regressions are the rebuilds, the rows and the identity/focus/label losses.
- The shipping row's counts stand.

## Limits

- The same limits as the benchmark receipt: a stand-in UI kit, no Electron, stylesheets, layout or paint cost, synthetic in-memory state, and no timing threshold.
- `timeAfter` is the time at the last 15 s bucket boundary, not the final clock: the renderer rewrites times only when the bucket moves, so `85` after 900 pushes is expected rather than `94`.
- One notification row is checked for time and Copy; the other rows are covered only by the rebuild and row counts.
- `expectedCopy` comes from the page's own `TDTimeline` over the same state: it shows the button is bound to its current item, not that the item text is independently correct.
- Chrome as installed. No device, input, contacts, signing, stash, push, delegation or heavy build.

---

# Receipt R3: the Activity benchmark asserts the exact advanced time, not just a different string

- Worktree: this one (`t3-30a2d441-5a4bdb1750f96180`), branch `t3/activity-performance-benchmark`, on `f6c316db`.
- Files: `mac/bench/activity-repaint.html`, `mac/bench/activity-repaint-bench.js`, `docs/tests.md` (the run line and the coverage row), this receipt. No runtime code.
- Direction: fix the R3 finding only. No device, input, contacts, signing, stash, push, delegation or heavy build.

## R3 finding and what was wrong

`timeAdvanced` was `timeAfter != null && timeAfter !== timeBefore`. Any different string passed, so a live row whose time span was removed, emptied, or left holding only the app label (` · Messages`) counted as aged. It compared two strings, not the clock.

## Fix

- The page parses the renderer's own shape, ` · ago <seconds>`, with `^ · ago (\d+)$`; anything else is `null`, never a time. It reports `timeBeforeSeconds`, `timeAfterSeconds` and `timeExpected`.
- `timeExpected` comes from the controlled clock: times are rewritten only when the 15 s bucket moves, so the expected reading is the live item's age at the last bucket boundary (`floor(clock.now / 15000) * 15000`), not at the final clock.
- `timeAdvanced` is true only when both readings parse, the after reading equals `timeExpected`, and it is greater than the before reading. The runner fails separately for: no time element, a first or after reading that is not seconds, an unknown expected value, a wrong number, and no advance.
- `docs/tests.md` now says the time must be the exact seconds at the last bucket boundary, so an empty span or an app label fails.

## Evidence (controlled clock: 900 pushes at 10/s, 6 buckets, ` · ago 4` -> ` · ago 85` expected)

| Renderer | Exit | Live time reading | Reason |
|---|---|---|---|
| shipping `shared/ui-timeline.js` (twice) | 0, 0 | ` · ago 4` -> ` · ago 85` (4 -> 85, expected 85) | identical output |
| shipping, `PUSHES=300` | 0 | ` · ago 4` -> ` · ago 25` (4 -> 25, expected 25) | 2 buckets |
| pre-optimization `cb8ba73e` (`f428c5a3^`) | 1 | ` · ago 4` -> ` · ago 85` | 6 failures: 6 rebuilds, 2100 rows, row, button, focus, label (R2's negative evidence reproduced) |
| `a6d3dfde` | 0 | ` · ago 4` -> ` · ago 85` | retains rows |
| mutant: time span removed on repaint | 1 | ` · ago 4` -> ` · Messages` | not seconds |
| mutant: time span emptied on repaint | 1 | ` · ago 4` -> `""` | not seconds |
| mutant: time span set to ` · Messages` | 1 | ` · ago 4` -> ` · Messages` | not seconds |
| mutant: time frozen at a wrong number | 1 | ` · ago 4` -> ` · ago 84` | 84s, expected 85s |

The four mutants all satisfy the old `timeAfter !== timeBefore` check, so they are exactly the false passes R3 named; the new check rejects each. `a6d3dfde` is **not** an old renderer: it is a later commit on `t3/activity-stale-copy`, not an ancestor of this HEAD, and it passes. The old negative evidence is the `cb8ba73e` run above, which matches R2's 6 failures exactly. Scratch copies and logs: `~/orca/tmp/activity-r3`.

## Exits (read from the logs, `~/orca/tmp/activity-r3/logs`)

| Check | Command | Exit |
|---|---|---|
| Shipping (twice) | `node mac/bench/activity-repaint-bench.js` | 0 each, byte-identical |
| Push-count override | `PUSHES=300 node mac/bench/activity-repaint-bench.js` | 0 |
| Pre-optimization | `TIMELINE=.../ui-timeline-preopt.js node mac/bench/activity-repaint-bench.js` | 1 (6 failures) |
| `a6d3dfde` renderer | `TIMELINE=.../ui-timeline-a6d3dfde.js node mac/bench/activity-repaint-bench.js` | 0 |
| Mutants removed / empty / label / wrong | `TIMELINE=... node mac/bench/activity-repaint-bench.js` | 1 each |
| Activity renderer fixture | `node shared/test/timeline.js` | 0 |
| Syntax | `node --check mac/bench/activity-repaint-bench.js` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`27 files, 27 reachable, 0 not`) |

## Limits

- Node here is 26.15.0, not the pinned 22.24.0 of R2; the counts and readings are deterministic and two runs were identical, but the runtime version differs.
- The time shape checked is the one this page's `UI.ago` stand-in produces; a changed renderer time format would read as not-a-time, which is a deliberate strictness, not a claim about another format.
- The stand-in UI kit, synthetic in-memory state, one notification row for time and Copy, and no timing threshold are the same limits as R2.
- Chrome as installed. No device, input, contacts, signing, stash, push, delegation or heavy build.

---

# Receipt: Activity repaint benchmark integrated on the fork head

- Base: fork head `864f71d0`; cherry-picked `83a39123`, `f6c316db`, `08644279` from `302e4a92..08644279`.
- Files: `mac/bench/activity-repaint.html` and `mac/bench/activity-repaint-bench.js` (new, as in the last source commit), `docs/tests.md` (the benchmark run line, one row extended), this receipt with the source receipts above kept. No product code.
- Conflicts: `docs/tests.md` kept the fork's product description of the same-bucket repaint (the +1 ms repeat and the visible edit that rebuilds inside one bucket) and took the branch's benchmark notes; `receipt.md` kept the fork's existing receipts and appended the branch's.

## Exits (read from the logs, `~/orca/tmp/activity-integrate/logs`)

| Check | Command | Exit |
|---|---|---|
| Shipping renderer | `node mac/bench/activity-repaint-bench.js` | 0 (`ok`, 0 rebuilds, 0 UI.el elements, row/button/focus/label kept, ` · ago 4` -> ` · ago 85`, expected 85, Copy matches its item) |
| Old renderer `f428c5a3^` (scratch `ui-timeline-preopt.js`, `git show f428c5a3^:shared/ui-timeline.js`) | `TIMELINE=.../ui-timeline-preopt.js node mac/bench/activity-repaint-bench.js` | 1 (6 failures: 6 rebuilds, 2100 rows, row, button, focus, label; its live row still ages to 85 and copies its item) |
| Push-count override | `PUSHES=300 node mac/bench/activity-repaint-bench.js` | 0 (2 buckets, ` · ago 4` -> ` · ago 25`, expected 25) |
| No Chrome | `CHROME=/nonexistent/chrome node mac/bench/activity-repaint-bench.js` | 2 (`skip: no Chrome ... Nothing ran.`) |
| Activity renderer fixture | `node shared/test/timeline.js` | 0 |
| Syntax | `node --check mac/bench/activity-repaint-bench.js` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Limits

- Node here is 26.15.0, not the pinned 22.24.0 (`.node-version`); the counts were deterministic and matched the source receipts', but the runtime differs.
- The stand-in UI kit, synthetic in-memory state, one notification row for time and Copy, and the absence of a timing threshold are the same limits as the source receipts.
- Chrome as installed. No device, input, contacts, signing, stash, push, delegation or heavy build.

---

# Receipt: the Activity benchmark sees `replaceChild` rebuilds

- Worktree: this one (`t3-fadbcfa1-3a9ac35ca494ae46`), branch `t3/activity-chrome-benchmark`, on `70f1fc13`.
- Files: `mac/bench/activity-repaint.html`, `mac/bench/activity-repaint-bench.js`, `docs/tests.md`, this receipt. No runtime code, device, input, contacts, signing, stash, push, delegation or heavy build.

## Why

HOLD: the benchmark counted rebuilds by wrapping `list.replaceChildren`. The Activity renderer also rebuilds a row with `list.replaceChild` (`shared/ui-timeline.js` `sync`), and can swap an element inside a row, so those rebuilds were invisible and the run stayed green.

## What changed

- The wrapper is gone. After the first paint and the row/focus setup, the page attaches a `MutationObserver` to `.tl-list` with `{ childList: true, subtree: true }`; after each push it drains with `takeRecords()` and disconnects before the live Copy click.
- Per push: `rebuilds` counts a push that changed the list's own children; `rowsRebuilt` counts element nodes added directly to the list; `elementsAdded`/`elementsRemoved` count element nodes added or removed anywhere in the subtree. Text nodes are ignored, so a time-only tick counts no element change.
- If the 15 s bucket moved and no record came back, `missingRecords` increments: a detached observer cannot pass as zero.
- The runner fails on any rebuild, row, element or missing-record count, and keeps the exact-seconds time and Copy assertions.

## Evidence (Chrome as installed, Node 26.15.0)

| Renderer | Pushes | Exit | Report | Reason |
|---|---|---|---|---|
| shipping `shared/ui-timeline.js` | 900 | 0 | 0 rebuilds, 0 rows, 0/0 elements, 6 buckets crossed | green |
| clipboard rows rebuilt with `list.replaceChild` on a bucket change (scratch) | 300 | 1 | 2 rebuilds, **360 rows**, 360/360 elements | 180 clipboard rows × 2 buckets = 360 |
| time span swapped with `cloneNode` (scratch) | 900 | 1 | 0 rebuilds, 2100/2100 elements | subtree element swap |
| time span swapped for a new element (scratch) | 900 | 1 | 0 rebuilds, 2100/2100 elements | subtree element swap |
| pre-optimization `f428c5a3^` | 900 | 1 | 6 rebuilds, 2100 rows, 2100/2100 elements, row/button/focus/label lost | rebuilds every bucket |

Only three scratch mutants (clipboard `replaceChild`, `cloneNode` swap, inside-row swap) bypassed the old wrapper and were green under it: none of them calls `replaceChildren`. The pre-optimization renderer does call `replaceChildren`, so it already failed under the old wrapper and is not one of those three. The 360 is the row and element count at 300 pushes (2 buckets, 180 clipboard rows).

## Exits (read from the logs, `~/orca/tmp/activity-mo/logs`)

| Check | Command | Exit |
|---|---|---|
| Shipping | `node mac/bench/activity-repaint-bench.js` | 0 |
| Clipboard `replaceChild` mutant | `PUSHES=300 TIMELINE=.../ui-timeline-clip-replacechild.js node mac/bench/activity-repaint-bench.js` | 1 |
| `cloneNode` mutant | `TIMELINE=.../ui-timeline-clonenode.js node mac/bench/activity-repaint-bench.js` | 1 |
| Inside-row swap mutant | `TIMELINE=.../ui-timeline-inner-swap.js node mac/bench/activity-repaint-bench.js` | 1 |
| Pre-optimization | `TIMELINE=.../ui-timeline-preopt.js node mac/bench/activity-repaint-bench.js` | 1 |

## Limits

- Node here is 26.15.0, not the pinned 22.24.0 (`.node-version`); the bench has no npm dependency and the counts were deterministic.
- The mutants are scratch copies in `~/orca/tmp/activity-mo`. The observer counts elements only, so a change that keeps the same element and rewrites its text is deliberately not a rebuild.
- Chrome as installed. No device, input, contacts, signing, stash, push, delegation or heavy build.

## Rerun on integration (`55528218`)

The saved source logs carried no exit marker, so the shipping run and the clipboard `replaceChild` negative were repeated on this integration. Chrome as installed, Node v26.15.0, scratch from `~/orca/tmp/activity-mo`, logs in `~/orca/tmp/activity-mo/logs` (`subq-shipping.log`, `subq-push300-clip-replacechild.log`).

| Check | Command | Exit |
|---|---|---|
| Shipping | `node mac/bench/activity-repaint-bench.js` | 0 (`ok`; 0 rebuilds, 0 rows, 0/0 elements, 0 UI.el, 6 buckets, ` · ago 4` -> ` · ago 85`, expected 85, Copy matches its item) |
| Negative: clipboard rows rebuilt with `list.replaceChild` | `PUSHES=300 TIMELINE=~/orca/tmp/activity-mo/ui-timeline-clip-replacechild.js node mac/bench/activity-repaint-bench.js` | 1 (2 rebuilds, 360 rows, 360/360 elements, 2700 UI.el, 2 buckets; 4 failures) |

Limits: the rerun covers only these two runs; the other mutants and the pre-optimization comparison were not repeated. Node is 26.15.0, not the pinned 22.24.0. The counts are deterministic DOM counts, with no timing threshold. The stand-in UI kit, synthetic in-memory state, one notification row for time and Copy, and Chrome as installed are the same limits as the source receipt. No device, input, contacts, signing, stash, push, delegation or heavy build.

---

# Receipt: Activity in-place sync compares row fields directly

- Worktree: `~/.t3/worktrees/twindesk/t3-29d3a7d3-7e531234fb997e17`, branch `t3/activity-push-cpu`
- Base: `e6101e6c` (fork main head)
- Files: `shared/ui-timeline.js`, this receipt. No test, doc or benchmark file changed.
- Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin).
- No device, screen input, real data, signing, stash, push, delegation or heavy build.

## Why

`e1997edb` measured `a6d3dfde`'s in-place Activity sync at about +20% CPU per unchanged push
over the same-bucket early return it replaced. That CPU figure is process CPU over the whole
push loop, and the loop makes a fresh `structuredClone` of the state before every push; only
wall time wraps the render call. Its per-round ranges are noisy and overlap, so it records no
guaranteed saving, and it does not attribute CPU to the renderer alone: the key arrays, the
`.every` closure and the full `Object.assign` copy are renderer work, but the number cannot be
split between them and the clone. The current `shared/ui-timeline.js` is that sync code.

## What changed

`shared/ui-timeline.js` `sync()` only, no behavior change:

- `sameKey` compares the eight described fields (id, kind, title, literal, extra, detail,
  canCopy, canReveal) directly. It no longer builds two 8-element arrays per row or an
  `.every` closure, and `describeKey` is gone.
- On an equal key every described field is already equal, so the branch sets only
  `d.it = n.it`. The row's descriptor object is the one its Copy/Show buttons close over, so
  Copy still reads the current item, including a suffix past the 400-char preview. `timeEl`
  is untouched and `setTime(d)` still runs only when the clock bucket moved.
- A row whose visible fields or actions differ still takes `replaceChild(rowOf(n), ...)`,
  exactly as before; aged time and visible edits are unchanged, and an equal-key row is never
  rebuilt, so the sync itself removes no node that could hold focus. Whether focus actually
  stays is not asserted by a test (see Limits).

## Measured

The `e1997edb` comparison bench is not in this tree (`e1997edb` is not an ancestor of
`e6101e6c`), so it ran from scratch without touching the repo benchmark:
`git show e1997edb:mac/bench/notif-history-bench.js` into
`~/orca/tmp/activity-push-opt/bench/`, with the repo's `shared/timeline.js` (byte-identical
to `e1997edb`'s). `BENCH_UI` interleaved the pre-change file
(`~/orca/tmp/activity-push-opt/before-ui-timeline.js`) with the edited one; 50 notifications,
350 items, 350 shown, `BENCH_REPS=15`.

Primary, `node ~/orca/tmp/activity-push-opt/bench/mac/bench/notif-history-bench.js 1 300` (300 unchanged pushes):

| Clock | Before CPU | After CPU | Change |
|---|---|---|---|
| advancing | 413.5 ms | 380.7 ms | −7.9% |
| frozen | 410.0 ms | 383.0 ms | −6.6% |

Reproducibility, `10 30`:

| Clock | Before CPU | After CPU | Change |
|---|---|---|---|
| advancing | 382.4 ms | 373.1 ms | −2.4% |
| frozen | 431.9 ms | 375.5 ms | −13.1% |

All four comparisons have a lower after median, but the per-round CPU ranges overlap in every
one (primary advancing 396.3–460.4 vs 356.9–435.8; frozen 375.9–460.9 vs 354.5–422.1.
Reproducibility advancing 355.2–410.3 vs 346.9–426.9; frozen 370.0–455.1 vs 339.0–404.1, from
the saved logs below). That is lower medians on a loaded machine, not a guaranteed saving.
CPU is process-wide and includes the per-push `structuredClone`; wall time is render-only
(the bench times just `render(push)`) and is context only, with heavily overlapping ranges
too. Every variant reported 0 list rebuilds, 0 rows rebuilt and 0 nodes created after the
first paint in both modes.

## Exits

Observed in R2 on 2026-12-15, exit read from the command, log
`~/orca/tmp/activity-push-opt/r2-exits.log`:

| Check | Command | Exit |
|---|---|---|
| Syntax | `node --check shared/ui-timeline.js` | 0 |
| Activity renderer | `node shared/test/timeline.js` | 0 |
| Mac feature wiring | `node shared/test/i18n-mac-features.js` | 0 |
| Actual pages | `node shared/test/kinds-mac-window.js` | 0 (skips: no Electron) |
| File shelf receipts | `node mac/test/file-shelf-receipts.js` | 0 (6 pass) |
| Repo bench default | `node mac/bench/notif-history-bench.js 2 1` | 0 |
| Short comparison re-run | the scratch bench, `1 5`, `BENCH_REPS=1`, both variants | 0 |

Saved markers, not observed exits: the two full comparison rows below come from the R1 logs
`~/orca/tmp/activity-push-opt/bench-primary.log` and `bench-repro.log`, which hold the
benchmark output only and no exit line. Their numbers above are read from those logs; the exit
0 was reported by the run that wrote them, and is not verifiable from the logs now.

| Check | Command | Exit |
|---|---|---|
| Primary comparison | the scratch bench, `1 300`, `BENCH_REPS=15` | marker only: output saved, no exit line in the log |
| Reproducibility | the scratch bench, `10 30`, `BENCH_REPS=15` | marker only: output saved, no exit line in the log |

`docs/tests.md` needed no change: the Activity repaint row's claims (row identity, Copy
freshness, visible edits, search) still hold, and the edit changes neither what is tested nor
the benchmark's role.

## Limits

- Synthetic DOM in Node, not Electron or a device; CPU is process-wide and includes GC and
  background compilation.
- Only unchanged pushes are timed. Visible edits and stale-Copy suffixes are covered
  behaviorally by `shared/test/timeline.js`; actual focus is not. The fixture keeps the same
  button node and its `Copied` text, which is button identity and action state, and its fake
  DOM's `focus()` is a no-op with no active-element assertion. Focus is neither tested nor
  measured here.

---

# Receipt: inputlane stranger-packet timing isolation (round 1/3)

- Worktree: `.t3/worktrees/twindesk/t3-5672221f-3f0bab34d0668f81`
- Branch: `t3/inputlane-timing-isolation`, base `8d2c22d1`
- Files: `shared/test/inputlane.js`, this receipt. Test-only: no runtime, packet type, protocol or authentication change. No push, device, input, signing, contacts or build.
- Head: this commit (the receipt is committed with it).

## Finding

`shared/test/inputlane.js:225` (`a stranger's packet`) is intermittent: `moves.length` is 5 against the 4 sampled just before. The preceding scenario drives 50 moves with the lane active, and `_pingLoop` resends the latest MOVE totals with every ping (250 ms while active) for `RESEND_FOR_MS` (3 s); a tail resend may also still be on its way. Those are expected loopback copies, but the test sampled `n` between them and then counted the next one as the stranger's.

## Evidence (base `8d2c22d1`, disposable instrumented copy, not committed)

The harness logs each move's arrival relative to the `n` sample, neutralizes the separate `:210` assertion (logging any mismatch), and aligns the 30 ms stranger wait with the next expected ping. It reproduced the `:225` failure in 2 of 3 runs:

| Run | Moves relative to the `n` sample | Result |
|---|---|---|
| 1 | `1@-502ms 50@-500ms 50@-491ms 50@-475ms 50@-251ms 50@1ms` | 1: `a stranger's packet`, actual 6 expected 5 |
| 2 | `1@-502ms 50@-500ms 50@-490ms 50@-476ms 50@-252ms 50@1ms` | 1: same |
| 3 | (no copy inside the wait) | 0 |

The `50@1ms` copy is a ping resend of the last totals. The stranger's packet is sealed with a zero key and is rejected in `open()`, so it cannot emit a move.

## Fix

`shared/test/inputlane.js` only: before sampling `n`, wait for one expected MOVE copy (`await until(() => moves.length > beforeStranger)`). After it, the next ping is a full interval away (250 ms while active), far longer than the 30 ms wait. Every existing assertion is kept; no runtime code changed.

## Exits (read from the logs)

| Tree | Check | Exit |
|---|---|---|
| base `8d2c22d1` | `node shared/test/inputlane.js` x60 | 56 x 0; 4 x 1 (3 x `:210 two tail resends`, 1 x `:225 a stranger's packet`, actual 5 expected 4) |
| base, aligned harness | `node shared/test/.tmp-inputlane-timing.js` x3 | 2 x 1 at `:225`, 1 x 0 |
| fixed | `node shared/test/inputlane.js` | 0 (`inputlane: ok`) |
| fixed | `node shared/test/inputlane.js` x100 | 88 x 0; 12 x 1, none at `:225` (10 x `:210 two tail resends`, 2 x `:196 rtt`) |
| fixed, aligned harness | `node shared/test/.tmp-inputlane-fixed.js` x5 | 5 x 0 |

The aligned harnesses are disposable copies with logging and alignment; they are not committed.

## Limits

- The `:225` interference is isolated, but this suite has other timing-sensitive assertions under load: `:210` (two tail resends, itself inflated by a ping copy in some runs) and `:196` (rtt < 50 ms). They failed before this change and still do; they are outside this task's `:225` scope and were not changed.
- The wait costs at most one ping interval (~250 ms) per run.
- Repro is probabilistic without the alignment (1 in 60 here); the alignment is what makes the negative exit repeatable.
- No device or input was touched, and nothing is pushed.
- `docs/tests.md` has no input-lane row and `docs/protocol.md` only lists the suite, so no doc line became false; no docs change.

---

# Receipt: inputlane stranger-packet check before any send (round 2/3)

- Worktree: `.t3/worktrees/twindesk/t3-5672221f-3f0bab34d0668f81`
- Branch: `t3/inputlane-timing-isolation`, base `c326583c` (round 1/3 head)
- Files: `shared/test/inputlane.js`, this receipt. Test-only: no runtime, packet type, protocol or authentication change. No push, device, input, signing, contacts or build.
- Head: this commit (the receipt is committed with it).

## Finding (round 1's wait can still fail)

Round 1 waited for one expected MOVE copy before sampling `n`, assuming the next ping is a whole interval (250 ms) away. A blocked event loop breaks that: an overdue ping timer fires as soon as the loop resumes, and `_pingLoop` resends the latest totals at once. Astra's HOLD: a 235 ms block after move 5 delivers a valid resend 1 ms after resume, inside the 30 ms stranger wait, so the stranger assertion fails 6 vs 5. 235 + 30 > 250, so after such a block the next ping is always inside the wait.

## Fix

`shared/test/inputlane.js` only: the stranger check (the same assertion, `a stranger's packet`) now runs right after the `h.on` listeners, before `g.active(true)` and before the first `sendMove`; `mt2` is reset just before it, and the 50-move loop starts from it as before. The lane is up but has no move and no tail, so a ping resend sends nothing: no legitimate packet can be counted as the stranger's, blocked loop or not. Round 1's wait and comment are removed. Every original assertion is kept.

## Evidence (synthetic timing, 235 ms block)

Disposable instrumented copies in `~/orca/tmp/t3-inputlane-r2` (not committed): the round-1 ordering with the block after its wait, and this ordering with the same block before the stranger send; the tail-resend assertion is neutralized and logged in both.

| Copy | Runs | Exit | Logged |
|---|---|---|---|
| round 1 order + block | 5 | 1 each | `extra moves in the stranger wait = 1 (n=5)`; `a stranger's packet` `6 !== 5` |
| this order + block | 5 | 0 each | `extra moves in the stranger wait = 0 (n=0)` |
| mutant: stranger sealed with the guest's real key and a fresh seq | 1 | 1 | `a stranger's packet` `1 !== 0` (the check still catches an accepted packet) |

## Exits (read from the logs)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (Node v22.24.0).

| Tree | Check | Exit |
|---|---|---|
| base `c326583c` | `node shared/test/inputlane.js` x20 | 19 x 0; 1 x 1 (`:222 two tail resends`) |
| this change | `node shared/test/inputlane.js` x40 | 39 x 0; 1 x 1 (`timed out` at `:255`, the loss pair's `until(() => g.up, 4000)`) |
| syntax | `node --check shared/test/inputlane.js` | 0 |

No run failed at the stranger check (`:214`).

## Limits

- The suite stays timing sensitive under load: the tail-resend assertion (moved from `:210` to `:222`) and the loss pair's 4 s up wait (1 in 40 here) are outside this change and were not touched. The base had the tail flake, this tree had the loss timeout; neither is the stranger check.
- The thread is blocked only in the disposable copies; the committed test has no block.
- No device or input was touched, nothing was signed, and nothing is pushed.
- `docs/tests.md` has no input-lane row and `docs/protocol.md` only lists the suite, so no doc line became false; no docs change.

---

# Receipt: accessible names for Pause and Resume across simultaneous transfers (SubQ writer)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-01a880b9-750c80b9b6224e70`
- Branch: `t3/accessible-transfer-controls`, base `8d2c22d1`
- Head: this commit (the receipt is committed with it)
- Files: `mac/ui-files.js`, `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, `docs/tests.md`, this receipt

## Why

With two transfers at once, every Pause button's accessible name was just `Pause`, and every outbox Resume was just `Resume`: identical, and saying nothing about the transfer each acts on. A screen-reader user could not tell which one they were on.

## What changed

- Pause keeps its visible text and click. Its `aria-label` is `Pause: Sending {file}`, composed from the existing `Pause` and `Sending {file}` strings, where the file is the same short label the row shows (`{count} items` for a batch of several, otherwise the file name).
- Resume keeps its visible text and click. Its `aria-label` is `Resume: {file}`, or `Resume: {count} file(s)` when an entry has several files, using the existing `Resume`, `{count} file` and `{count} files` strings.
- No full folder path is used, and no new English string was added.
- `AGENTS.md` needed no change: it describes how to build, and no line in it became false.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node`.

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 1 (`Direct: two transfers never share one accessible name`, actual `Pause`, expected `Pause`) |
| Regression after the fix | the same | 0 |
| Outbox | `~/orca/tmp/node-22.24.0/bin/node shared/test/outbox.js` | 0 |
| Files narrow | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-narrow.js` | 0 (3 pass, 0 fail) |
| Literal file labels | `~/orca/tmp/node-22.24.0/bin/node shared/test/label-literal-files.js` | 0 (1 pass, 0 fail) |
| Mac i18n | `~/orca/tmp/node-22.24.0/bin/node shared/test/i18n-mac.js` | 0 |

## Limits

- The DOM is synthetic (node `vm`), not a real browser; no VoiceOver or TalkBack was run, so the accessible-name assertions read `aria-label` and the fallback text, not a platform accessibility tree.
- No device or screen input, no real transfer, no signing, no contacts, no push, no stash and no delegation were used. No heavy build was run.

---

# Receipt: a stable ordinal when two transfers' accessible names collide (SubQ writer, R2 fix)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-01a880b9-750c80b9b6224e70`
- Branch: `t3/accessible-transfer-controls`, base `8d2c22d1` (the previous commit is `2dc8be0b`)
- Head: this commit (the receipt is committed with it)
- Files: `mac/ui-files.js`, `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, `docs/tests.md`, this receipt

## Why

The first fix named each Pause and Resume by its file or count, but two rows could still read exactly the same: the same file name sent twice, or two sends the producer names `2 items` (`mac/filesend.js` lines 187 and 250 pass `2 items` for a multi-item batch, not an empty name). Both buttons then announced `Pause: Sending 2 items` or `Resume: 2 items`, so a screen-reader user still could not tell them apart.

## What changed

- When two (or more) Pause rows would read the same, each gets its place in display order: `Pause: Sending 2 items (1 of 2)`, `(2 of 2)`. Resume does the same among paused outbox entries.
- The ordinal is composed from the existing ` ({index} of {count})` string, which is already in every catalog, so no new English string and no catalog change.
- The visible Pause and Resume text is unchanged, and the ordinal is a number only: no folder path, no batch or entry id. `dataset.pauseBatch` / `dataset.resumeSend` and the focus restore still use the id, so a button still acts on and follows its own row.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node`.

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 1 (`Direct: the same file name still gives two different names`, actual `Pause: Sending report.txt`, expected `Pause: Sending report.txt`; the run stops at the first failing assertion) |
| Regression after the fix | the same | 0 |
| Outbox | `~/orca/tmp/node-22.24.0/bin/node shared/test/outbox.js` | 0 |
| Files narrow | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-narrow.js` | 0 (3 pass, 0 fail) |
| Literal file labels | `~/orca/tmp/node-22.24.0/bin/node shared/test/label-literal-files.js` | 0 (1 pass, 0 fail) |
| Mac i18n | `~/orca/tmp/node-22.24.0/bin/node shared/test/i18n-mac.js` | 0 |
| Mac translation scan | `~/orca/tmp/node-22.24.0/bin/node shared/test/mac-i18n.js` | 0 |
| Shared catalogs | `~/orca/tmp/node-22.24.0/bin/node shared/test/i18n.js` | 0 (3914 catalog entries) |

The new checks cover both collisions, same file name and equal count, for Pause in Direct and Multi-device, and for Resume in the shared outbox; they also check a redraw keeps the ordinals and the focus, and that each button still pauses or resumes its own row.

## Limits

- The DOM is synthetic (node `vm`), not a real browser; no VoiceOver or TalkBack was run, so the assertions read `aria-label` and the fallback text, not a platform accessibility tree.
- The outbox check is one mount of the shared component, not one per Direct/Multi-device mode: `shared/ui-outbox.js` is mode-independent. Pause is checked in both modes.
- No device or screen input, no real transfer, no signing, no contacts, no push, no stash and no delegation were used. No heavy build was run.

---

# Receipt: global numbering when an ordinal-looking name still collides (SubQ writer, R3 fix)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-01a880b9-750c80b9b6224e70`
- Branch: `t3/accessible-transfer-controls`, base `90825f9a` (R2)
- Head: this commit (the receipt is committed with it)
- Files: `mac/ui-files.js`, `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, `docs/tests.md`, this receipt

## Why

R2 numbers a row only among rows whose base label is equal. The producer can really emit three such names (`mac/filesend.js`: a single item is named by its leaf, so a file may be called `report.txt (1 of 2)`; a multi-item batch is `{n} items`), and the labels `report.txt`, `report.txt`, `report.txt (1 of 2)` became `report.txt (1 of 2)`, `report.txt (2 of 2)`, `report.txt (1 of 2)`: the first and the third Pause still announced the same name. Resume in the outbox had the same hole.

## What changed

- `ordinalLabels` in both `mac/ui-files.js` and `shared/ui-outbox.js` is two passes now. The first is R2's per-name numbering. If any two final labels still match, every actionable row (each pausable batch, each paused outbox entry) is numbered by its place among all of them: `(1 of 3)` to `(3 of 3)`.
- The global place is unique per row, so the final labels are distinct; it is still only a number, never a folder path or an id.
- The visible Pause and Resume text, the click, `dataset.pauseBatch` / `dataset.resumeSend` and the focus restore are unchanged.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node`.

| Check | Command | Exit |
|---|---|---|
| Regression before the fix, Pause | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 1 (`Direct: a name that looks like an ordinal still leaves three different names`, 2 !== 3; the run stops at the first failing assertion) |
| Regression before the fix, Resume | the same file copied with only the new Pause block removed, run and deleted | 1 (`a name that looks like an ordinal still leaves three different names`, 2 !== 3) |
| Regression after the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 0 |
| Outbox | `~/orca/tmp/node-22.24.0/bin/node shared/test/outbox.js` | 0 |
| Files narrow | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-narrow.js` | 0 |
| Literal file labels | `~/orca/tmp/node-22.24.0/bin/node shared/test/label-literal-files.js` | 0 |
| Mac i18n | `~/orca/tmp/node-22.24.0/bin/node shared/test/i18n-mac.js` | 0 |
| Mac translation scan | `~/orca/tmp/node-22.24.0/bin/node shared/test/mac-i18n.js` | 0 |
| Shared catalogs | `~/orca/tmp/node-22.24.0/bin/node shared/test/i18n.js` | 0 |
| Syntax | `node --check` on the two sources and the test | 0 each |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

The new checks use the exact shapes: `report.txt` twice beside `report.txt (1 of 2)` for Pause in Direct and Multi-device, and `same.txt` twice beside `same.txt (1 of 2)` for Resume; each asserts three distinct names, `1 of 3` to `3 of 3`, no id in the name, and that each button still pauses or resumes its own row. R2's two-row checks (`1 of 2`, `2 of 2`) still pass, since no collision remains there and the global pass does not run.

## Limits

- The DOM is synthetic (node `vm`), not a real browser; no VoiceOver or TalkBack was run, so the assertions read `aria-label` and the fallback text, not a platform accessibility tree.
- The red Resume run needed a disposable copy with the Pause block removed, because the suite stops at the first failing assertion; the copy was deleted and is not committed.
- Global numbering is asserted only for the three-row mixed case. A pathological name ending in another row's exact ordinal suffix is not covered.
- The outbox check is one mount of the shared component, not one per Direct/Multi-device mode: `shared/ui-outbox.js` is mode-independent. Pause is checked in both modes.
- No device or screen input, no real transfer, no signing, no contacts, no push, no stash and no delegation were used. No heavy build was run.

---

# Receipt: whitespace-flattened comparison keys for the Pause and Resume ordinals (SubQ writer, R4 fix)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-01a880b9-750c80b9b6224e70`
- Branch: `t3/accessible-transfer-controls`, base `f9563a3a` (R3)
- Head: this commit (the receipt is committed with it)
- Files: `mac/ui-files.js`, `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, `docs/tests.md`, this receipt

## Why

The ordinal passes compared the raw labels. A screen reader collapses runs of whitespace, so `Q1 notes.txt` and `Q1  notes.txt` (two spaces) sound the same, yet they counted as different names: neither got an ordinal and both announced `Pause: Sending Q1 notes.txt`. The final collision check had the same hole: after numbering, `x (1 of 2)` and `x  (1 of 2)` (two spaces) are distinct strings but the same spoken name, so the global fallback did not run. Resume in the outbox had both holes too.

## What changed

- `spokenKey(label)` trims and collapses every whitespace run to one space. It is only a comparison key: the emitted label is still the raw label, with the raw text kept (`Q1  notes.txt` stays double-spaced).
- Both passes use it: the total per-name count, the seen grouping, and the final check that decides the global fallback. The fallback still numbers every actionable row by its place among all of them.
- The ordinal is still the existing ` ({index} of {count})` catalog string, so no new English key and no catalog change. The visible Pause and Resume text, the click, `dataset.pauseBatch` / `dataset.resumeSend` and the focus restore are unchanged, and the ordinal is still only a number: no path, no id.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node`.

| Check | Command | Exit |
|---|---|---|
| Regression before the fix, Pause | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 1 (`Direct: the first whitespace twin is 1 of 2`, actual `Pause: Sending Q1 notes.txt`; the run stops at the first failing assertion) |
| Regression before the fix, Resume | the same file with the new Pause blocks removed, against the R3 sources, run and deleted | 1 (`the first whitespace twin Resume is 1 of 2`) |
| Regression after the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 0 |
| Outbox | `~/orca/tmp/node-22.24.0/bin/node shared/test/outbox.js` | 0 |
| Files narrow | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-narrow.js` | 0 |
| Literal file labels | `~/orca/tmp/node-22.24.0/bin/node shared/test/label-literal-files.js` | 0 |
| Mac i18n | `~/orca/tmp/node-22.24.0/bin/node shared/test/i18n-mac.js` | 0 |
| Mac translation scan | `~/orca/tmp/node-22.24.0/bin/node shared/test/mac-i18n.js` | 0 |
| Shared catalogs | `~/orca/tmp/node-22.24.0/bin/node shared/test/i18n.js` | 0 |
| Syntax | `node --check` on the two sources and the test | 0 each |

The new checks cover the whitespace-only twins (`Q1 notes.txt` beside `Q1  notes.txt`) for Pause in Direct and Multi-device and for Resume, asserting two different names, the raw spacing kept, `1 of 2` / `2 of 2`, and that each button still acts on its own row. The ordinal-looking case (`x`, `x`, `x  (1 of 2)`) asserts three names that stay distinct once whitespace is flattened, `1 of 3` to `3 of 3`, and each click. The nine catalogs' ordinal suffixes are each exercised through the outbox: the raw label is kept, the ordinal is that catalog's own string, and the flattened names differ.

## Limits

- The DOM is synthetic (node `vm`), not a real browser; no VoiceOver or TalkBack was run, so the assertions read `aria-label` and the fallback text, not a platform accessibility tree.
- The red Resume run needed a disposable copy with the Pause blocks removed, because the suite stops at the first failing assertion; the copy was deleted and is not committed.
- Whitespace is the only normalization: case and Unicode form still compare as different, and a pathological name that only collides after the global numbering is not covered (R3's limit).
- The outbox check is one mount of the shared component, not one per Direct/Multi-device mode: `shared/ui-outbox.js` is mode-independent. Pause is checked in both modes.
- No device or screen input, no real transfer, no signing, no contacts, no push, no stash and no delegation were used. No heavy build was run.
---

# Receipt: integrate the Mac Files accessible-label change onto 7469fe08 (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-6804cb39-b83ae54ce34702bd`
- Branch: `t3/integrate-mac-files-accessible-labels`, fast-forwarded `268c4456` to `7469fe08`
- Integrated range: `8d2c22d1..d9d17ea6` (`2dc8be0b`, `90825f9a`, `f9563a3a`, `d9d17ea6`); merge base `8d2c22d1`
- Files: `mac/ui-files.js`, `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, `docs/tests.md`, this receipt. No runtime scope beyond the reviewed range.
- Head: this merge commit (the receipt is committed with it).

## What the merge kept

- The source runtime and test files are byte identical to `d9d17ea6` (sha256): `mac/ui-files.js` `66b1bacfdb608f8d244922a590af8ed7040774a981096fa1f0b69da2706c5f29`, `shared/ui-outbox.js` `d4aaf68b21005e6ee088cbd9cad1631506a6bbb9b96247af0962e311e048e0d2`, `shared/test/ui-files-transfer-focus.js` `e9bb42120eecebc5e842672a77115a38bda87b8b8b90f3414befc208acb85eb9`.
- Later docs: the range's only `docs/tests.md` change is the Files transfer focus row. The main line's other rows, including its new "Files transfer focus in a real browser" row, are kept; the conflict was resolved as `7469fe08`'s file with that one row replaced by `d9d17ea6`'s.
- Later receipts: `7469fe08`'s `receipt.md` is kept whole, then the four source receipts are appended, then this one.
- Nothing else changed: `git diff 7469fe08 --stat` lists only those five files (452 insertions, 5 deletions).

## Exits (read from the logs)

| Check | Exit |
|---|---|
| `node shared/test/ui-files-transfer-focus.js`, integrated tree, Node v26.15.0 | 0 (`ui-files-transfer-focus: Pause and Resume keep their own transfer across a redraw`) |
| real-DOM harness, `f9563a3a`, Direct / Mesh | 1 / 1 (collapsed names collide) |
| real-DOM harness, integrated tree, Direct / Mesh | 0 / 0 |

The harness is the scratch `~/orca/tmp/files-a11y-labels`, adapted for whitespace twins and comparing the screen reader's collapsed names; `RESULT-r4-integration.md` there records the names and commands.

## Limits

- Local only: no push, no device or input, no contacts, no signing, no heavy build.
- The harness's bridge is a recording stub and reads `aria-label`; no platform accessibility tree was run.

---

# Receipt: Photos viewer keeps the keyboard while it is open

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-4cf4a1b6-a09f7dd28f1d30fc`
- Branch: `t3/mac-photos-viewer-focus`, base `1eebaf69` (fork main).
- Files: `shared/ui-media.js`, `shared/test/ui-media.js`, `docs/tests.md`, this receipt. No picker or time-zone code changed. No device or input, contacts, real photos, signing, stash, push, delegation or heavy build.

## Why

The viewer is a full-screen overlay (`.hub-viewer`, `position: fixed; inset: 0`), but it was
not a dialog and nothing moved or contained the keyboard. Opening it left the focus on the
tile behind the overlay, and Tab walked into the page controls under it. Both symptoms
reproduced in the synthetic DOM: the new test failed before the fix at
`opening moves the focus into the viewer`, and with only that part fixed it failed at
`the viewer handles Tab`.

## What changed

`shared/ui-media.js` (+26/−2):

- `viewer` gets `role="dialog"`, `aria-modal="true"` and `aria-label` from the existing
  `Photos` string (no new translation key).
- `view()` focuses the viewer's Close control when it opens (`!wasOpen`), never on a step or a
  later picture. The opener id is still recorded first, so the reviewed Escape restore is
  unchanged.
- `trapViewerTab()` handles Tab and Shift+Tab while the viewer is open and cycles the viewer's
  visible, enabled buttons, wrapping both ways. It reads the list on each press, so a control
  hidden or disabled by the current picture is skipped. An open context menu is closed first,
  so it cannot hold the focus outside the trap.

`shared/test/ui-media.js` (+50/−4): one synthetic regression test. The existing
"removing the opener while another picture shows" test now expects the Close control instead
of the tile behind at its intermediate step; its Escape-to-C outcome is unchanged.

`docs/tests.md`: the Photos grid keyboard row now states the while-open rule.

## Exits (read from the log; pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `node --test --test-name-pattern 'opening moves the focus' shared/test/ui-media.js` | 1 (`opening moves the focus into the viewer`, false !== true) |
| Mutant: focus-on-open removed | same | 1 (same assertion) |
| Mutant: Tab trap removed | same | 1 (`the viewer handles Tab`, false !== true) |
| Suite after the fix | `node --test shared/test/ui-media.js` | 0 (24 tests, 24 pass, 0 fail) |
| Syntax | `node --check shared/ui-media.js` · `node --check shared/test/ui-media.js` | 0 each |
| Whitespace | `git diff --check` | 0 |

Each mutant was reverted and the suite re-run green (24/24).

## Limits

- The test runs in the synthetic DOM of `shared/test/ui-media.js`: it models focus,
  focusability and the blur on hiding or removal, not real browser focus, a rendered viewer or
  a screen reader. Tab is asserted as handled and cycling, not as a real browser tab walk.
- Background controls are kept out by `aria-modal` plus the Tab trap; no `inert` is set on
  the page, so a programmatic focus behind the overlay is still possible (the existing
  stray-focus test keeps covering the close restore for that case).
- No real photos, device, screen input, contacts, signing, push or heavy build were used.
- No picker or time-zone behavior was touched; the suite's `TZ` pin is unchanged.
- `AGENTS.md` needed no edit: this change made none of its lines false.

---

# Receipt R2: Photos viewer keeps the keyboard on a control that is still there

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-4cf4a1b6-a09f7dd28f1d30fc`
- Branch: `t3/mac-photos-viewer-focus`, R2 base `ec11c08b` (R1), itself on `1eebaf69` (fork main).
- Files: `shared/ui-media.js`, `shared/test/ui-media.js`, `docs/tests.md`, this receipt. No picker or time-zone code changed. No browser fixture, device or input, contacts, real photos, signing, stash, push, delegation or heavy build.

## Why (the R2 hold)

Astra held R1: with a loaded photo open, Tab to Copy and ArrowRight to a video left the
keyboard on the page body. Copy is hidden for a video, and a browser drops the focus of a
hidden (or disabled) control to the body, outside the modal the R1 trap had just set up. The
trap only ran on the next Tab, so the viewer was open with nothing focused. The same hole is
there whenever a repaint takes the focused control: a new picture drops the copied data (Copy
disabled), a move disables Save As, a permission change hides Remove.

## What changed

`shared/ui-media.js` (+21/−0):

- `rehomeViewerFocus(focused)` runs after a repaint that can hide or disable controls. It does
  nothing when the viewer is closed, when the focused node is not one of the viewer's buttons
  (a tile behind the overlay, or the body), or when that control is still available: a valid
  control keeps the focus. Otherwise it takes the nearest available control after the lost one
  in reading order, then before it, then the first.
- `paintBig()` reads the focused control before it changes any `hidden` or `disabled`, then
  rehomes after. Reading first is what makes a hidden control recoverable: by the time the
  repaint ends, the browser has already moved the focus to the body.
- `view()` does the same around the previous/next `disabled` updates, which happen after
  `paintBig()`. Opening and closing are unchanged: a fresh open still focuses Close, and
  closing still restores through `returnViewerFocus`.

`shared/test/ui-media.js` (+72/−2): `bigCopy` and `bigSave` are exposed from the mount, and one
synthetic regression test covers the modal role, the hidden transition (photo to video), the
reverse step (a control that stays available keeps the focus), the Escape restore, and the
disabled transition (photo to photo with the copied data gone).

`docs/tests.md`: the Photos grid keyboard row now states the rehome rule.

## Exits (read from the log; pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `node --test --test-name-pattern 'hidden or disabled by the next picture' shared/test/ui-media.js` | 1 (`a hidden control hands the focus to one still there, not the body`, false !== true) |
| Mutant: rehome only for hidden controls | same | 1 (`the new focus is an available control`, the disabled half) |
| Suite after the fix | `node --test shared/test/ui-media.js` | 0 (25 tests, 25 pass, 0 fail) |
| Syntax | `node --check shared/ui-media.js` · `node --check shared/test/ui-media.js` | 0 each |
| Whitespace | `git diff --check` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

The mutant was reverted and the suite re-run green (25/25).

## Limits

- The test runs in the synthetic DOM of `shared/test/ui-media.js`, which models focus and the
  blur on hiding but not the blur a browser applies to a disabled control. The disabled half
  is still meaningful: the fix reads the focused node before the repaint, so it moves the
  focus whether or not the harness blurs it; the mutant above shows the assertion fails if the
  rehome is limited to hidden controls.
- No real browser, rendered viewer, screen reader or real photo was used. Which control takes
  the focus (nearest after, then before) is asserted through the test's availability check,
  not as a visual reading.
- No picker or time-zone behavior was touched; the suite's `TZ` pin is unchanged.
- `AGENTS.md` needed no edit: this change made none of its lines false.

---

# Receipt R3: Photos viewer yields the keyboard to a newer modal

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-4cf4a1b6-a09f7dd28f1d30fc`
- Branch: `t3/mac-photos-viewer-focus`, base `15f332b7` (R2), itself on `1eebaf69` (fork main).
- Files: `shared/ui-media.js`, `shared/test/ui-media.js`, `docs/tests.md`, this receipt. No devices or screen input, contacts, real updates, signing, stash, push, delegation or heavy build.

## Why (the R3 hold)

Astra held R2 High: with the Photos viewer open, a newer update prompt opens above it and focuses
Update Now. Shift+Tab then focused the Photos Close control behind the prompt, because the viewer's
document keydown trap prevented the browser's own Tab and cycled only viewer controls. The prompt
is a second modal (`role=dialog`, `aria-modal=true`), so the viewer behind it must not handle keys.

## What changed

`shared/ui-media.js` (+13/−0):

- `higherModalOwnsFocus()` reads `document.activeElement`, finds its nearest
  `[aria-modal="true"]` ancestor, and reports true when that dialog is open and is not the viewer.
- The document keydown handler returns early in that case, so Tab, Shift+Tab, the arrow keys and
  Escape belong to the newer prompt. It also returns when `e.defaultPrevented`, for a build where
  the prompt's handler runs first, hides its own overlay and handles Escape before this handler.
- With no newer modal the viewer's trap, arrow steps and Escape restore are unchanged.

`shared/test/ui-media.js` (+70/−6): the mount can load the real `shared/ui-updater-modal.js` in the
same vm context as the real Photos page (the fake document gained `body`, `createElement`, and
attribute-value matching for `[aria-modal="true"]`). One regression opens the viewer, shows the
prompt, and checks that Tab and Shift+Tab are not cancelled and do not pull focus into the viewer,
that Escape hides the prompt and leaves the viewer open, and that the viewer traps again and its
Escape returns to the opener afterwards.

`docs/tests.md`: the Photos grid keyboard row now states the newer-modal rule and that the fixture
loads the real update prompt.

## Exits (read from the log; pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `node --test --test-name-pattern 'update prompt' shared/test/ui-media.js` | 1 (`the viewer does not handle Shift+Tab for the prompt`, true !== false) |
| Regression after the fix | same | 0 (1 test, 1 pass) |
| Suite | `node --test shared/test/ui-media.js` | 0 (26 tests, 26 pass, 0 fail) |
| Syntax | `node --check shared/ui-media.js` · `node --check shared/test/ui-media.js` | 0 each |
| Whitespace | `git diff --check` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Browser fixture, before reconciling (scratch) | headless Chrome `--dump-dom` on `692cdbbf:shared/test/photos-viewer-focus.html` with this `ui-media.js` | `FAIL — 2 passed, 1 failed` |
| Browser fixture, reconciled (scratch) | same, with the focus assertion and an update-prompt case | `PASS — 4 passed, 0 failed` |

## Optional browser fixture: needed changes

`shared/test/photos-viewer-focus.html` from `692cdbbf` is not in this tree and is not in the gate.
Run in disposable scratch against the current viewer, its first case failed: it asserted that the
opener tile keeps the focus after opening and arrow navigation, which R2 changed (opening focuses
Close). Reconciled in scratch and passing in headless Chrome, it needs:

- Case 1: after `onclick()` and the arrow keys, assert the active element is inside the viewer
  (the Close control), not the opener tile. Escape still returns to the opener.
- A new case: load `../ui-updater-modal.js`, open the viewer, call `UpdaterModal.show(...)`, then
  assert Shift+Tab is not cancelled and focus stays on Update Now, Escape hides the prompt and
  leaves the viewer open, and the viewer's own Escape afterwards closes it to the opener.
- Cases 2 and 3 (opener removed while a third picture shows; the last tiles leave) still pass
  unchanged. The scratch copy is not committed.

## Limits

- The node fixture runs in the synthetic DOM of `shared/test/ui-media.js`: it models focus and
  attributes, not a browser's native Tab movement. It proves the viewer does not cancel the key
  or move focus itself; the scratch browser fixture proves the real ordering in Chrome.
- The update prompt was never shown from a real update and no real update was checked or installed;
  its synthetic release object only opens the modal.
- No screen input, device, contact, signing, push or heavy build was used.

---

# Receipt: Photos viewer keyboard, integration and the Fable A pass

- Worktree: this one (`t3-d24725b2-54287aec5705e216`), branch `t3/photos-viewer-focus-fable`, base `7745694d`.
- Files: `shared/ui-media.js`, `shared/test/ui-media.js`, `shared/test/photos-viewer-focus.html`, `docs/tests.md`, this receipt. No updater file changed. No device or input, contacts, real photos, signing, stash, push, delegation or heavy build.

## Integration of the Photos viewer keyboard lane

`1eebaf69..809d7efd` (three commits: the viewer becomes a modal that keeps the keyboard, a lost control hands it to one still there, a newer modal owns it) was applied on `7745694d`. `shared/ui-media.js` and `shared/test/ui-media.js` were unchanged since `1eebaf69`, so they are the lane's files exactly. `docs/tests.md` keeps this tree's current grid and browser fixture text; only the viewer sentences were added. The lane's three receipts are appended above, each once, by taking the lines its tip adds to the end of `receipt.md`; no existing receipt was edited.

## Fable A, and what changed on top

- **A newer modal is read from the layout, not the focus.** `higherModalOwnsFocus()` (the focused element's nearest `[aria-modal="true"]` ancestor) became `otherModalOpen()`: every `[aria-modal="true"]` except the viewer counts when it has client rects, the visibility read `shared/ui-search.js` uses for its dialogs. So a hidden prompt does not count, and with the body focused (nothing focused in the prompt) an open prompt still owns the keyboard.
- **The close restore does not steal a prompt's focus.** `returnViewerFocus()` clears the opener first, then returns when `otherModalOpen()`. Deleting the last picture closes the viewer; the prompt keeps the keyboard.
- **One `paintSteps()` for both repaints.** It reads `document.activeElement` before `prev.disabled`/`next.disabled` change and calls `rehomeViewerFocus()` after. `view()` and `drop()` both use it, so dropping the previous picture at the start (or the next at the end) no longer leaves the focus on a disabled button or the body.
- **`defaultPrevented` stays first.** A prompt handler that ran first, hid its overlay and handled the key still owns it; `otherModalOpen()` is checked after it.
- **Escape after the prompt.** Once the prompt is gone the viewer traps again and its Escape still restores the opener.

`docs/tests.md`: the Photos grid keyboard row states the layout-read prompt rule, the close-restore guard and the step-button rehome. `shared/test/photos-viewer-focus.html`: the header comment and case 1 (line 197) now assert that opening moves the focus inside the viewer and the arrows leave it there; the three Escape checks are unchanged.

## Red first, then green

The three new tests were run against the integrated lane code (`809d7efd`'s `shared/ui-media.js`) in a scratch copy, with the pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0).

| Tree | Command | Exit | Result |
|---|---|---|---|
| Before the Fable fixes | `node --test shared/test/ui-media.js` | 1 | 29 tests, 26 pass, 3 fail: `the focus is on a control still there` (dropping the neighbour), `the closing viewer does not steal the prompt focus` (last deletion under the prompt), `the viewer does not handle Tab (the prompt listener first)` (body focused, visible prompt) |
| After the fixes | the same | 0 | 29 tests, 29 pass, 0 fail |

## Exits (read from the log; pinned Node v22.24.0)

| Check | Command | Exit |
|---|---|---|
| Photos suite | `node --test shared/test/ui-media.js` | 0 (29 tests, 29 pass, 0 fail) |
| Browser fixture, real DOM | headless Chrome 158.0.8127.108, throwaway `--user-data-dir`, `--virtual-time-budget=5000 --dump-dom` on `file://$PWD/shared/test/photos-viewer-focus.html` | 0 (`PASS — 3 passed, 0 failed`) |
| Syntax | `node --check shared/ui-media.js` · `node --check shared/test/ui-media.js` | 0 each |
| Whitespace | `git diff --check` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Limits

- The node suite runs in the synthetic DOM of `shared/test/ui-media.js`: it models focus, focusability, the blur on hiding or removal, and now `getClientRects` as "nothing hidden in the subtree". It is not a browser's layout or native Tab walk; the Chrome fixture covers the real focus for the three close-order cases only.
- `otherModalOpen()` counts any visible `[aria-modal="true"]` other than the viewer, whatever opened it. That is the intended meaning (a newer modal owns the keyboard), but it also yields to a modal that is visible without being on top in this page's own z-order; none exists in the Photos page today.
- The updater's own markup and handler were used as shipped; no updater file changed.
- The harness gained `getClientRects`, `document.querySelectorAll`, and an `updaterAfterPage` mount option (to run the prompt's keydown listener before or after the viewer's). Both listener orders are asserted; the prompt's Escape is the shipped handler.
- The Chrome fixture is optional and not in the hosted gate.

---

# Receipt: updater modal Tab containment (SubQ writer, round 1/3)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-54397bde-6fd0888037e1a4d7`
- Branch: `t3/mac-updater-tab-containment`, base `55528218` (`origin/main`, equal to the branch head before this change)
- Files: `shared/ui-updater-modal.js`, `shared/test/ui-updater-modal.js`, `docs/tests.md`, this receipt. No push, no device or screen input, no contacts, no signing, no stash, no delegation, no build.

## Finding

The updater overlay is `role=dialog` with `aria-modal=true`, focuses its update button on show, and handled only Escape. A Tab from the last control (or Shift+Tab from the first) moved focus into the page behind it.

## Change

`shared/ui-updater-modal.js`: the existing document keydown handler now returns while the overlay is hidden; Escape still hides; on Tab it reads the overlay's buttons, keeps only `!disabled && !hidden`, and wraps: Shift+Tab from the first (or from outside) goes to the last, Tab from the last (or from outside) goes to the first. A Tab in the middle is not prevented. No other modal, callback or update call changed.

`shared/test/ui-updater-modal.js`: the fake document records its listeners, elements gained `focus()` and `querySelectorAll()`, and the new cases assert the wrap at both ends, the middle Tab untouched, Escape closing, and closed: Tab not consumed and focus not moved, Escape not consumed.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0).

| Check | Exit |
|---|---|
| Regression before the fix, `shared/test/ui-updater-modal.js` | 1 (`AssertionError: Tab at the last control is contained`) |
| After the fix, the same | 0 |
| Adjacent `shared/test/web-fork-links.js` (reads this source) | 0 |
| Adjacent `shared/test/updater-precedence.js` | 0 |
| Adjacent `shared/test/ui-glass-updater-banner.js` | 0 |
| `node --check` on both changed `.js` | 0 each |
| Reachability `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Mutants (each applied alone, run, reverted)

| Mutant | Exit | Caught by |
|---|---|---|
| Tab wrap condition `index === -1 \|\| index === items.length - 1` → `false` | 1 | `Tab at the last control is contained` |
| Closed guard `if (overlay.hidden) return;` removed | 1 | `Escape is not consumed while closed` |

## Limits

The fake document has no layout, so "visible" is the `hidden` property plus `disabled`; a control hidden only by CSS is not modelled. Focus wrapping is asserted in the fixture only, not in a real Electron window or on a device (none touched). The Tab default action itself is the browser's: the test asserts preventDefault and the focus the handler sets.

## AGENTS.md

No change: no line became false. This touches no permission, URL scheme, protocol or capability, and `docs/tests.md` carries the updated coverage row.

---

# Receipt: Photos viewer and updater Tab containment integrated

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-4e63d4f7-d6125bc4e2089f87`
- Branch: `t3/integrate-photos-updater-boundaries`, base `55528218` (fork `main`).
- Integrated: Photos `7745694d..74432059` and updater `55528218..6f24ef55` as one change on `55528218`. No device or screen input, contacts, real update, signing, stash, push, delegation or heavy build.

## What was kept

`shared/ui-media.js` is byte-for-byte the Photos tip (`git diff 74432059 -- shared/ui-media.js` is empty) and `shared/ui-updater-modal.js` is byte-for-byte the updater tip (`git diff 6f24ef55 -- shared/ui-updater-modal.js` is empty). Both `docs/tests.md` rows (Photos grid keyboard, Updater modal) are kept as each lane wrote them. The two lane receipts above are kept and this one is appended.

## Conflict

Only `receipt.md` conflicted, both times because each lane appended its receipt after a different base. Resolved by keeping the receipts already in this tree and appending the incoming lane's receipt after a separator. No source or docs row conflicted.

## Reconciled combined assertions

The Photos synthetic suite mounts the real updater. The updater's new trap consumes boundary Tab, so two Photos tests had assertions that the old updater left Tab untouched. They now assert the combined behaviour, with the Photos property unchanged: the viewer never handles the key and never pulls focus out of the newer modal.

- Update prompt over the viewer: Update Now (the last prompt control) holds the focus; Tab there is prevented and wraps to the first prompt control; Shift+Tab at the first is prevented and wraps to the last; a Tab between prompt controls is not prevented. The focus stays inside the prompt and never inside the viewer.
- Body focused with the prompt visibly open, in both listener orders: Tab reaches the first prompt control and Shift+Tab wraps to the last, both prevented by the prompt; the arrows are still not handled by the viewer and do not step it; Escape closes the prompt only, the viewer stays open, and the viewer's own Escape then closes it and returns to the opener.
- All other Photos and updater tests are retained unchanged.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Photos suite | `node --test shared/test/ui-media.js` | 0 (29 tests, 29 pass, 0 fail) |
| Updater suite | `node --test shared/test/ui-updater-modal.js` | 0 (1 test, 1 pass) |
| Adjacent suites | `node --test shared/test/updater-precedence.js shared/test/ui-glass-updater-banner.js shared/test/web-fork-links.js` | 0 (6 tests, 6 pass) |
| Photos browser fixture, real DOM | headless Chrome, throwaway profile, `--virtual-time-budget=5000 --dump-dom` on `file://$PWD/shared/test/photos-viewer-focus.html` | 0 (`PASS — 3 passed, 0 failed`) |
| Syntax | `node --check` on `shared/ui-media.js` · `shared/test/ui-media.js` · `shared/ui-updater-modal.js` · `shared/test/ui-updater-modal.js` | 0 each |
| Whitespace | `git diff --check` | 0 |

## Limits

- The combined Photos assertions run in the synthetic DOM of `shared/test/ui-media.js`: it models focus, focusability, the blur on hiding or removal, `getClientRects` as "nothing hidden in the subtree", and the real updater's keydown handler. It is not a browser's native Tab walk; the Chrome fixture covers the real focus for the Photos close-order cases only and does not open the updater.
- The updater's fake document has no layout, so a control hidden only by CSS is not modelled there.
- The Tab default action itself is the browser's: the tests assert `preventDefault` and the focus each handler sets.
- No app build and no real Electron window; nothing is pushed.

---

# Receipt: updater modal overflowing notes focus stop (SubQ writer, round 2)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-54397bde-6fd0888037e1a4d7`
- Branch: `t3/mac-updater-tab-containment`, base `6f24ef55` (the round-1 updater Tab containment commit)
- Files: `shared/ui-updater-modal.js`, `shared/test/ui-updater-modal.js`, `docs/tests.md`, this receipt. No push, no device or screen input, no contacts, no signing, no stash, no delegation, no build, no Photos edits.

## Finding (R2 HOLD)

The round-1 wrap built its item list from buttons only. `.updater-notes` is capped by `max-height: 220px` and scrolls (`shared/updater.css:190-203`), so once the release notes overflow it is a native Chromium focus stop sitting before the buttons. Update→Tab wrapped to Skip and Skip→Shift+Tab wrapped to Update, bypassing it in both directions.

## Change

`shared/ui-updater-modal.js`: the Tab branch now starts its item list with `overlay._refs.notesBox` when `notes.scrollHeight > notes.clientHeight`, then appends the visible, enabled buttons as before. So Tab from the last control goes to the notes, Shift+Tab from the notes goes to the last control, and Shift+Tab from the first control is left to the browser so it can reach the notes. A notes body that fits is not a stop and the buttons wrap between themselves. No `tabindex` is set: Chromium already focuses the box exactly when it overflows (checked below). Escape, the closed guard and every other modal path are unchanged.

`shared/test/ui-updater-modal.js`: the fake elements gained `scrollHeight`/`clientHeight` (0 by default). The existing 80-item `long` fixture is shown and measured as 900/220; the cases assert Tab from Update lands on the notes, Tab from the notes is free, Shift+Tab from the notes wraps to Update, and Shift+Tab from Skip is free. Then 120/120 asserts the short body is skipped and Tab wraps to the first control.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0).

| Check | Exit |
|---|---|
| Red first, `shared/test/ui-updater-modal.js` (long fixture, before the fix) | 1 (`AssertionError: Tab wraps to the overflowing notes before the first control`) |
| After the fix, the same | 0 |
| Adjacent `shared/test/web-fork-links.js` (reads this source) | 0 |
| Adjacent `shared/test/updater-precedence.js` | 0 |
| Adjacent `shared/test/ui-glass-updater-banner.js` | 0 |
| `node --check` on both changed `.js` | 0 each |
| Reachability `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Mutants (each applied alone, run, reverted)

| Mutant | Exit | Caught by |
|---|---|---|
| Notes not added to the list (the red state) | 1 | `Tab wraps to the overflowing notes before the first control` |
| `scrollHeight > clientHeight` → `>=` | 1 | `a short notes body is skipped: Tab wraps to the first control` |
| Shift+Tab wrap `index <= 0` → `index < 0` | 1 | `Shift+Tab at the overflowing notes is contained` |

## Real DOM check (scratch)

`~/orca/tmp/updater-notes-dom/check.html`, headless Chrome with the shipping `shared/updater.css` and a synthetic 80-item body, result read from `--dump-dom`:

- Long body: overflow true (`scrollHeight` 1853 > `clientHeight` 244), `tabIndex` -1, `element.focus()` moves `document.activeElement` to it.
- Short body: 144/144, not overflowing, `focus()` does not move focus.

So overflow is exactly the native focus stop, and no `tabindex` is needed.

## Limits

The fake document has no layout: overflow in the fixture is synthetic numbers fed to the real script. The real-DOM scratch confirms the focusability and the overflow boundary, not a full Tab traversal, and no Electron window ran (nothing installed here). Focus wrapping is asserted in the fixture only; no device was touched.

## AGENTS.md

No change: no line became false. This touches no permission, URL scheme, protocol or capability, and `docs/tests.md` carries the updated coverage row.

---

# Receipt: integrate the updater notes focus stop onto the Photos/updater head (SubQ)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-4e63d4f7-d6125bc4e2089f87`
- Branch: `t3/integrate-photos-updater-boundaries`, base `59804e09` (the Photos + updater round-1 integration).
- Integrated: updater `6f24ef55..4022d5cc`, which is the single commit `4022d5cc` (the overflowing-notes focus stop). No device or screen input, contacts, real update, signing, stash, push, delegation or heavy build.

## What was kept

`shared/ui-updater-modal.js` is byte-for-byte the updater tip (`git diff 4022d5cc -- shared/ui-updater-modal.js` is empty) and `shared/ui-media.js` is byte-for-byte the Photos tip (`git diff 74432059 -- shared/ui-media.js` is empty). `shared/test/ui-updater-modal.js` was identical to `6f24ef55` at the base, so the lane's patch applied cleanly. The lane's `docs/tests.md` Updater modal row is kept as it wrote it, the Photos row is untouched, and the lane receipt above is kept with this one appended.

## Conflict

None in source, test or docs: the base's updater source and test were exactly `6f24ef55`. Only `receipt.md` differs from the lane's parent, because this tree already holds the Photos and round-1 receipts, so the lane receipt was appended after a separator.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Updater suite (80-line notes, long and short body) | `node --test shared/test/ui-updater-modal.js` | 0 (1 test, 1 pass) |
| Photos suite (body focus, both Escape orders, prompt over the viewer) | `node --test shared/test/ui-media.js` | 0 (29 tests, 29 pass) |
| Adjacent suites | `node --test shared/test/updater-precedence.js shared/test/ui-glass-updater-banner.js shared/test/web-fork-links.js` | 0 (6 tests, 6 pass) |
| Syntax | `node --check` on `shared/ui-updater-modal.js` · `shared/test/ui-updater-modal.js` | 0 each |
| Whitespace | `git diff --check` | 0 |

## Limits

- The updater test uses a fake document with no layout: overflow is synthetic `scrollHeight`/`clientHeight` numbers fed to the real script, and the Tab default action is the browser's, so only `preventDefault` and the focus the handler sets are asserted.
- The combined Photos assertions run in the synthetic DOM of `shared/test/ui-media.js` with the real updater handler; it is not a native browser Tab walk.
- The optional Photos browser fixture (`shared/test/photos-viewer-focus.html`) was not run: it does not open the updater, so it adds nothing to this notes focus stop.
- No app build and no real Electron window; nothing is pushed.

---

# Receipt: the updater notes stop counts sideways overflow too (SubQ, R3 HOLD)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-4e63d4f7-d6125bc4e2089f87`
- Branch: `t3/integrate-photos-updater-boundaries`, base `1e053d00`.
- Direction: close the R3 HOLD that the overflowing-notes focus stop only checked height. No device or screen input, contacts, real update, signing, stash, push, delegation or heavy build.

## Why (R3 HOLD)

The notes body is capped by CSS with `overflow-y: auto`, so a body that is wider than the box (a one-line digest, a long unbroken hash) also scrolls, sideways, while its height fits. It is then a native focus stop, but `shared/ui-updater-modal.js` pushed it into the Tab ring only when `scrollHeight > clientHeight`, so Tab skipped it and could leave the dialog's first stop unreachable from the end.

## What changed

- `shared/test/ui-updater-modal.js` first: the fake element carries `scrollWidth`/`clientWidth`, and a wide one-line digest with equal heights (900/220 wide, 120/120 tall) asserts both directions: Tab at the last control wraps to the notes, Shift+Tab from the notes wraps to the last control. A body that fits both ways stays skipped. The existing tall (900/220) and short (120/120) cases are kept as they were. The regression failed before the fix (`Tab wraps to the sideways-overflowing notes`: actual was the skip button) and passes after.
- `shared/ui-updater-modal.js`: the stop condition is now `notes.scrollHeight > notes.clientHeight || notes.scrollWidth > notes.clientWidth`, with the comment naming both directions.
- `docs/tests.md`: the Updater modal row now says overflow is either direction (a wide digest is a stop) and that a body fitting both ways is not.
- `shared/ui-media.js` and its test are untouched; the Photos suite still mounts the real updater and stays green.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; the host node is 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Updater suite (tall, wide, short notes) | `node --test shared/test/ui-updater-modal.js` | 0 (1 test, 1 pass) |
| Photos suite (mounts the real updater) | `node --test shared/test/ui-media.js` | 0 (29 tests, 29 pass) |
| Adjacent suites | `node --test shared/test/updater-precedence.js shared/test/ui-glass-updater-banner.js shared/test/web-fork-links.js` | 0 (6 tests, 6 pass) |
| Syntax | `node --check` on `shared/ui-updater-modal.js` · `shared/test/ui-updater-modal.js` | 0 each |
| Whitespace | `git diff --check` | 0 |

## Real DOM (headless Chrome, `--allow-file-access-from-files`)

Fixture `~/orca/tmp/updater-wide/fixture.html` follows the scratch `review214.mp0eG8V8/fixture-control.html`: it loads this tree's `shared/updater.css` and the real `shared/ui-updater-modal.js`, then reports the notes sizes and where Tab lands. With a `SHA-512: ` + 128 `a` digest the notes measured `scrollWidth/clientWidth` 922/488 and equal heights 102/102; Tab from the last control reached the notes, and Shift+Tab from the notes reached the last control. The 80-line body (1833/206 tall) and the short body (118/118, no stop) behave as before. Against the pre-fix file (`git show HEAD:shared/ui-updater-modal.js`) the same wide case put Tab on the skip button, reproducing the HOLD.

## Limits

- The fixture drives the real handler with a plain event object and reads `preventDefault` and the focus it sets; it does not walk the browser's native Tab order.
- No Electron window and no app build; nothing is pushed.

---

# Integration receipt: net `55528218..1aabd7b1` onto `704b4d95` (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-67e98ab9-f13d9d2521023621`
- Branch: `t3/integrate-net-commits`, base `704b4d95` (fork line from `55528218`)
- Integrated range: `55528218..1aabd7b1` (`59804e09`, `1e053d00`, `1aabd7b1`); merge base `55528218`
- Files: `shared/ui-media.js`, `shared/ui-updater-modal.js`, `shared/test/ui-media.js`, `shared/test/ui-updater-modal.js`, `shared/test/photos-viewer-focus.html`, `docs/tests.md`, this receipt. No runtime scope beyond the reviewed range.
- Head: this commit (the receipt is committed with it).

## What the integration kept

- The source and test blobs are byte identical to `1aabd7b1` (git blob IDs): `shared/ui-media.js` `302ec3b7`, `shared/ui-updater-modal.js` `857bf14e`, `shared/test/ui-media.js` `49dde9e9`, `shared/test/ui-updater-modal.js` `54e6a225`, `shared/test/photos-viewer-focus.html` `37298b60`. Each file's diff against `704b4d95` is byte equal to its diff `55528218..1aabd7b1`.
- Later docs: `704b4d95`'s `docs/tests.md` is kept whole; only the two rows the range changes, `Photos grid keyboard` and `Updater modal`, are replaced by `1aabd7b1`'s versions. Line count is unchanged and those are the only differing lines.
- Later receipts: `704b4d95`'s `receipt.md` is kept whole as an exact prefix, then the source receipt delta (472 added lines, no deletions) is appended, then this one. The appended block equals the tail of `1aabd7b1`'s receipt.

## Exits (read from the logs)

| Check | Exit |
|---|---|
| `node --test shared/test/ui-media.js`, integrated tree, Node v26.15.0 | 0 (29 passed, 0 failed) |
| `node --test shared/test/ui-updater-modal.js`, integrated tree | 0 (1 passed, 0 failed) |
| `node --check` on the four JS files | 0 each |
| Photos Chrome fixture, `shared/test/photos-viewer-focus.html`, headless Chrome `--virtual-time-budget=5000 --dump-dom` | 0 (`PASS - 3 passed, 0 failed`) |

## Limits

- Local only: no real update, no device or screen input, no contacts, no signing, no stash, no push, no delegation and no heavy build.
- The Chrome fixture is optional and manual, not in the hosted gate; it runs a synthetic `onclick()`, not a real click, and reads DOM focus, not a platform accessibility tree.
- The node suites run in a synthetic DOM (node `vm`), not real browser focus.
- The docs merge is a row-prefix replacement, not a textual merge: it asserts exactly one row starts with each prefix. A future rename of either row would fail the script rather than silently skip it.
- The receipt merge is append-only by construction and was checked by prefix and tail equality, not by semantic dedupe.

---

# Receipt: whitespace-flattened comparison keys for the iOS Files Cancel labels (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-4d73e37a-160f765e51fc2bf2`
- Branch: `t3/ios-files-cancel-accessibility-collisions`, base `704b4d95`
- Files: `ios/TwinDesk/UI/FilesView.swift`, `ios/test/run-files-view.py`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

`cancelLabels()` grouped sends and checked for collisions by raw string. A screen reader trims and collapses runs of whitespace, so `Q1 notes.txt` and `Q1  notes.txt` (two spaces) read the same, yet counted as different names: neither got an ordinal and both announced `Cancel sending Q1 notes.txt`. The final collision check had the same hole: after numbering, `x (1 of 2)` and `x  (1 of 2)` are distinct strings but the same read name, so the global renumber did not run either.

## What changed

- `spoken(_:)` in `cancelLabels()` trims and collapses every whitespace run to one space. It is only a comparison key: the emitted label still carries the raw leaf, with its raw spacing kept (`Q1  notes.txt` stays double-spaced).
- Only three uses: the per-name `counts`, the `seen`/`places` grouping, and the final `Set(bases.map(spoken))` check that decides the global renumber. The leaf read per send, the order (oldest first), the `tr()` strings, the ordinal ` ({index} of {count})`, the `cancel(b.id)` action and the leaf-only path privacy are unchanged.
- Reads stay bounded: `keys` is `leaves.mapValues(spoken)`, so no batch name is read again in the ordinary case. The renumber branch still rereads each leaf once, as before.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `python3 ios/test/run-files-view.py` | 1 (`6 files view check(s) failed`: both `the three names stay distinct once whitespace is collapsed`, `the oldest whitespace twin is 1 of 3`, `the second twin keeps its raw double space, 2 of 3`, `the trailing-space twin keeps it, 3 of 3`, `the renumber pass numbers all three by place`) |
| Recording fixture after the fix | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`) |
| Whole-view SDK typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 (`files-view-typecheck: the whole FilesView, body and transfer rows, typechecks against the iPhoneOS SwiftUI SDK`) |
| iOS translations | `node shared/test/ios-i18n.js` | 0 (`ios-i18n: 1195 texts in 8 languages, placeholders checked`) |

The new checks cover three whitespace twins (`Q1 notes.txt`, `Q1  notes.txt`, `Q1 notes.txt `): three different labels, three different once collapsed, the raw spacing kept, and `1 of 3` to `3 of 3` in start order. The ordinal-looking case (`x`, `x`, `x  (1 of 2)`) asserts the global renumber runs and all three read distinct after collapse, `1 of 3` to `3 of 3`. The measured read counts are unchanged: 30 / 60 leaf reads for 30 / 60 sends, 90 / 180 for the whole list, 60 for 30 colliding sends.

## Limits

- The fixture compiles against recording SwiftUI stubs. No VoiceOver speech was checked; the assertions read the label strings, not a platform accessibility tree.
- The SDK typecheck compiles the page only: no run, layout, rendering, device or Split View resize.
- Whitespace is the only normalization: case and Unicode form still compare as different.
- No device or screen input, no contacts, no signing, no stash, no push, no delegation and no heavy build were used.

---

# Receipt: kept notifications are not saved a second time on restore (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-6f210cf2-c5f23e5a9d2145f6`
- Branch: `t3/fix-notification-restore-duplicate-write`, code head `48d85ba7` (`Avoid saving restored notifications again during history restore`); this receipt commit is on top.
- Files: `shared/histkeeper.js`, `shared/test/histkeeper.js`, `docs/tests.md` (the code commit), this receipt. No push, no device, no heavy build.

## Why

Unlock puts the kept notifications back by assigning `p.obj.history = all`. The list's setter in `_hookNotifs` saves every item whose id it has not seen, and a new session starts with an empty seen set, so the restored items - which came out of that same store - were saved again: the store grew a second line with the same items. The new fixture read 2 lines where it expected 1.

## What changed (code commit `48d85ba7`)

`shared/histkeeper.js` (+9/−2):

- `unlock()` sets `p.restoring = true` around the notifications restore assignment and clears it in `finally`.
- The setter still records the fresh ids in `seen`, but skips `p.keep.add` while `p.restoring`, so a later notification is still saved.
- The clipboard path (`what === 'clip'`) and `restoreHistory` are unchanged.

`shared/test/histkeeper.js` (+22): a synthetic notifications list and a temp store. Two kept notifications are restored in a new session with one line still on disk; a notification after the unlock adds the second line; the next session gets all three.

`docs/tests.md`: the Kept history and pins row gains the same assertions.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0).

| Tree | Command | Exit |
|---|---|---|
| Baseline `704b4d95` + the new fixture, in a disposable scratch copy | `~/orca/tmp/node-22.24.0/bin/node shared/test/histkeeper.js` | 1 (`AssertionError: restoring kept notifications writes nothing new`, 2 !== 1) |
| Head `48d85ba7` | `~/orca/tmp/node-22.24.0/bin/node shared/test/histkeeper.js` | 0 (`histkeeper: ok`) |

The scratch copy was `git archive 704b4d95 | tar -x` in a temp dir with the head test file copied in, run, and deleted; no file in this worktree changed.

## Limits

- Distinct new ids persist: after the restore, a notification with a new id is saved (the fixture asserts the second line and `r1, r2, r3` next session).
- Same-id edits and other origins remain preexisting limitations, unchanged here: `seen` is keyed by id alone, so an item re-shown under an id already seen (an edited title or body) is not saved again; the app tells rows apart by `(id, from)` but `pickNotif` keeps no `from` and `merge` dedupes by id, so another origin's notification that shares a seen id is not saved either. Both hold at the baseline.

## Correction: the iOS receipt at `b700c6ea` (another branch)

The receipt at `b700c6ea` (`t3/ios-files-cancel-accessibility-collisions`) says in its Limits: "Whitespace is the only normalization: case and Unicode form still compare as different." Precisely: only whitespace is explicitly normalized. Swift string equality already treats canonically equivalent Unicode as equal - a precomposed "é" and "e" + U+0301 are one key in `==`, `Set` and `Dictionary`. What still compares as different is case, and compatibility forms that are not canonically equivalent (ligatures, full-width characters).

---

# Receipt: keep every live notification row on unlock (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-82f102c2-08c9732915e1e51d`
- Branch: `t3/histkeeper-preserve-live-rows`, fast-forwarded `94eb6cd1` to `48d85ba7` (no divergence)
- Files: `shared/histkeeper.js`, `shared/test/histkeeper.js`, `docs/tests.md`, this receipt
- Scope: only the notification page merge in `unlock()`. `p.restoring` is kept; the clipboard path, the store merge (`shared/histkeep.js`), `pagePins`, the cap, the fields and the actions are unchanged.

## What changed

- `mergeNotifs(live, kept, max)` is the notification page's unlock merge. Every live row stays as it is, the same object with its actions: two phones can use the same id, and a kept row is never allowed to displace a live one, however new it is and even with no origin. The kept rows fill only the remaining cap, each saved id once and only when no live row has that id, and the result is sorted newest first. Saved rows stay inert plain objects.
- The regression test first, in `shared/test/histkeeper.js`: two live rows with the same id from different phones, a kept row with that id and a newer time, a kept row with another id; then an empty store; then a page of 50 live rows with one kept row waiting. Synthetic page lists and a temp store, no real notifications or data.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (Node v22.24.0, the `.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/histkeeper.js` | 1 (`both live rows stay, same id or not`, line 188) |
| Regression after the fix | the same command | 0 (`histkeeper: ok`) |
| Syntax | `node --check shared/histkeeper.js` and `shared/test/histkeeper.js` | 0 each |

## Limits

- Local only: no device or screen input, no contacts, no signing, no push, no stash, no delegation and no heavy build.
- The page and the store are synthetic; the test asserts the row objects and their actions, not a rendered notification list.
- The cap check uses the notification cap (50) as the app sets it; the clipboard cap is not touched.

---

# Receipt: integrate the histkeeper live-row delta into `7c9dc67d`

- Worktree: `.t3/worktrees/twindesk/t3-f35b89f6-fb51ba0aed424bcc`
- Branch: `t3/integrate-histkeep-delta`, fast-forwarded `94eb6cd1` to `7c9dc67d` (no divergence), then the delta `48d85ba7..66f23d43` (only `66f23d43`) applied without committing its history.
- Files: `shared/histkeeper.js`, `shared/test/histkeeper.js`, `docs/tests.md`, this receipt. Every other doc stays as it was at `7c9dc67d`.

## What changed

- `shared/histkeeper.js` and `shared/test/histkeeper.js` are exactly the delta's blobs, `080ddc1d80a7efbb880d6a588c65d9dbef3dfcb5` and `6a25ed299789747736d22cf09fa8794757c648a8`, the same as `66f23d43`. `7c9dc67d`'s runtime and test were already the delta's base (`66d9986eeecaf11b43c07cd3a4b15c69facf567b` and `e0a26a33f4f21737d466c867281984e2e0ff8f40`, the `48d85ba7` blobs), so the patch changed neither beyond the delta.
- `docs/tests.md`: only the `Kept history and pins` row gained the delta's merge assertions; the four other docs changes `7c9dc67d` brought are untouched.
- `receipt.md`: the receipts at `7c9dc67d`, including the `e65f7ec8` correction, are kept; only the delta's receipt block and this section were appended.

## Integration exits (read from the log; pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Command | Exit |
|---|---|---|
| Delta regression before the fix (scratch: the `7c9dc67d` shared tree with the delta's test) | `~/orca/tmp/node-22.24.0/bin/node shared/test/histkeeper.js` | 1 (`both live rows stay, same id or not`, line 188) |
| Integrated suite | the same command in this worktree | 0 (`histkeeper: ok`) |
| Syntax | `node --check shared/histkeeper.js` · `node --check shared/test/histkeeper.js` | 0 each |
| Equivalence | the integrated blob ids compared with `66f23d43`'s | equal for both files |

The logs and the disposable scratch tree are under `~/orca/tmp/histkeep-integration-f35b89f6`, outside the repository.

## Limits

- Local only: no device or screen input, no contacts, no signing, no push, no stash, no delegation and no heavy build.
- The page and the store are synthetic; the test asserts the row objects and their actions, not a rendered notification list.
- No real notification data was read or written.

---

# Receipt: the live-row actions check reads its reference before unlock (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-ef14475e-c823862236551a44`
- Branch: `t3/fix-histkeeper-unlock-action-check`, fast-forwarded `94eb6cd1` to `66f23d43` (no divergence)
- Files: `shared/test/histkeeper.js`, this receipt
- Scope: test only. `shared/histkeeper.js` is unchanged; no runtime change.

## What changed

- The merge test checked a live row's `actions` as `mnotifs.history.find((n) => n === liveA).actions === liveA.actions`, both read after the unlock. If the keeper replaced `actions` in place, both sides would be the replaced array and the check would still pass.
- It now captures `liveAActions` and `liveBActions` before the unlock, keeps the row references (`rowA`, `rowB`) found afterwards, and asserts each row is still the same object with the captured actions array. The row-identity check is kept.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (Node v22.24.0, the `.node-version` pin).

| Check | Command | Exit |
|---|---|---|
| Test after the change | `~/orca/tmp/node-22.24.0/bin/node shared/test/histkeeper.js` | 0 (`histkeeper: ok`) |
| Negative control, old form: `liveA.actions = [{ label: 'replaced in place' }]` right after unlock, then compare with `liveA.actions` | scratch `~/orca/tmp/histkeeper-negative/old.js` | 0 (the blind spot: the replacement is missed) |
| Negative control, new form: the same in-place replacement, then compare with the captured `liveAActions` | scratch `~/orca/tmp/histkeeper-negative/fixed.js` | 1 (`AssertionError: a live row keeps its actions`, actual `[{ label: 'replaced in place' }]`, expected `[{ label: 'Reply' }]`) |

The scratch copies are the repo test with the replacement injected after the unlock; their `require` points at this worktree's `shared/histkeeper.js`. `docs/tests.md` needs no change: its row already says "the same object with its actions" and stays `existing`.

## Limits

- Local only: no real data, keys, devices or screen input, no signing, no push, no stash, no delegation and no heavy build.
- The negative control simulates the in-place replacement in the test itself; it does not inject a bug into the keeper.
- 22.24.0 is not on `PATH` on this Mac; it was run from the local `~/orca/tmp/node-22.24.0` copy.

# Receipt: Activity focus and peer origin ported onto the integrated fork head

- Worktree: `.t3/worktrees/twindesk/t3-dd87d34c-18beec84c8844647`, branch `t3/activity-focus-peer-origin`.
- Base: fast-forward `268c4456..7469fe08` (3 local commits: `cc86c96f`, `b1f09b76`, `7469fe08`). No push.
- Ported: `864f71d0..29272b10`, three source commits: `b5a87d6f` (focus after a row edit), `2c3e6b34` (peer origin in the normalized metadata), `29272b10` (origin in the row descriptor and focus guard, the R3 fix).
- Not imported: `efd95741` (`Keep the newer row when an Activity id appears twice`), the dedupe change. `TL.dedupeSort` keeps its one-row-per-id policy from this branch.

## Source receipts kept

- `b5a87d6f`: a visible edit replaces its Activity row, so focus on that row's Copy or Show fell to the body. Buttons carry `data-action`; after a replacement the same item's same action gets focus back with `preventScroll`, and a lost action or another item gets none. Its fixture now models `document.activeElement`, `focus()`, `contains()` and the drop on removal.
- `2c3e6b34`: two mesh peers can post one notification id at one time. `fromNotif` keeps the history item's `from` as `meta.origin`, so the single kept row can be told apart when the kept item switches peer. Its paint-key fix was superseded by the next receipt; the metadata part is kept.
- `29272b10` (R3 HOLD on `2c3e6b34`): origin in the whole-list paint key rebuilt every row when one peer replaced another's same-id post, so an unchanged sibling lost its node, button, focus and Copy state. Origin is compared in the per-row descriptor and in the focus guard instead, so only the switched row is rebuilt and gets no focus back, while a same-peer edit still does.

## Integration

- `sameKey` keeps `7469fe08`'s direct field comparisons (no key arrays) and adds `a.origin === b.origin`.
- `sync` keeps the `d.it = n.it` refresh, so a suffix past the preview stays current for Copy, and adds the focus guard with `d.origin === n.origin`. The unique-id check counts in a loop rather than `filter`, so a replacement allocates no array.
- The whole-list paint key is unchanged (no origin), so an origin-only change takes the per-row sync path.
- `shared/timeline.js` gains only the `origin` metadata; no dedupe behavior changed.
- The docs row keeps `7469fe08`'s benchmark text for both `mac/bench/notif-history-bench.js` and `mac/bench/activity-repaint-bench.js`, adds the focus/origin findings, and lists `shared/timeline.js`.
- Tests: harness focus/document model; focus kept on the same action after an edit; one shared-id row rebuilt and its focus/Copy dropped on a peer switch; an unchanged sibling keeps node, button and focus. Suffix freshness is the existing `7469fe08` case and still passes.

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0). Exit codes read from the log.

| Check | Command | Exit |
|---|---|---|
| Activity timeline fixture | `node shared/test/timeline.js` | 0 |
| Mutant: origin out of the row comparison | `node shared/test/timeline.js` | 1 (`another peer's item is not the same row`) |
| Mutant: origin out of the focus guard | `node shared/test/timeline.js` | 1 (`focus is dropped, not inherited`) |
| Mutant: origin back in the whole-list paint key | `node shared/test/timeline.js` | 1 (`the unchanged sibling keeps its node`) |
| Mutants reverted | `node shared/test/timeline.js` | 0 |
| Page scripts | `node shared/test/page-scripts.js` | 0 (`page-scripts: ok`) |
| Syntax | `node --check shared/ui-timeline.js`, `node --check shared/timeline.js`, `node --check shared/test/timeline.js` | 0 each |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Whitespace | `git diff --check` | 0 |

## Limits

- The DOM is synthetic, not real browser focus; no browser, device or input was run.
- Origin is the history item's `from`. An item without it has `origin: ''`, so two such items that share an id and time are still told apart only by the id guard.
- The sibling fixture's two peers post identical text, so Copy content cannot tell the rows apart; the descriptor and focus-guard mutants above cover the switched-row drop.
- The dedupe change `efd95741` is not part of this port, so its newer-row policy is not asserted here.
- No push, no signing, no stash, no delegation, no heavy build.

---

# Receipt: Activity unchanged-push CPU, `a6d3dfde` vs `b50a972a` (research)

- Worktree: this one, base/current `b50a972a047d46b6def0b9f9a549e61f6e88016c` (`alexfoxtm/main`).
- Compared commit: `a6d3dfde354c812d98b0b5af940f6575425652ea` (`t3/activity-stale-copy`, "Rebuild an Activity row when what it shows changes"); it is not an ancestor of `b50a972a`.
- Files: `mac/bench/notif-history-bench.js` (the repeatable comparison mode), `docs/tests.md` (one row sentence), this receipt. No production file changed: `shared/ui-timeline.js` is untouched.
- Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; the host node is 26.15.0 and `.node-version` is 22.24.0).
- No push, device, real notification, signing, stash, delegation or heavy build.

## Question

What does `a6d3dfde`'s per-push `sync()` cost in CPU against the current same-bucket early return, on synthetic unchanged fresh clones of a 50-notification / 350-item Activity state, with the clock advancing and frozen? And how much of that cost is avoidable while keeping same-bucket Copy fresh and a visible edit fresh?

## Method

- Scratch exports only: `git show <sha>:shared/ui-timeline.js` into `~/orca/tmp/notif-bench-43263/{base,sync,opt}/ui-timeline.js`. `shared/timeline.js` is identical at both commits, so the bench loads the repo copy. Nothing from scratch is committed.
- `base` = `b50a972a`, `sync` = `a6d3dfde`, `opt` = `a6d3dfde` with only the two avoidable costs below removed (an analytical variant, not a proposed production edit).
- The bench mode: `BENCH_UI` (comma list of renders), `BENCH_NOTIFS`, `BENCH_TOTAL`, `BENCH_REPS`, `BENCH_JSON`. Inside each round every render and clock mode runs once, with the order rotated per round, so JIT warm-up and machine drift hit all variants alike. Counts are from the fake DOM; ms is `process.hrtime` around `render(push)`; CPU is `process.cpuUsage` around the same loop (the `structuredClone` of the state is outside the timing, as before).
- States: 50 notifications and 350 items (180 clipboard, 80 files, 40 calls), all 350 shown (the list caps at 400). Every push is `structuredClone` of the same state.
- Runs: 300 pushes per run, `BENCH_REPS=15`. The primary run is `1/s for 300 s`, where the 15 s bucket moves 20 times; a `10/s for 30 s` run moves it twice and is reported for reproducibility. Both clock modes in every run.

## CPU medians (ms over 300 pushes, 15 interleaved rounds) and ranges

Primary, `node mac/bench/notif-history-bench.js 1 300`:

| Variant | Advancing median [range] | Frozen median [range] |
|---|---|---|
| `base` `b50a972a` | 374.3 [361.8–419.7] | 362.7 [338.5–400.5] |
| `sync` `a6d3dfde` | 449.6 [418.7–490.8] | 448.5 [418.3–495.4] |
| `opt` (scratch) | 423.2 [394.5–484.4] | 404.1 [388.2–446.2] |

- `sync` vs `base`: **+20.1% advancing, +23.7% frozen** CPU.
- `opt` vs `sync`: −5.9% advancing, −9.9% frozen; it recovers 35% and 52% of the added CPU, leaving +13.1% and +11.4% over `base`.

Second run, `node mac/bench/notif-history-bench.js 10 30`, same reps and state:

| Variant | Advancing median | Frozen median |
|---|---|---|
| `base` | 348.8 | 340.7 |
| `sync` | 412.9 | 409.8 |
| `opt` | 388.4 | 380.2 |

That is +18.4% / +20.3% for `sync`, and `opt` recovers 38% / 43% of the added CPU. A third run at the same settings gave +25.7% / +23.9% for `sync` and 37% / 35% recovered. The direction is stable across runs; the exact percentage is not, because this machine's load average was about 59 on 18 cores.

Wall time is context only (same table, primary run): `base` 1315.4 / 1247.8, `sync` 1695.2 / 1834.5, `opt` 1456.4 / 1418.0 (advancing / frozen). Its per-round ranges are 0.8–2.8 s, so it is not used for the delta.

Every variant reported **0 list rebuilds, 0 rows rebuilt and 0 nodes created** after the first paint, in both clock modes: unchanged pushes never rebuild a row in any of the three.

## Avoidable work, and what must stay

`a6d3dfde` removed the same-bucket early return, so on every push it now runs `shownItems.map(describe)` and compares all shown rows. Two costs there are avoidable without losing anything the change buys:

1. `sameKey` builds two 8-element arrays (`describeKey(a)`, `describeKey(b)`) plus an `.every` closure for every row. Comparing the fields directly removes both allocations.
2. When the key is equal, `Object.assign(d, next[i], { timeEl: d.timeEl })` copies every field although all described fields are equal by definition. Only `d.it = next[i].it` is needed: the Copy button closes over the descriptor and reads `it`, so a suffix past the 400-char preview stays current. `setTime(d)` still runs only when the bucket moved.

That is exactly what the `opt` scratch variant does, and it passes `a6d3dfde`'s `shared/test/timeline.js` (exit 0, including its visible-edit and stale-Copy regression), as does `sync`.

The dominant remaining cost is not avoidable this way: `describe()` runs for every shown row on every push, which is the price of noticing a visible edit that the paint key does not cover. A further cut would need a cheaper change detector over the raw item fields that feed `describe` (a memo key or a producer-supplied revision), and it would have to stay derived from `describe` or it can drift from what a row actually shows. A third avoidable allocation is the fresh descriptor object per row from `map(describe)` even when the row is kept; a reusable descriptor would remove it. That one is identified, not measured.

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Syntax | `node --check mac/bench/notif-history-bench.js` | 0 |
| Production Activity tests, unchanged tree | `node shared/test/timeline.js` | 0 |
| Default bench invocation still works | `node mac/bench/notif-history-bench.js 2 1` | 0 |
| `sync` variant against `a6d3dfde`'s timeline test (scratch mini-tree) | `node check-sync/shared/test/timeline.js` | 0 |
| `opt` variant against the same test | `node check-opt/shared/test/timeline.js` | 0 |
| Primary comparison | `BENCH_REPS=15 BENCH_NOTIFS=50 BENCH_TOTAL=350 BENCH_UI=… node mac/bench/notif-history-bench.js 1 300` | 0 |
| Reproducibility run | the same with `10 30` | 0 |

## Limits

- Synthetic DOM in Node, not Electron or a device: node creation is cheaper than Chromium's, so ms is a lower bound and the counts are the honest part.
- CPU time is process-wide and includes V8 background compilation and GC; it is a proxy for the render's CPU, not an isolated thread measurement.
- The host was heavily loaded (load average ~59 on 18 cores), which is why the report uses interleaved CPU medians with ranges and treats wall time as context.
- `opt` is an analytical scratch variant. It is not in the tree and no production edit is proposed here.
- 350 items are all shown; above 400 the list cap would change the row count. The state is unchanged pushes only; no visible edit or suffix change is timed, they are only covered behaviorally by the test.
- Nothing is pushed.

---

# Receipt R2: Activity unchanged-push CPU correction (SubQ writer, review round 2)

- Worktree: this one, base/current `e1997edb0e94470f7239235c4068d77d1a5e5ee3` (the commit the correction reviews).
- Files: `mac/bench/notif-history-bench.js`, `docs/tests.md` (one row sentence), this receipt. No production file changed: `shared/ui-timeline.js` is untouched.
- Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; the host node is 26.15.0).
- No push, device, real notification, signing, stash, delegation or heavy build.

## Findings corrected (R2 Astra HOLD)

The first Activity bench receipt is the section above this one. It is kept as written; each of its claims is qualified here.

| Prior claim | What was wrong | Now |
|---|---|---|
| "CPU is `process.cpuUsage` around the same loop (the `structuredClone` of the state is outside the timing, as before)" | Only the wall interval excluded the clone: `t0` was taken after `structuredClone`, but `cpu0` was taken before the loop, so the CPU figure included every clone. | `cpuMs` is named and printed as the whole push, clone-inclusive; `renderCpuMs` (that total minus the clone intervals) and `cloneCpuMs` are reported beside it. The text says "wall (render)" and "CPU push (render + clone)". |
| The CPU medians and every percentage derived from them: primary +20.1% / +23.7%, opt recovers 35% / 52%; second run +18.4% / +20.3%, 38% / 43%; third run +25.7% / +23.9%, 37% / 35%; and the commit message's "about 20% CPU" | They are clone-inclusive. The clone is the same work in every variant, so for the slower variant a ratio on clone-inclusive CPU is **smaller** than the render-only one; the reported deltas understate the render change. They are not withdrawn as measurements, only relabeled. | The primary run is remeasured with the split below. The second and third runs were not rerun; their percentages stay clone-inclusive and are qualified, not corrected numerically. |
| Variant grouping by `label` = parent directory name + file name | Two different files named `shared/ui-timeline.js` got one label, so they shared one `samples` array: with `BENCH_REPS=1` each group held two runs, and the JSON printed a group twice with different values. | Variants are deduplicated by resolved full path and grouped by that path; the display label is the shortest trailing path segments unique among the variants. |
| "0 list rebuilds, 0 rows rebuilt and 0 nodes created" | One `rows` counter was incremented both by a full `replaceChildren` rebuild and by an in-place `replaceChild`, so "rows rebuilt" could not tell a rebuild from an individual replacement. | `writes` / `rows` count full list rebuilds and their rows, `replaced` counts individual `replaceChild` calls, and JSON adds `countsStable` (true only when every rep agrees). |

## Grouping, before and after (BENCH_REPS=1, 1 push)

`BENCH_UI=.../check-sync/shared/ui-timeline.js,.../check-opt/shared/ui-timeline.js`:

| Bench | JSON lines | Distinct groups | Labels | min = median = max |
|---|---|---|---|---|
| `e1997edb` | 4, two of each label | 2 (advancing, frozen) | both `shared/ui-timeline.js` | no (advancing 5.1–6.5 ms) |
| this tree | 4 | 4 (2 files × 2 modes) | `check-sync/shared/ui-timeline.js`, `check-opt/shared/ui-timeline.js` | yes, every group |

## Individual replacement counts (scratch render, not committed)

A scratch `ui-timeline.js` in `~/orca/tmp/notif-bench-43263/replace-check.js` replaces exactly one list row per push through `replaceChild`. With `BENCH_REPS=3` and 5 pushes, every group reports `replaced` 5 (= the pushes), `writes` 0, `rows` 0, `nodes` 5, `countsStable` true. The same counter is 0 in every Activity group below, so an unchanged push neither rebuilds the list nor replaces a row.

## Remeasured primary with the split

`BENCH_REPS=15 BENCH_NOTIFS=50 BENCH_TOTAL=350 BENCH_UI=base,sync,opt node mac/bench/notif-history-bench.js 1 300`, pinned Node 22.24.0. `base` = `b50a972a`, `sync` = `a6d3dfde`, `opt` = the analytical scratch variant, all from `~/orca/tmp/notif-bench-43263`. Medians over 15 interleaved rounds; wall is render-only, CPU is in ms.

| Variant | Mode | Wall (render) [range] | Push CPU (clone-inclusive) [range] | Render CPU | Clone CPU |
|---|---|---|---|---|---|
| `base` | advancing | 361.6 [266.7–636.7] | 351.9 [336.3–398.2] | 297.0 | 54.3 |
| `sync` | advancing | 390.3 [315.1–751.7] | 415.6 [377.5–444.7] | 362.5 | 54.4 |
| `opt` | advancing | 391.6 [288.4–878.2] | 378.5 [352.7–433.7] | 326.1 | 52.4 |
| `base` | frozen | 327.0 [260.0–556.3] | 357.6 [317.3–388.3] | 305.5 | 53.1 |
| `sync` | frozen | 342.8 [301.5–890.4] | 393.9 [366.1–448.1] | 337.1 | 52.0 |
| `opt` | frozen | 313.6 [282.7–736.9] | 360.4 [344.5–411.1] | 309.4 | 50.6 |

- The clone is 50.6–54.4 ms in every group, 13–15% of the push CPU, and is the same work for all three variants.
- `sync` vs `base`: advancing +18.1% clone-inclusive, **+22.0% render-only**; frozen +10.2% clone-inclusive, **+10.3% render-only**.
- `opt` vs `sync`: advancing −8.9% clone-inclusive, −10.0% render-only; frozen −8.5%, −8.2%.
- The direction and the order (`sync` slower than `base`; `opt` faster than `sync`) match the first receipt in both modes. The exact percentage is still unstable on this host (load average 40 on 18 cores during this run), which is why the first receipt's numbers and these differ.

## Exits (read from the log)

| Check | Command | Exit |
|---|---|---|
| Syntax | `node --check mac/bench/notif-history-bench.js` | 0 |
| Production Activity tests, unchanged tree | `node shared/test/timeline.js` | 0 |
| Default invocation still works | `node mac/bench/notif-history-bench.js 2 1` | 0 |
| Grouping, this tree | `BENCH_REPS=1 BENCH_JSON=1 BENCH_UI=.../check-sync/shared/ui-timeline.js,.../check-opt/shared/ui-timeline.js node mac/bench/notif-history-bench.js 1 1` | 0 (4 groups, 2 labels, min = median = max each) |
| Grouping, `e1997edb` | the same against the previous bench | 0 (2 groups, one label twice, min ≠ max) |
| Individual replacements | `BENCH_REPS=3 BENCH_JSON=1 BENCH_UI=.../replace-check.js node mac/bench/notif-history-bench.js 1 5` | 0 (`replaced` 5, `writes` 0, `rows` 0, `nodes` 5, `countsStable` true) |
| Remeasured primary | `BENCH_REPS=15 BENCH_NOTIFS=50 BENCH_TOTAL=350 BENCH_UI=... node mac/bench/notif-history-bench.js 1 300` | 0 |

## Limits

- CPU is process-wide rusage: it includes V8 background compilation, GC and the loop's own sampling. `renderCpuMs` is the push total minus the measured clone intervals; a GC that the clone's allocations trigger during a render is still counted as render.
- Wall and CPU cover different intervals (wall: render only; CPU: the whole push). They must not be divided into each other; the wall columns are context only.
- Each field is its own median over the reps, so `cpuMs` is not exactly `renderCpuMs + cloneCpuMs` (e.g. `sync` advancing 415.6 vs 362.5 + 54.4).
- JSON reports the counters of the first rep and `countsStable` for all of them; the text report shows the median run's counters. They agreed in every group here.
- The synthetic DOM, the node-count lower bound, the 400-row cap and the unchanged-pushes-only scope of the first receipt still stand. The second and third comparison runs were not rerun.
- Nothing is pushed.

---

# Integration receipt: Activity notification bench, b50a972a..a2714ce2 onto 55528218 (SubQ writer)

- Worktree: this T3 worktree of the TwinDesk fork, branch `t3/integrate-notif-history-benchmark`, base `55528218`.
- Source range `b50a972a..a2714ce2` (`e1997edb`, `a2714ce2`): the optional benchmark and its two receipts. No production file changed; `shared/ui-timeline.js` is untouched.
- Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version`; the host node is 26.15.0).
- No push, device or screen input, contact, signing, stash, delegation or heavy build.

## What was integrated

- `mac/bench/notif-history-bench.js`: the source's final file. The base already had a `replaceChild` (added by another change, incrementing `rowsBuilt`); the source has exactly one `replaceChild` implementation, incrementing the separate `rowsReplaced` counter. `grep -c 'replaceChild('` is 1 (`replaceChildren` is the other method). The defaults still reproduce the original long history: 300 notifications of 600 items, 400 shown, 180 clipboard / 80 files / 40 calls.
- `docs/tests.md`: the Activity row keeps the base's newer text (the +1 ms bucket and visible-edit assertions) and gains the source's benchmark sentence. It is the only line changed.
- `receipt.md`: the two source receipts are appended after the existing ones; nothing existing was replaced (`153` added, `0` deleted).

## Two low reporting issues fixed

1. The docs promised render CPU ranges, but the text report printed only wall and whole-push CPU ranges. The report now prints `wall range`, `push CPU range` and `render CPU range`.
2. The report's counters came from the first run. `median()` now takes every counter (list rebuilds, rows, individual row replacements, nodes) from its own median, in both the text and the JSON report; `countsStable` still flags a disagreement.
- The bench's header comment now names list rebuilds, row replacements and nodes, matching the counters.

## Verification (exit read from the log)

| Check | Command | Exit | Result |
|---|---|---|---|
| Syntax | `node --check mac/bench/notif-history-bench.js` | 0 | |
| Production Activity tests | `node shared/test/timeline.js` | 0 | unchanged tree |
| Default invocation | `node mac/bench/notif-history-bench.js 2 1` | 0 | both modes: `0 list rebuilds (0 rows) · 0 row replacements · 0 nodes created`; prints wall, push CPU and render CPU ranges |
| Grouping | `BENCH_REPS=1 BENCH_JSON=1 BENCH_UI=a/shared/ui-timeline.js,b/shared/ui-timeline.js node mac/bench/notif-history-bench.js 1 1` | 0 | 4 groups (2 files × 2 modes), labels `a/shared/ui-timeline.js` and `b/shared/ui-timeline.js` |
| Deduplication | the same with the one path twice | 0 | 2 lines (1 variant × 2 modes) |
| Replacement counter | `BENCH_REPS=3 BENCH_JSON=1 BENCH_UI=replace-check.js node mac/bench/notif-history-bench.js 1 5` | 0 | `replaced` 5 (= pushes), `writes` 0, `rows` 0, `nodes` 5, `countsStable` true |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 | `27 files, 27 reachable, 0 not` |

The grouping, deduplication and replacement runs used scratch copies under `~/orca/tmp/notif-bench-int/`, not the tree.

## Limits

- The benchmark is optional and not in the hosted gate; `docs/tests.md` says so.
- Synthetic DOM in Node, not Electron or a device: node creation is cheaper than Chromium's, so ms is a lower bound and the counters are the honest part.
- The counters are deterministic for a given render, so the reps agreed in every group and the median equals the first run here; the median change removes the dependence on run order but is not observable in these runs.
- Each timing field is its own median, so `cpuMs` is not exactly `renderCpuMs + cloneCpuMs`.
- The state is unchanged pushes only; a visible edit or suffix change is covered by `shared/test/timeline.js`, not timed.

## AGENTS.md

No change: no line became false. The benchmark is already covered by the Activity row in `docs/tests.md`, and the test and "read the exit code from the log" rules apply as written.

---

# Integration receipt: Activity notification bench CPU split, 55528218..74595212 onto 7469fe08 (SubQ writer)

- Worktree: this T3 worktree of the TwinDesk fork, branch `t3/integrate-node-cpu-bench`, base `7469fe08` (fast-forwarded only, from `268c4456`; no merge commit and no rewrite).
- Source range `55528218..74595212` (`74595212` only): the optional Node CPU bench and its two source receipts. No production file changed; `shared/ui-timeline.js` is untouched.
- Files: `mac/bench/notif-history-bench.js`, `docs/tests.md` (one row), `receipt.md` (the source receipts appended after the fork's), this section.
- Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version`; the host node is 26.15.0).
- No push, device or screen input, contact, signing, stash, delegation or heavy build.

## What was integrated

- `mac/bench/notif-history-bench.js`: the source's final file, byte-identical (`git hash-object` and `git rev-parse 74595212:mac/bench/notif-history-bench.js` are both `c83f5b87a83598255ebd938fd33cc6bab113f5ad`). It carries the `BENCH_UI` comparison mode, the push/render/clone CPU split, grouping by resolved full path and the separate row-replacement counter. Exactly one `replaceChild` implementation remains.
- `docs/tests.md`: the Activity repaint row keeps every claim from `7469fe08` - the browser benchmark (`activity-repaint-bench.js`), its observer counts, focus, exact-seconds time and Copy checks - and gains the source's sentence about the Node CPU comparison invocation, its medians and ranges, and its median counters. It is the only line changed.
- `receipt.md`: the two source receipts are appended after the fork's (`200` added, `0` deleted); nothing existing was replaced.

## Verification (exit read from the log; logs in `~/orca/tmp/node-cpu-int/logs`)

| Check | Command | Exit | Result |
|---|---|---|---|
| Syntax | `node --check mac/bench/notif-history-bench.js` | 0 | |
| Production Activity tests | `node shared/test/timeline.js` | 0 | |
| Node bench default | `node mac/bench/notif-history-bench.js 2 1` | 0 | both modes: 0 list rebuilds, 0 rows, 0 row replacements, 0 nodes; prints wall, push CPU and render CPU ranges |
| Node bench comparison | `BENCH_REPS=1 BENCH_JSON=1 BENCH_UI=a/ui-timeline.js,b/ui-timeline.js node mac/bench/notif-history-bench.js 1 1` | 0 | 4 groups (2 files × 2 modes), labels `a/ui-timeline.js` and `b/ui-timeline.js`, `countsStable` true |
| Browser bench, combined renderer | `node mac/bench/activity-repaint-bench.js` | 0 | 0 rebuilds, 0 rows, 0/0 elements, 0 UI.el, 6 buckets; row, button, focus and label kept; ` · ago 4` -> ` · ago 85`, expected 85; Copy matches its item |
| Browser bench negative | `PUSHES=300 TIMELINE=~/orca/tmp/activity-mo/ui-timeline-clip-replacechild.js node mac/bench/activity-repaint-bench.js` | 1 | 4 failures: 2 rebuilds, 360 rows, 360/360 elements |
| Reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 | `27 files, 27 reachable, 0 not` |

The comparison run used two scratch copies of the shipping renderer under `~/orca/tmp/node-cpu-int/` (not the tree); both benches' default runs used the combined tree's `shared/ui-timeline.js`.

## Three low receipt notes corrected on this tree

Each note above is kept as written; this is the correction.

1. **Tail-resend line.** The inputlane round 2/3 receipt's base row reads: base `c326583c`, 19 x 0 and 1 x 1, the failure `:222 two tail resends`. At base `c326583c` that assertion is `shared/test/inputlane.js:210` (found with `git grep -n "two tail resends" c326583c`); the round-2 change itself (`7469fe08`) moved it to `:222`. The receipt's Limits sentence ("moved from `:210` to `:222`") is right; only the base row's `:222` is the candidate's line, not the base's.
2. **Focus.** The Activity in-place sync receipt's Limits says "its fake DOM's `focus()` is a no-op with no active-element assertion". `shared/test/timeline.js` defines no `focus()` at all. The no-op `focus() {}` is the Node benchmark's fake DOM (`mac/bench/notif-history-bench.js:71`), and real focus is asserted by the browser benchmark (`mac/bench/activity-repaint.html` calls `copyBtn.focus()` and checks `document.activeElement`). So the timeline fixture tests no focus, and the browser benchmark is where focus is tested.
3. **Source observer exits.** The "Rerun on integration" note says the saved source logs carried no exit marker. Precisely, the exits in the source observer receipt are reported values from the run, not readable numeric markers: `~/orca/tmp/activity-mo/logs/*.log` hold the bench output only (`shipping.log` ends with `ok: ...`, the negatives with `N failure(s):`). The two runs repeated here (shipping and the clipboard `replaceChild` negative) write `exit=` into their logs, so those two exits are readable.

## Limits

- Same as the source receipts: synthetic DOM in Node for the CPU bench (ms is a lower bound, the counters are the honest part); the browser bench is Chrome as installed, with no timing threshold.
- The comparison run used two copies of the same renderer, so it verifies grouping, labels and JSON shape, not a performance difference.
- Every command above ran on the pinned Node 22.24.0.
- Nothing is pushed.

---

# Integration receipt: Activity focus/origin and Node CPU bench onto 7469fe08 (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-8edeaef6-e997d201b295e3e6`, branch `t3/activity-integration`, base `7469fe08`; both sources are its direct children (`a725fd0c^` and `bf1676b1^` are `7469fe08`).
- Integrated `7469fe08..a725fd0c` and `7469fe08..bf1676b1`. No push, no upstream, no install, no device, no stash, no delegation, no heavy build.
- Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version`; the host node is 26.15.0). Chrome as installed.

## Files

| File | From | Result |
|---|---|---|
| `shared/timeline.js` | `a725fd0c` | byte-identical (`fdfb66ae3bc2c5a2589267f93c501dd1f01c288a`) |
| `shared/ui-timeline.js` | `a725fd0c` | byte-identical (`71699915c80fe35193ae7506e11219f0ac3980f4`) |
| `shared/test/timeline.js` | `a725fd0c` | byte-identical (`1d392b777eb31e36051a1e1ca27ceb0bc966cfcb`) |
| `mac/bench/notif-history-bench.js` | `bf1676b1` | byte-identical (`c83f5b87a83598255ebd938fd33cc6bab113f5ad`) |
| `docs/tests.md` | merged | one Activity row: the existing Chrome text kept, the Node CPU ranges added with `countsStable` stated as JSON-only, and the row focus and peer-origin claims added |
| `receipt.md` | merged | the base kept, both source additions appended once, this section after them |

The merged row is a union of the two source rows over `7469fe08`'s: no Chrome claim is lost, and the file list is `shared/ui-timeline.js` · `shared/timeline.js` · `mac/bench/notif-history-bench.js` · `mac/bench/activity-repaint-bench.js` · `node shared/test/timeline.js`.

## Exits (read from the logs, `~/orca/tmp/activity-integration/logs`)

| Check | Command | Exit |
|---|---|---|
| Activity timeline fixture | `node shared/test/timeline.js` | 0 |
| Page scripts | `node shared/test/page-scripts.js` | 0 (`page-scripts: ok (the tour offers only the Mac)`) |
| Chrome Activity bench | `node mac/bench/activity-repaint-bench.js` | 0 (0 list rebuilds, 0/0 elements, row/Copy/focus/Copied label kept, ` · ago 4` -> ` · ago 85`, expected 85, Copy matches its item) |
| Node Activity bench, default | `node mac/bench/notif-history-bench.js 2 1` | 0 (both modes: 0 list rebuilds, 0 rows, 0 row replacements, 0 nodes; wall, push CPU and render CPU ranges printed) |
| Node Activity bench, comparison JSON | `BENCH_REPS=1 BENCH_JSON=1 BENCH_UI=<a>/ui-timeline.js,<b>/ui-timeline.js node mac/bench/notif-history-bench.js 1 1` | 0 (4 groups: 2 paths × 2 modes, distinct labels, `countsStable` true in each JSON line) |

## Limits

- The Chrome bench is Chrome as installed, with no timing threshold. The Node bench is a synthetic DOM, so its ms is a lower bound and the counters are the honest part; each timing field is its own median, so `cpuMs` is not exactly `renderCpuMs + cloneCpuMs`.
- The comparison run used two copies of the shipping renderer under `~/orca/tmp/activity-integration/`, so it verifies grouping, labels, `countsStable` and the JSON shape, not a performance difference.
- The focus model in `shared/test/timeline.js` is synthetic; real focus is asserted only by the Chrome bench.
- No device, screen input, contacts, signing, stash, push, delegation or heavy build.
## Activity timeline dedupe newer-wins (2026-12-15)

- Bug: `shared/timeline.js` `dedupeSort` stored `{ it, seq }` in `best` but read `prev.at` and `prev.seq`. `prev.at` was always `undefined`, so `it.at > prev.at` and `it.at === prev.at` were both false and the first row seen for an id always won, even when a newer row with the same id came later.
- Producer shapes checked before the fix: `mac/notifs.js` keeps `history` newest-arrival first and replaces a re-post of the same id (`this.history = [item, ...(this.history || []).filter((x) => x.id !== item.id)]`, line 355), `shared/notifacts.js` `replyHistory` passes that list through, and neither Mac `notifs` view (Direct or Mesh) has an `active` list. `notifs.active` is a supported timeline input (`shared/timeline.js:202`), fed today only by timeline fixtures (`shared/test/timeline.js:57` and the three cases at 201–207); `shared/test/ui-messages.js:424–433` keeps its `active` item in `history` (line 429), not in `notifs.active`. The rule is therefore exercised through `TL.build` state, not through a producer.
- Fix: the comparison reads the stored item, `it.at > prev.it.at`. An equal time keeps the stored row, which is the first seen. The map value, the seq it carries and the sort (`at` descending, then `seq`) are unchanged, so identity, ordering and every other rule stay as they were.
- Regression first: three cases in `shared/test/timeline.js` after the existing tie test. Older history 100 + newer active 200 keeps 200/`active newer`; newer history 200 + older active 100 keeps 200/`history newer`; equal 200 keeps the first, `history`. Before the fix the first case failed (`[ 'notif:same', 100, 'history older' ]` against the expected 200 row); the other two already passed, as the old code kept the first row.

### Exits (read from the logs)

| Run | Command | Exit |
|---|---|---|
| Regression, before the fix | `node shared/test/timeline.js` | 1 (`AssertionError: a newer active row replaces an older history row`) |
| Timeline suite, after the fix | `node shared/test/timeline.js` | 0 |
| Syntax, module | `node --check shared/timeline.js` | 0 |
| Syntax, test | `node --check shared/test/timeline.js` | 0 |

### Limits

Only the timeline suite was run, not the full hosted gate or the other `shared/test` files. No renderer file was edited or rendered, so the Activity page was not opened. `notifs.active` has no current Mac producer, so the history/active pair is asserted through the build input rather than a live control window. Both history lists are newest-arrival first, not necessarily newest `at` first: in Mesh, `shared/notifacts.js:184` collapses only by id and origin, so two phones can keep the same id and the later arrival is prepended, which makes the failing order (older `at` first, newer `at` later) reachable today from Mesh history alone. In Direct, `mac/notifs.js:355` replaces by id only, so one id has one row. The order was reproduced from a synthetic helper over the real `remember` and both timeline versions, not observed in a live window.

## R2 producer-claims fix (2026-12-15)

- Finding: two claims above were wrong. `shared/test/ui-messages.js` does not feed `notifs.active`: its `active` variable (line 424) is an item inside `notifs.history` (line 429). And the failing order is not only a shape a future list would produce: Mesh keeps two origins' rows for one id and prepends by arrival, so [older `at`, newer `at`] is reachable today.
- No code or test changed. Re-read: `shared/notifacts.js:184` (`!(x.id === item.id && x.from === item.from)`), `mac/notifs.js:355` (`x.id !== item.id`), `shared/timeline.js:128–130` (the timeline id is `notif:<raw id>`, the origin is dropped) and `:232` (the fixed comparison).
- Synthetic helper (session scratch, outside the repository; no Electron, no device): posts id `same` twice through the real `withMeshPhoneActions().remember`, origin A at 200 then origin B at 100, and applies Direct's line 355 to the same pair. The previous timeline is loaded from `git show HEAD^:shared/timeline.js`. Output: Mesh history `[[same, phone-B, 100], [same, phone-A, 200]]`; the previous timeline keeps `100`/`origin B older`, the fixed one `200`/`origin A newer`; Direct keeps one row `[[same, phone-B, 100]]`, which both timeline versions show. Exit 0.
- Not observed in a live window: the order is shown reachable from the Mesh producer, and Direct's one-row-per-id history is why the pair cannot come from Direct alone.
- AGENTS.md: no change. This corrects the receipt's producer claims; the code, the test and `docs/tests.md` row 229 stay as they are.

## Mesh Activity keeps both phones' rows for one notification id (2026-12-15)

- Bug: `shared/timeline.js` `dedupeSort` keyed every item by `it.id` alone. In Mesh, `shared/notifacts.js` `remember` replaces only the same id **and** origin (`!(x.id === item.id && x.from === item.from)`), so two phones that post one notification id both stay in history; Activity then kept just one of them, and the other phone's notification disappeared from the live list. `fromNotif` also dropped `from`, so the normalized row could not tell the two apart even if both were kept.
- Fix, in `shared/timeline.js` only:
  - `fromNotif` carries the device as `meta.origin` (`str(n.from, 200)`) while `item.id` stays `notif:<raw id>` (or `notif:<at>:<i>` without an id), so the renderer's id shape is unchanged. This is the carry from `2c3e6b34`/`29272b10`.
  - `dedupeSort` keys a notification by the pair `JSON.stringify([origin || '', id])` with an `'n'` prefix, and every other kind by `'i' + id`. JSON keeps the pair apart whatever characters the strings hold, the prefixes keep a raw id from ever equaling a tuple, and a missing origin is its own bucket, never the same bucket as a named one.
  - Within one bucket the rule is unchanged: the newer `at` wins and an equal time keeps the row seen first. The sort (time descending, then source order) is unchanged.
- Reviewed newer-wins change integrated first: `efd95741` (`prev.it.at`, so the newer row wins) with its docs row and receipt, then `0544a3d2` (the receipt's producer-claim correction). Both were cherry-picked; the only conflicts were `docs/tests.md` and `receipt.md` context, resolved by keeping this tree's newer rows and appending the integrated receipt section.
- Regression first, in `shared/test/timeline.js`: a block after the newer-wins cases builds items through the real `withMeshPhoneActions(MeshNotifs).remember` and `historyView().history` of a synthetic mesh list, then `TL.build`. It asserts that two origins of one id both survive with their own `meta.origin` and the same `notif:<id>`, that a newer re-post from one origin replaces only that origin, that one origin in two source lists keeps the newer and a tie the first, and that a row with no origin is its own bucket.
- The `0544a3d2` receipt line "the origin is dropped" is superseded by this change: the id is still `notif:<raw id>`, and the origin now travels in `meta.origin`.

### Exits (read from the logs)

| Run | Command | Exit |
|---|---|---|
| Regression, before the fix (`shared/timeline.js` at `f597f076`) | `node shared/test/timeline.js` | 1 (`AssertionError: both phones keep a row for one id, each with its origin and the same renderer id`; actual was one row `['notif:same', undefined, 1700000000000, 'from B']`) |
| Timeline suite, after the fix | `node shared/test/timeline.js` | 0 |
| Messages renderer suite | `node shared/test/ui-messages.js` | 0 |
| Feed renderer suite | `node shared/test/ui-feed.js` | 0 |
| File Shelf receipts | `node mac/test/file-shelf-receipts.js` | 0 |
| Syntax, module | `node --check shared/timeline.js` | 0 |
| Syntax, test | `node --check shared/test/timeline.js` | 0 |

### Limits

- Only the suites above were run, not the full hosted gate or all 385 `shared/test` files. No renderer, IPC, persistence or permission file changed, and no Activity page was opened or rendered.
- Restored history: `shared/histkeeper.js` `pickNotif` saves `id, app, appName, title, subtitle, body, at` and no origin. A restored notification row therefore has no `meta.origin` and shares the empty bucket by id: two phones' restored rows with one id collapse to one, and a restored row can sit beside a live row of the same id (different buckets) instead of replacing it. Changing that would change persistence, which this task excludes.
- Renderer: at this tree `shared/ui-timeline.js` compares rows by `it.id` and the visible fields, not by origin (the per-row origin key is the separate `29272b10` change, not integrated here). Two rows can now share `notif:<id>`, so a peer switch with an identical preview does not rebuild the row by itself. This change only carries `meta.origin` for that key; no UI file was edited.
- Not observed in a live window: both-rows survival is asserted through the real Mesh `remember`/`historyView` and `TL.build`, not on a running Mesh session.

---

# Receipt: integrate Mesh Activity origins, focus restoration and the Node bench onto 704b4d95

- Worktree: `.t3/worktrees/twindesk/t3-8aba84a3-a191ba87ece52965`, branch `t3/integrate-mesh-focus-benchmarks`.
- Base: `704b4d95` (fork main line; the Mac Files transfer labels change through `7469fe08`).
- Integrated ranges onto that base: `7469fe08..d60b8f4e` (Activity focus/origin port and the Node CPU bench, one commit) and `7469fe08..20973001` (`4791c4ea` newer-wins, `f597f076` producer-claim correction, `20973001` origin-and-id dedupe).
- No persistence, IPC, permission or product file outside the timeline/bench/docs set was edited.

## What the integration kept

- `shared/timeline.js` is `20973001`'s file: `fromNotif` keeps `from` as `meta.origin`, and `dedupeSort` keys a notification by origin and id (`'n' + JSON.stringify([origin || '', id])`, other kinds `'i' + id`) with the newer `at` winning and a tie keeping the first seen (`it.at > prev.it.at`). This is the same origin metadata `d60b8f4e` carried, so it is present once, not twice.
- `shared/ui-timeline.js` is `d60b8f4e`'s file, with one integration change: the focus guard's uniqueness check counts rows by id **and** origin, not id alone. Two phones posting one id keep two rows; the second phone's row no longer blocks the first phone's own row from getting focus back after an edit. The origin is still compared in the per-row descriptor and the focus guard, not the whole-list paint key.
- `mac/bench/notif-history-bench.js` is `d60b8f4e`'s file (the Node CPU ranges, interleaved variants and `countsStable` JSON flag). `mac/bench/activity-repaint-bench.js` is unchanged and still in the docs row.
- `shared/test/timeline.js`: both test deltas are kept. The newer-wins cases and the origin-and-id dedupe block come from `20973001`. The focus harness (document, `contains`, `focus`, drop on removal) and the focus tests come from `d60b8f4e`, adapted where `20973001` changed their premise: the two-phone case now asserts two coexisting rows and a same-peer edit restoring focus across the shared id; a separate single-row peer switch (Direct keeps one row per id and its origin changes) asserts the switched row drops focus and Copy state while an unchanged sibling keeps node, button and focus.
- `docs/tests.md`: the Activity repaint row is `d60b8f4e`'s with its "one row per id" sentence corrected to origin-and-id and the focus-uniqueness result; the Activity timeline order row is `20973001`'s; the Files transfer row stays `704b4d95`'s.
- `receipt.md`: `704b4d95`'s receipts are kept whole; the `d60b8f4e` receipt addition and the `7469fe08..20973001` receipt addition are appended once each, then this section.

## Regression first

The new focus regression (edit peer A's row while peer B shares `notif:same`) fails on `d60b8f4e`'s id-only uniqueness guard and passes with the origin-aware guard. It is in `shared/test/timeline.js`.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0), for the suites and the bench.

| Check | Command | Exit |
|---|---|---|
| Regression before the guard fix | `node shared/test/timeline.js` with `d60b8f4e`'s `shared/ui-timeline.js` temporarily restored | 1 (`the same peer keeps focus despite the shared id`) |
| Timeline suite, integrated | `node shared/test/timeline.js` | 0 |
| Adjacent renderer suites | `node shared/test/ui-messages.js` · `node shared/test/ui-feed.js` | 0 · 0 |
| Page scripts | `node shared/test/page-scripts.js` | 0 (`page-scripts: ok`) |
| Benchmark smoke | `BENCH_REPS=1 BENCH_NOTIFS=50 BENCH_TOTAL=350 node mac/bench/notif-history-bench.js 2 2` | 0 |
| Syntax | `node --check` on `shared/timeline.js`, `shared/ui-timeline.js`, `shared/test/timeline.js`, `mac/bench/notif-history-bench.js` | 0 each |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Whitespace | `git diff --check` | 0 |

## Limits

- The DOM is synthetic (node `vm`); no real browser focus, device, screen input or real transfer was used. No Activity page was opened.
- Restored history rows carry no origin (`shared/histkeeper.js` saves no `from`), so two restored rows with one id still share the empty bucket; changing that is persistence work, excluded here.
- The benchmark smoke only checks that the bench runs; it is not a performance assertion, and the Chrome `activity-repaint-bench.js` was not run.
- Superseded in the appended receipts above: `d60b8f4e`'s "not imported `efd95741`" and "one shared-id row ... on a peer switch" notes, and `20973001`'s "`shared/ui-timeline.js` ... not integrated here" note. This integration imports the dedupe and the origin-aware focus guard.
- No push, no device or input, no real clipboard, contacts or signing, no stash, no delegation and no heavy build.

---

# Receipt R2: switched-row focus regression and the two-peer reorder (SubQ writer, review round 2)

- Worktree: `.t3/worktrees/twindesk/t3-8aba84a3-a191ba87ece52965`, at `37ea1a52` (the Activity focus/origin integration reviewed).
- Files: `shared/test/timeline.js`, `docs/tests.md` (the Activity repaint row), this receipt. No runtime file changed: `shared/ui-timeline.js` is untouched (`git status` shows only these two plus this receipt).
- Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version`; the host node is 26.15.0). Logs in `~/orca/tmp/activity-r2-logs`.
- No device or screen input, contacts, signing, stash, push, delegation or heavy build.

## R2 findings and what changed

| Finding | What was wrong | Now |
|---|---|---|
| The switched-row regression focused the sibling | The single-row peer switch block focused the second row (`other`), which the switch never touches, so "the switched row drops focus" was never exercised: the sibling simply kept its focus | It focuses the row that switches (its Copy, left as `Copied`), then asserts the row is rebuilt, `document.activeElement` is the body (focus dropped, not handed on), its Copy is fresh (`Copy`), and its Copy reads the new peer's text, not the old row's. A second phase re-focuses the sibling and switches the other row back, so the stable-position sibling retention is still asserted |
| Mutation isolation | Removing the origin check could go unnoticed if only the shared-id uniqueness check failed | In a disposable copy (`~/orca/tmp/activity-r2-scratch`) with only `d.origin === n.origin` removed from the focus guard, the suite exits 1: `AssertionError [ERR_ASSERTION]: the switched row drops focus instead of handing it on` (`shared/test/timeline.js:966`) |
| No reorder case | The same-id tests edited one peer but never moved the two rows past each other | A new block posts two peers for one id at one time through the real `withMeshPhoneActions(MeshNotifs).remember`/`historyView`, with an identical 400-char preview and distinct suffixes, in the order B,A, focuses B's Copy, then re-posts A so the order is A,B. The paint key is unchanged, so it is the index-wise reconcile: both rows are rebuilt, focus lands on neither peer's Copy (the body), each Copy is fresh, and each reads its own current suffix (A and B respectively), never the other peer's |
| Over-broad retention claims | `docs/tests.md` said an unchanged sibling keeps focus, and attributed the single-row switch to Direct | The row now says the sibling keeps focus only at a stable position, and that a reorder intentionally drops focus. The Direct producer claim is removed: the switch state is built in the test, so no producer is asserted. The old receipt text above is kept as written; this section is its correction |

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| Timeline suite, green | `node shared/test/timeline.js` | 0 |
| Mutant: only `d.origin === n.origin` removed, disposable scratch | the same in `~/orca/tmp/activity-r2-scratch` | 1 (`the switched row drops focus instead of handing it on`) |
| Feed renderer | `node shared/test/ui-feed.js` | 0 |
| Messages renderer | `node shared/test/ui-messages.js` | 0 |
| Syntax | `node --check shared/test/timeline.js` | 0 |
| Doc reachability | `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |
| Whitespace | `git diff --check` | 0 |

## AGENTS.md

No change: no rule became false. This is a test and docs correction; the existing "tests and docs are part of the change" and "read the exit code from the log" rules apply as written.

## Limits

- The DOM is the test's synthetic `vm` harness: it models focus, `contains` and the drop on removal, but it is not real browser focus. No Activity page was opened.
- The two-peer order is asserted through the real Mesh `remember`/`historyView` and `TL.build`, not on a running Mesh session. Direct's own notifs history was not driven, which is why its producer claim was removed rather than restated.
- The mutation was applied only in the disposable scratch copy; the repository's `shared/ui-timeline.js` was never edited, and the green run is the unmutated tree.
- Only the suites above ran, not the full hosted gate or every `shared/test` file.
- The commit is local; nothing is pushed.

---

# Receipt: Activity delta integrated onto the fork head `7c9dc67d`

- Worktree: `.t3/worktrees/twindesk/t3-8d43a2ff-ac02b6b18f8eecf3`, branch `t3/integrate-activity-delta`.
- Base: fast-forward `94eb6cd1..7c9dc67d` on a clean worktree. No push.
- Integrated: `704b4d95..9b554fd0`, two source commits: `37ea1a52` (Mesh Activity origins, focus restoration, Node bench) and `9b554fd0` (focus the switched row, reorder two peers).
- The four JS files are taken exactly from `9b554fd0`: `shared/timeline.js`, `shared/ui-timeline.js`, `shared/test/timeline.js`, `mac/bench/notif-history-bench.js`.
- `docs/tests.md`: the source's Activity repaint row and its new Activity timeline order row; every other row kept as it was in this head, including the Kept history and pins row.
- `receipt.md`: the source delta's receipt block appended once after the existing receipts, then this section.
- No push, signing, stash, delegation, heavy build, device or input.

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; `.node-version` is 22.24.0, the host node is 26.15.0). Exit codes read from the log.

| Check | Command | Exit |
|---|---|---|
| Four JS files equal the source | `git diff --quiet 9b554fd0 -- <each file>` | 0 each |
| Activity fixture | `node shared/test/timeline.js` | 0 |
| Page scripts | `node shared/test/page-scripts.js` | 0 (`page-scripts: ok (the tour offers only the Mac)`) |
| Activity Node bench | `BENCH_REPS=3 node mac/bench/notif-history-bench.js 10 10` | 0 (0 list rebuilds, 0 row replacements, 0 nodes after the first paint) |
| Activity browser bench | `node mac/bench/activity-repaint-bench.js` (900 pushes) | 0 (0 list rebuilds, 0 added/removed, row/button/focus/label kept, live row aged and copied) |

## Limits

- The browser bench drives the installed Chrome with a disposable `--user-data-dir` (mkdtemp, removed after) over synthetic state; no real notification, device or input was used.
- Benchmark counts are the evidence, not the times; wall and CPU numbers depend on the machine's load and are not compared.
- The Node bench ran 100 unchanged pushes over 300 notifications of 600 items with 3 rounds, not the source receipt's 300-push runs.
- Only the suites above ran, not the full hosted gate or every `shared/test` file.
- The commit is local; nothing is pushed.

---

# Receipt: Activity delta integrated onto `ece7f7d5` (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-c8dc0766-64c5d85dd88ee1e3`, branch `t3/activity-delta-integration`.
- Base: fast-forward `94eb6cd1..ece7f7d5` on a clean worktree (no divergence). No push.
- Integrated: `7c9dc67d..379b28f5`, the one commit `379b28f5` ("Integrate the Activity focus and peer origin delta"), which folds `704b4d95..9b554fd0`: `37ea1a52` (Mesh Activity origins, focus restoration, Node bench) and `9b554fd0` (focus the switched row, reorder two peers).
- The four JS files are taken exactly from `379b28f5`: `shared/timeline.js` (`02a84511`), `shared/ui-timeline.js` (`911c0d9c`), `shared/test/timeline.js` (`9d0b6280`), `mac/bench/notif-history-bench.js` (`c83f5b87`).
- `docs/tests.md`: `ece7f7d5`'s rows stay, including the Kept history and pins row with the histkeep merge assertions; at line 230 the source's Activity repaint row replaces the old one and its new Activity timeline order row follows. No other row moved.
- `receipt.md`: `ece7f7d5`'s receipts are the prefix, unchanged; the source delta's receipt block is appended once; this section follows it.
- No new test changes: the R3 test improvement is underway separately. The only test file touched is `shared/test/timeline.js`, and it is the source blob.

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; `.node-version` is 22.24.0, the host node is 26.15.0). Exit codes read from the log.

| Check | Command | Exit |
|---|---|---|
| Four JS files equal the source | `git hash-object <file>` against `git rev-parse 379b28f5:<file>` | equal for each (`02a84511`, `911c0d9c`, `9d0b6280`, `c83f5b87`) |
| Activity timeline fixture | `node shared/test/timeline.js` | 0 |
| Histkeeper fixture | `node shared/test/histkeeper.js` | 0 (`histkeeper: ok`) |
| Fake kept-history unlock, then real `remember`/`historyView` to `TL.build`, two same-id live phones | `node ~/orca/tmp/activity-merge-check/check.js` | 0 (`activity-merge: ok (2 rows, origins phone-b,phone-a)`) |
| Negative control: the same check against `ece7f7d5`'s `shared/timeline.js` | `TL_PATH=.../timeline-base.js node ~/orca/tmp/activity-merge-check/check.js` | 1 (`both phone origins keep a row`, actual one row) |

The scratch check unlocks a temp store holding a newer same-id row with no origin, keeps two live phone rows, posts the same id from both phones through the mesh list's real `remember`, and asserts that `TL.build` over `historyView` keeps two rows with one renderer id and each phone's text.

## Limits

- The DOM in the timeline fixture is synthetic; no browser, device, screen or input was run.
- The scratch check is outside the repo, with synthetic page lists, a temp store and a fake key wrapper; no real notification data or credentials were read or written.
- Only the suites above ran, not the full hosted gate or every `shared/test` file.
- No signing, stash, delegation, heavy build, device or input; the commit is local and nothing is pushed.

---

# Receipt R3: the common 400-character body, correcting R2 (SubQ writer, review round 3)

- Worktree: `.t3/worktrees/twindesk/t3-8aba84a3-a191ba87ece52965`, at `9b554fd0` (`test(activity): focus the switched row and reorder two peers`).
- Files: `shared/test/timeline.js`, `docs/tests.md` (the Activity repaint row), this receipt. No runtime file changed: `shared/ui-timeline.js` is untouched.
- Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version`; the host node is 26.15.0). Logs in `~/orca/tmp/activity-r3-logs`.
- No device or screen input, contacts, signing, stash, push, delegation or heavy build.

## R3 HOLD, and the R2 claim it corrects

R2's reorder used `filler = 'f'.repeat(217)` with the comment `180 + ' \u2014 ' + 217 = the 400-char preview`. That is not what the renderer does. `shared/timeline.js` caps a notification's title at `PREVIEW` (180) and its body at `BODY` (400) independently, and `titleOf()` joins them afterwards. The body was 217 + 1 + 6 = 224 characters, under its own cap, so the two peers' shown previews differed in the suffix: the block never exercised "same shown preview, different suffix". R2's "identical 400-char preview" was wrong.

## What changed

- Both blocks now use `common = 'f'.repeat(400)` as the body before the distinct suffix. The body alone is capped at 400, so the whole shown body is the common part and only `copyText` (capped at `COPY`, 8000) keeps the suffix.
- Single-row switch: asserts the rendered preview is nonempty, the normalized `title` and `body` are nonempty, and `body === common` (the cap, not the suffix); after the switch it asserts the same rendered preview and the same normalized title and body, then that Copy reads the new suffix (`... peer-b`). The sibling and stable-position focus checks stay.
- Reorder: asserts both rendered previews are nonempty and identical, both normalized bodies are the common 400 characters, and every title and body is nonempty; after the reorder it asserts the rendered previews and the normalized title and body (keyed by origin) are unchanged, and each Copy reads its own suffix.

## Exits (read from the logs)

| Check | Command | Exit |
|---|---|---|
| Green | `node shared/test/timeline.js` | 0 |
| Adjacent feed renderer | `node shared/test/ui-feed.js` | 0 |
| Adjacent messages renderer | `node shared/test/ui-messages.js` | 0 |
| Scratch green before the mutants | the same, in `~/orca/tmp/activity-r3-scratch` (the worktree without `.git`) | 0 |
| Mutant: only `a.origin === b.origin` removed from `sameKey` | the same in the scratch copy | 1 (`AssertionError [ERR_ASSERTION]: the switched row is rebuilt`, `shared/test/timeline.js:977`) |
| Mutant: only `d.origin === n.origin` removed from the focus guard | the same in the scratch copy | 1 (`AssertionError [ERR_ASSERTION]: the switched row drops focus instead of handing it on`, `shared/test/timeline.js:978`) |
| Restored scratch green | the same | 0 |

Each mutant was applied alone, run, and then the original `shared/ui-timeline.js` was copied back; the repository's copy was never edited.

## Limits

- The DOM is the test's synthetic `vm` harness: it models focus, `contains` and the drop on removal, but it is not real browser focus. No Activity page was opened.
- Each mutant stops at the first failing assertion in the single-row switch, so the reorder's own assertions were not reached under them; the green run exercises both blocks.
- The scratch copy is the worktree without `.git`; the mutation was applied only there.
- Only `shared/test/timeline.js` and its adjacent renderers `shared/test/ui-feed.js` and `shared/test/ui-messages.js` ran, not the full hosted gate or every `shared/test` file. Rerun on the pinned Node 22.24.0: all three exit 0 (logs in `~/orca/tmp/activity-r3-rerun`).
- The commit is local; nothing is pushed.

---

# Receipt: the Mac updater gives the keyboard back when dismissed (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-77a01db0-9f2dea85b7d51ad0`
- Branch: `t3/mac-updater-focus-restore`, fast-forwarded to local `7c9dc67d` first
- Files: `shared/ui-updater-modal.js`, `shared/test/ui-updater-modal.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)
- Scratch evidence: `~/orca/tmp/tw-updater-focus-4369d374`

## Why

The update dialog is modal and moves the keyboard to Update Now, but dismissing it (Escape,
Remind Me Later, Skip, the backdrop, or starting the update) only set `overlay.hidden = true`.
The focus was left on a control inside the hidden dialog, so the browser dropped it to the
page body: a keyboard user lost their place. The opener must come back, but not at the cost of
a newer modal's focus, and not by guessing a replacement when the opener is gone.

## What changed

`shared/ui-updater-modal.js` (+47/−1):

- `show()` captures `document.activeElement` as `opener` only when the overlay is hidden (the
  first open of that presentation); a later `show()` while it is already up keeps the original.
  A body or non-focusable active element captures nothing.
- `hide()` hides the overlay and calls `restoreOpener()`.
- `restoreOpener()` reads the opener once and clears it. It returns without focusing when the
  element that holds the keyboard now belongs to another shown `[aria-modal="true"]` modal
  (so the Photos viewer underneath does not block the return, but a newer prompt above does),
  when the opener is no longer connected, or when it is disabled or inside `[hidden]`/`[inert]`.
  Otherwise it calls `focus({ preventScroll: true })`, falling back to plain `focus()` only if
  that call throws.
- The update actions, notes rendering and the Tab/Escape containment are unchanged.

`shared/test/ui-updater-modal.js`: the fake document now models parent links, `remove()`,
`contains`, `matches`/`closest`, `isConnected`, layout rects, `blur()` and focus options. New
checks: the opener inside a Photos viewer dialog comes back on Escape with `preventScroll`; a
second `show()` while open does not replace it; a newer modal holding the keyboard keeps it; a
removed opener leaves nothing focused (not its sibling); a control that rejects focus options
still gets the plain focus.

`docs/tests.md`: the Updater modal row states the return, its first-open capture, the
`preventScroll` fallback, the removed/hidden opener behavior and the newer-modal rule.

## Tests (exit read from the log)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version`).

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | baseline `7c9dc67d:shared/ui-updater-modal.js` + the new test, in the scratch copy | 1 (`AssertionError: the keyboard goes back to the opener, not a control of the dialog`) |
| Head | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-updater-modal.js` | 0 (`ui-updater-modal: synthetic releases render their own versions and notes`) |
| Photos viewer under the real prompt | `~/orca/tmp/node-22.24.0/bin/node --test shared/test/ui-media.js` | 0 (29 pass, 0 fail) |
| Syntax | `~/orca/tmp/node-22.24.0/bin/node --check shared/ui-updater-modal.js shared/test/ui-updater-modal.js` (each) | 0 |

The baseline run is a scratch copy only (`git show` of the old updater plus the head test);
no file in this worktree was stashed or reverted.

## Limits

- The updater test runs on a fake document, not real browser focus: `preventScroll` is asserted
  as the option passed, not as an unchanged scroll position.
- The Photos viewer test is a synthetic DOM too; `shared/test/photos-viewer-focus.html` was not
  re-run (optional, not in the gate).
- A control hidden only by CSS (no `hidden`/`inert` ancestor) is not detected; its `focus()`
  would silently do nothing and the body keeps the keyboard, still not an unrelated control.
- No real update, real data, device or screen input, signing, push, stash, delegation or heavy
  build was used.

---

# Receipt: the focus-return guard is covered by the updater fixture (SubQ writer, R2)

- Worktree: `.t3/worktrees/twindesk/t3-77a01db0-9f2dea85b7d51ad0`
- Branch: `t3/mac-updater-focus-restore`, head commit `528e510c` at the start
- Files: `shared/test/ui-updater-modal.js`, `docs/tests.md`, this receipt. No runtime edit:
  `shared/ui-updater-modal.js` is byte-for-byte unchanged (`git diff` on it is empty).

## Finding (R2 HOLD)

The Updater modal row said a hidden opener is skipped, but the fixture never made an opener
unreachable. Deleting the `if (target.disabled || ... closest('[hidden], [inert]')) return;`
guard in `restoreOpener()` still passed every assertion, so the documented behavior was untested.

## What changed (the test, not the page)

`shared/test/ui-updater-modal.js`:

- The fake element carries `inert` and `focusCount`; `focus()` counts its calls. `matches()`
  now treats the `hidden` and `inert` properties as reflected attributes, as a browser does, so
  `closest('[hidden], [inert]')` sees `wrap.hidden = true`, not only `setAttribute`.
- `unreachableCase(name, mutate)` opens the dialog from a fresh button, asserts the dialog took
  the keyboard, mutates the opener, asserts it is still connected, records its focus count,
  hides the dialog, then asserts the count is unchanged and the opener is not the active
  element. Three cases: a hidden ancestor (the connected case, since `isConnected` ignores
  visibility), a disabled control, and an inert subtree.

`docs/tests.md`: the Updater modal row states the three skipped cases and that no focus is
attempted (the fixture counts calls), and records the limit: a fake document without layout,
so only hidden/inert ancestors and `disabled` are modelled and a control hidden only by CSS is
not detected.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0; host node 26.15.0).

| Check | Command | Exit |
|---|---|---|
| Updater suite | `node shared/test/ui-updater-modal.js` | 0 |
| Photos suite (mounts the real updater) | `node --test shared/test/ui-media.js` | 0 (29 tests, 29 pass) |
| Adjacent suites | `node --test shared/test/updater-precedence.js shared/test/ui-glass-updater-banner.js shared/test/web-fork-links.js` | 0 (6 tests, 6 pass) |
| Syntax | `node --check shared/test/ui-updater-modal.js` | 0 |

## Mutants (each applied alone in a disposable scratch, run, reverted)

Scratch: `~/orca/tmp/r2-updater-guard-NqAShM` (copies of the two files; `orig.js` restored after each).
Baseline unmutated scratch exits 0.

| Mutant in `restoreOpener()` | Exit | Caught by |
|---|---|---|
| The whole guard line removed | 1 | `no focus is attempted on an opener with a hidden ancestor` |
| Selector `[hidden], [inert]` → `[inert]` | 1 | `no focus is attempted on an opener with a hidden ancestor` |
| `target.disabled ||` removed | 1 | `no focus is attempted on an opener with a disabled control` |

## Limits

- The fixture is a fake document, not real browser focus: `focusCount` and the active element
  are the fake's own state. It does not prove a native `focus()` on a hidden/inert/disabled
  element is dropped by Chromium; it proves the page does not call `focus()` there.
- No layout: a control hidden only by CSS (no `hidden`/`inert` ancestor) is not modelled.
- No real update, contacts, device or screen input, signing, stash, push, delegation or heavy
  build was used.

---

# Receipt: localized Cancel string coverage in the iOS Files fixture (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-3e6c84f3-5d0a9ce09971195c`
- Branch: `t3/localized-cancel-test-coverage`, base `f44639ed`
- Files: `ios/test/run-files-view.py`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

`run-files-view.py` exercised the Cancel labels only through a stub `tr` that returned the English key, so a localized template, a word order that moves the name, or a `/` inside the ordinal was never run. The shipped catalogs already place the name differently in German and Turkish, and the Chinese ordinal's `/` between place and count is also the path separator the leaf reduction uses. The Turkish ordinal writes a `/` too, but no literal suffix is reachable there, because the ordinal follows the verb.

## What changed

- The harness now defines only the catalog surface (`I18n.shared.text`) and compiles the production `tr`, `trVar` and `plain` extracted from `ios/TwinDesk/Core/I18n.swift`, so substitution, one-pass placeholder filling and `plain()` are the real ones.
- The binary loads each shipped catalog (`Lang/<code>.json`) through `JSONSerialization`, filtered the way production filters empty values, and runs the existing `cancelLabels()` against it for `de`, `es`, `he`, `pt-BR`, `ru`, `tr`, `zh-CN` and `zh-TW`. English stays the empty catalog, so every earlier check is unchanged.
- Per language it checks: both Cancel templates are really translated; the name stays whole and two sends read apart; the placeholders are filled; the numbered template carries its place and count; German puts the name between `Senden von` and `abbrechen`, and Turkish leads with it; a folder path is reduced to its leaf; three whitespace twins get three labels that stay distinct once collapsed; and a literal ordinal-looking name is handled by word order and by the `/` separator (German and Turkish leave no reachable suffix because their ordinal follows the verb; only the Chinese literal is split by the leaf reduction; the trailing-ordinal languages renumber every send).
- Only the map `cancelLabels()` returns is exercised per catalog, not the Cancel Button or its `cancels[rowID] ??` fallback.
- `docs/tests.md` describes the added coverage in the Files page prose and its row. No product file changed.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Files page fixture | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`, 139 `ok:` lines, no `FAIL:`) |

The log is `~/orca/tmp/run-files-view-localized.log`. The measured read counts are unchanged: 30 / 60 leaf reads for 30 / 60 sends, 90 / 180 for the whole list, 60 for 30 colliding sends.

## Limits

- The fixture compiles against recording SwiftUI stubs and reads label strings only: no VoiceOver speech, layout, rendering, device or Split View resize is checked.
- The catalogs are read as files on macOS; no iPhone bundle lookup, language switch or saved preference is exercised.
- Only the Cancel templates are localized here, not every string in the Files page.
- No product edits, no device or screen input, no contacts, no signing, no push, no stash, no delegation and no heavy build were used.

---

# Receipt: exact localized Cancel labels in the iOS Files fixture (SubQ writer, R2)

- Worktree: `.t3/worktrees/twindesk/t3-3e6c84f3-5d0a9ce09971195c`
- Branch: `t3/localized-cancel-test-coverage`, base `5f84e733`
- Files: `ios/test/run-files-view.py`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)
- Review: HOLD on `5f84e733`, scratch `~/orca/tmp/review-245.vX6B7R/`

## Why

The review replaced the three production label templates in `cancelLabels()` with English
interpolation in memory (`Cancel sending \(name)`, `Cancel sending \(name) (\(place) of
\(same))`, `Cancel sending \(leaf(batch)) (\(index + 1) of \(active.count))`). All 139 checks
still passed with exit 0: the catalog checks asserted only generic properties (the name is
contained, the labels are distinct), and the word-order checks called `tr()` directly instead
of reading the map. An English-only template therefore satisfied every localization check.

## What changed

- `exactLabels(code, what, names, expected)` builds the sends, takes the map from
  `cancelLabels()`, asserts `map.count == sends.count` with no rowID missing, then asserts
  `map[rowID] == expected` for every send.
- The expected labels are built in the test from the catalog text with `tr(plainKey, …)` and
  `tr(numberedKey, …)`, not from `cancelLabels()`'s own template choice, so a production
  template replaced by English fails.
- Per language: plain (`report.pdf`); path (`Photos/IMG_0001.HEIC` reduced to its leaf);
  twins (`Q1 notes.txt`, `Q1  notes.txt`, `Q1 notes.txt ` as 1, 2 and 3 of 3, raw spacing
  kept); ordinal order and count (two sends sharing a leaf as 1 of 2 and 2 of 2, oldest
  first); and collision (the reachable literal ordinal suffix, renumbered by place and total
  when the bases collide).
- Only the map is exercised, not the Cancel Button or its `cancels[rowID] ??` fallback.
- `docs/tests.md` prose and row corrected: only the map runs per catalog; German puts the
  name between `Senden von` and `abbrechen`; Turkish leads with it and puts the verb after;
  German and Turkish leave no reachable literal because their ordinal follows the verb; only
  the Chinese reachable literal holds the ordinal's `/`.
- The earlier entry's word-order and slash claims are corrected in place.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Files page fixture | `python3 ios/test/run-files-view.py` | 0 (`files-view: send row and transfer rows passed`, 195 `ok:` lines, no `FAIL:`) |
| Baseline, disposable scratch | the same runner on `~/orca/tmp/cancel-exact.lWYMA2` | 0 (195 `ok:`, no `FAIL:`) |
| English-only mutant, same scratch | three label templates replaced by English interpolation | 1 (74 `FAIL:`, first `FAIL: de: plain row 0 reads exactly Senden von report.pdf abbrechen`) |

Logs: `~/orca/tmp/run-files-view-exact.log`, `~/orca/tmp/cancel-exact-baseline.log`,
`~/orca/tmp/cancel-exact-mutant.log`. The scratch tree is disposable; no product file in the
worktree was edited. The measured read counts are unchanged: 30 / 60 leaf reads for 30 / 60
sends, 90 / 180 for the whole list, 60 for 30 colliding sends.

## Limits

- Only `cancelLabels()`'s map is checked per catalog. The Cancel Button's label and its
  fallback when a rowID is absent are not exercised; the map-count check is what rules out
  relying on that fallback.
- The fixture compiles against recording SwiftUI stubs and reads label strings only: no
  VoiceOver speech, layout, rendering, device or Split View resize.
- The catalogs are read as files on macOS; no iPhone bundle lookup, language switch or saved
  preference is exercised.
- Only the Cancel templates are localized here, not every string in the Files page.
- No product edit, device or screen input, contacts, signing, stash, push, delegation or
  heavy build was used.

---

# Receipt: independent expectations for the localized Cancel labels (SubQ writer, R3 HOLD)

- Worktree: `.t3/worktrees/twindesk/t3-3e6c84f3-5d0a9ce09971195c`
- Branch: `t3/localized-cancel-test-coverage`, base `2c3628f9`
- Files: `ios/test/run-files-view.py`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why (R3 HOLD)

At `2c3628f9` the expected labels and the literal-suffix derivation called the production `tr`
(extracted from `I18n.swift` into the harness). Replacing `I18n.swift:104`
(`let s = I18n.shared.text(text)`) with `let s = text` made the actual label and the expectation
English together, so every catalog check still passed. Reproduced below: the `2c3628f9` runner
on that mutant exits 0 (203 ok, more than the 195 of the green run because the English word order
also makes the German and Turkish collision checks reachable), which is the HOLD.

## What changed

- `ios/test/run-files-view.py`: `catalogText(key)` reads the raw catalog template
  (`I18n.shared.catalog[key] ?? key`, the same resolution `text()` does), and `fill(template,
  vars)` substitutes `{placeholders}` once, left to right, in the test. `plainLabel`,
  `numberedLabel` and `literalSuffix` now use those, so the expectation no longer moves when
  `tr` changes. The actual side stays the production `tr`: `cancelLabels()` is compiled from
  `FilesView.swift` and runs the real `tr` extracted from `I18n.swift`. The two "the catalog
  translates the template" checks read `catalogText` instead of the harness stub's `text`.
- `docs/tests.md`: the Files page prose and its row now say the expectation is filled from the
  raw catalog template by the test, independently of `tr`, so a `tr` that returns its key fails.
- No runtime file changed: `I18n.swift`, `FilesView.swift` and the catalogs are untouched.

## Tests (exit read from the log)

The runner compiles the harness with `xcrun swiftc` and runs it.

| Check | Tree | Exit |
|---|---|---|
| Green, changed runner | this worktree | 0 (`files-view: send row and transfer rows passed`, 195 ok, 0 FAIL) |
| HOLD: old runner `2c3628f9` + `let s = text` | `~/orca/tmp/r3-cancel-hold` | 0 (203 ok, 0 FAIL; the expectation followed the mutant) |
| Mutant A: `let s = text` at `I18n.swift:104` | `~/orca/tmp/r3-cancel-mutA` | 1 (74 FAIL, first `FAIL: de: plain row 0 reads exactly Senden von report.pdf abbrechen`) |
| Mutant B: `cancelLabels()` templates replaced by English interpolation | `~/orca/tmp/r3-cancel-mutB` | 1 (74 FAIL, same first failure) |

Logs: `~/orca/tmp/r3-cancel-baseline.log`, `~/orca/tmp/r3-cancel-hold.log`,
`~/orca/tmp/r3-cancel-mutA.log`, `~/orca/tmp/r3-cancel-mutB.log`.

Each mutant was applied alone in its disposable scratch copy and discarded with the tree; the
worktree never held either mutation. Row ID coverage (`map.count == sends.count`, no rowID
missing) and the ordinal checks (three twins as 1..3 of 3, shared leaves as 1 and 2 of 2) are
unchanged.

## Limits

- The fixture compiles against recording SwiftUI stubs and reads label strings only: no
  VoiceOver speech, layout, rendering, device or Split View resize.
- `fill` is a simple one-pass substitution for these two templates, not a general
  reimplementation of `tr`: no `plain()` of non-string values, and the catalog fallback is the
  key itself (these keys carry no `|`). The actual side remains the production code.
- Only the Cancel templates are localized, and only the map is exercised, not the Cancel
  button or its fallback.
- No device or screen input, contacts, real data, signing, stash, push, delegation or heavy
  build was used.

---

# Receipt: integrate the localized iOS Files catalog regression onto d5052b40 (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-5a746150-47a3d857461de799`
- Branch: `t3/ios-files-catalog-regression`, base `d5052b40` (fast-forwarded from `94eb6cd1`)
- Source: net `f44639ed..765d2f24` (`5f84e733`, `2c3628f9`, `765d2f24`)
- Files: `ios/test/run-files-view.py`, `docs/tests.md`, this receipt

## What changed

- `ios/test/run-files-view.py` is byte-identical to `765d2f24` (sha256 `93c4783c6886ad428b4bdeef3ac19a8dac3f29b80e12a2a81d720d3350d0c8bd`).
- `docs/tests.md`: only the two Files page lines from the net diff (the prose paragraph and its table row). Every other fork doc line is unchanged.
- `receipt.md`: the source receipt delta appended once, after the existing receipts, then this integration receipt.

## Tests (exit read from the log)

Pinned Node `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version` 22.24.0).

| Check | Command | Exit |
|---|---|---|
| Files page fixture | `python3 ios/test/run-files-view.py` | 0 (195 `ok:`, 0 `FAIL:`) |
| Files page typecheck | `python3 ios/test/run-files-transfer-typecheck.py` | 0 |
| iOS i18n | `~/orca/tmp/node-22.24.0/bin/node shared/test/ios-i18n.js` | 0 (1195 texts in 8 languages) |

Logs: `~/orca/tmp/run-files-view-integrated.log`, `~/orca/tmp/run-files-transfer-typecheck-integrated.log`, `~/orca/tmp/ios-i18n-integrated.log`.

## Limits

- The source range was integrated as a net diff onto a newer base; the three source commits were not replayed individually.
- No mutant was re-run here: the source receipts' mutant evidence is inherited, not re-derived.
- `run-files-view.py` compiles against recording SwiftUI stubs and reads label strings only: no VoiceOver speech, layout, rendering, device or Split View resize.
- The catalogs are read as files on macOS; no iPhone bundle lookup, language switch or saved preference is exercised.
- No push, signing, stash, heavy build, device or screen input, contacts or delegation was used.

---

# Receipt: Mesh remember/historyView → HistoryKeeper.unlock → TL.build (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-eff25edc-c96e72562b97fb42`, branch `t3/mesh-historykeeper-test`.
- Base: fast-forward `94eb6cd1..7dade3e6` on a clean checkout (no divergence). No push.
- Integrated from `~/orca/tmp/twindesk-mesh-histkeeper-handoff/handoff.js`: a compact version of its one test, in `shared/test/histkeeper.js`, reusing that file's fake AES `wrap`, temp store and `HistoryKeeper` fixture and the existing `MeshNotifs` + `withMeshPhoneActions` pattern from `shared/test/timeline.js`. No new file, no runner, no dependency.
- The block posts one notification id live from two phones while a kept row with that id and a newer time is in the store, unlocks as Activity's page does, then builds Activity rows with `TL.build` over the real `historyView()`. It asserts: constructing the keeper opens no kept item and the unlock does; both live rows stay in the Mesh list as the same objects; `historyView` returns them; Activity shows one row per phone with each phone's Copy text; and the kept row replaces or duplicates none.
- `docs/tests.md`: one new row, `Mesh kept-history unlock into Activity`, marked existing because it runs in the hosted gate as part of `shared/test/histkeeper.js`.
- No runtime file changed (only `shared/test/histkeeper.js`, `docs/tests.md`, this receipt).

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; `.node-version` is 22.24.0, the host node is 26.15.0). Exits read from the logs in `~/orca/tmp/tw-integrate-verify/logs`. The baseline runs export the checkout with `git archive` into a scratch tree and swap only the named file; the checkout itself was never edited for them.

| Check | Selected file | Exit | First failure |
|---|---|---|---|
| Combined, current tree | none | 0 | — (`histkeeper: ok`) |
| Isolated baseline: old timeline | `ece7f7d5:shared/timeline.js` (`796e737826bf`) | 1 | `Activity shows one row per phone` (actual `[undefined]`, expected `['phoneA','phoneB']`) |
| Isolated baseline: old keeper | `48d85ba7:shared/histkeeper.js` (`66d9986eeeca`) | 1 | `both same-id live rows stay in the Mesh list` (`1 !== 2`) |
| Combined again, both restored | none | 0 | — (`histkeeper: ok`) |
| Adjacent Activity fixture | `node shared/test/timeline.js` | 0 | — |
| Adjacent Mesh notification wiring | `node shared/test/notif-quiet-wiring.js` | 0 | — |
| Syntax | `node --check shared/test/histkeeper.js` | 0 | — |

Current blobs for reference: `7dade3e6` timeline `02a845118d88`, keeper `080ddc1d80a7`; `ece7f7d5` timeline `796e737826bf`, keeper `080ddc1d80a7`; `48d85ba7` timeline `796e737826bf`, keeper `66d9986eeeca`.

## Limits

- The Mesh instances, page lists and kept provider are synthetic (AES with an in-memory key); no keychain, OS store, real notification, device or screen input was touched.
- The baselines swap one file in a scratch export, so they prove this fixture's assertions against those two revisions, not a full merge of either branch.
- Only the suites above ran, not the full hosted gate or every `shared/test` file.
- No signing, stash, push, delegation, device or heavy build; the commit is local.

---

# Receipt R2: integrate the Mesh kept-history origin pairing onto efb32e1a (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-b0e1e6ca-4310a6a862f9e8a9`, branch `t3/integrate-r2-swapped-origin-tests`.
- Base: fast-forward `94eb6cd1..efb32e1a` on a clean checkout (no divergence). No push.
- Integrated net `7dade3e6..92f7d91f` with `git diff -U1`, `receipt.md` excluded from the patch and its delta appended once above. `shared/test/histkeeper.js` ended at `5e7b29dd`, the exact `92f7d91f` blob. `docs/tests.md`: one new row, `Mesh kept-history unlock into Activity`.
- Why R2: `e7cdc16f` asserted the Activity rows as two separate sorted lists, origins (`['phoneA','phoneB']`) and Copy texts (`['A live\nlive A','B live\nlive B']`). Sorting each list on its own discards which row carried which origin, so a display bug that swaps the two origins between rows still passes both assertions. `92f7d91f` pairs each row's `[meta.origin, copyText]` and sorts the pairs, so a swapped origin fails.
- No runtime file changed (only `shared/test/histkeeper.js`, `docs/tests.md`, this receipt).

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; `.node-version` is 22.24.0, the host node is 26.15.0). Exits read from the logs in `~/orca/tmp/tw-r2-integrate/logs`.

| Check | Tree | Exit | First failure |
|---|---|---|---|
| `node shared/test/histkeeper.js` | checkout | 0 | — (`histkeeper: ok`) |
| `node shared/test/timeline.js` | checkout | 0 | — |
| `node shared/test/notif-quiet-wiring.js` | checkout | 0 | — (`notif-quiet-wiring ok`) |
| New test, no mutation | scratch export of HEAD + integrated test | 0 | — |
| Old test (`e7cdc16f`), no mutation | scratch export of HEAD + old test | 0 | — (`histkeeper: ok`) |
| New test, swapped-origin control | same, `shared/timeline.js` maps `phoneA`→`phoneB` and back at row build | 1 | `Activity shows one row per phone, each with its own Copy text` (actual `['phoneA','B live\nlive B']`, expected `['phoneA','A live\nlive A']`) |
| Old test, swapped-origin control | same mutation, `e7cdc16f` assertions | 0 | — (missed the swap: `histkeeper: ok`) |

## Limits

- The control swaps origins in a scratch export at `TL.build`'s row construction only; it proves the two assertion styles against that one mutation, not every possible origin/body mismatch.
- The Mesh instances, page lists and kept provider are synthetic (AES with an in-memory key); no keychain, OS store, real notification, device or screen input was touched.
- Only the suites above ran, not the full hosted gate or every `shared/test` file.
- No signing, stash, push, delegation, device or heavy build; the commit is local.

---

# Receipt: outbox Remove names and focus across a redraw (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-f1517c5f-322c0e4244a973a8`
- Branch: `t3/mac-outbox-remove-focus`, base `704b4d95`
- Files: `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

`704b4d95` gave each Pause and Resume its own accessible name and kept focus on the same transfer across a redraw. The outbox's Remove buttons were left as every row reading just `Remove`, and a redraw only restored focus to a Resume: a Remove focused when the list redrew was dropped with its row.

## What changed

- `shared/ui-outbox.js`: each Remove keeps its visible `Remove` text and its `api.forgetSend(e.id)` click, and gets an `aria-label` from the existing translated `Remove {name}` entry. The name is the row's leaf file name or `{count} file(s)`, never a path or an id. Its ordinals use `ordinalLabels` over every row, waiting and paused, since Remove is on every row; Resume's own numbering (paused rows only) and behavior are unchanged.
- The redraw remembers the focused action as well as the entry (`resumeSend` or `forgetSend`) and restores that same action of that same entry with `focus({ preventScroll: true })`. No other entry, and no other action of the same entry, is a fallback. `dataset.forgetSend` carries the id.
- `shared/test/ui-files-transfer-focus.js`: regression checks first for mixed waiting/paused duplicate names, whitespace normalization, same-entry-and-action focus after a redraw and a reorder, disappearance, no scroll jump, and each catalog's translated Remove template.
- `docs/tests.md`: the Files transfer focus row now covers Remove and its receipt.

## Exits (read from the logs, Node v26.15.0)

| Check | Exit |
|---|---|
| `node shared/test/ui-files-transfer-focus.js`, this tree | 0 (`ui-files-transfer-focus: Pause, Resume and Remove keep their own transfer across a redraw`) |
| the same test against `704b4d95`'s `shared/ui-outbox.js` | 1 (`mixed waiting and paused duplicate names still get three different Remove names`, 1 !== 3) |
| the same test against a disposable copy with the Remove names fixed and the old Resume-only focus restore | 1 (`a redraw keeps the focus on the same entry’s Remove`) |
| `node shared/test/outbox.js` | 0 (`outbox: ok`) |
| `node shared/test/i18n.js`, `i18n-mac.js`, `mac-i18n.js` | 0 each |
| `node --check shared/ui-outbox.js`, `node --check shared/test/ui-files-transfer-focus.js` | 0 each |

The red runs used disposable copies of the test and the outbox in the session temp directory; they were deleted and are not committed. The suite stops at its first failing assertion.

## Limits

- The DOM is synthetic (node `vm`), not a real browser: no VoiceOver or TalkBack, so the assertions read `aria-label` and the fallback text, not a platform accessibility tree.
- The outbox is mounted once; it is mode-independent. Pause in `mac/ui-files.js` is not touched by this change.
- The red focus run used a hybrid copy (new names, old focus restore), because the suite stops at the first failing assertion; it was deleted and is not committed.
- No real file transfer, device or screen input, contact, signing, stash, push, delegation or heavy build was used. Nothing is pushed.

# Receipt: outbox Remove regression in the real browser fixture (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-63fb38b8-e851c8b6210847cb`
- Branch: `t3/files-transfer-remove-regression`, fast-forwarded from `94eb6cd1` to `b0c0f12d` (the worktree was clean)
- Files: `shared/test/files-transfer-focus.html`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

`b0c0f12d` names each outbox Remove and restores the same action of the same entry after a redraw, and `shared/test/ui-files-transfer-focus.js` checks it in a synthetic DOM. The optional page from `~/orca/tmp/outbox-remove-dom.7SHZLK/shared/test/files-transfer-remove-focus.html` proved the same in a real browser DOM but duplicated its whole UI kit and outbox mount. This task folds those Remove cases into the existing Files transfer browser fixture so the real `mac/ui-files.js` page and the one harness are reused.

## What changed

- `shared/test/files-transfer-focus.html`: kept the four existing records per mode (Pause, its scroll, Resume, its scroll) and added six Remove records per mode, using the existing `record`, `render`, `state`, `entry`, `mount` harness:
  - mixed waiting and paused duplicate names get three different Remove names, numbered over every row, not an id, and each Remove forgets its own entry;
  - whitespace twins (`Q1 notes.txt` beside `Q1  notes.txt`) get two names while each keeps its raw spacing;
  - a name already ending like an ordinal (`dup.txt (1 of 2)`) beside two `dup.txt` rows still leaves three names, all renumbered `1 of 3`..`3 of 3`;
  - after a redraw the exact new Remove of the same entry has focus and still forgets it;
  - a Remove focused below the fold, then scrolled out of view, stays at `scrollTop` 0 across a redraw, keeps the focus, and still forgets its entry;
  - when the focused entry is gone, no other transfer gets the focus.
- `docs/tests.md`: the Files transfer focus in a real browser row now records the Remove coverage and the two runtime verdicts.
- No runtime file is edited.

## Exits (read from the logs, local Chrome headless on macOS, Node v26.15.0)

| Check | Exit |
|---|---|
| `"Google Chrome" --headless=new ... --dump-dom "file://$PWD/shared/test/files-transfer-focus.html"`, `b0c0f12d` tree | Chrome 0; `#summary` `PASS - 20 passed, 0 failed` |
| the same page against `704b4d95`'s `shared/ui-outbox.js` in a disposable tree | Chrome 0; `#summary` `FAIL - 10 passed, 10 failed` (both modes: duplicate Remove names collapse to `Remove`, whitespace twins to one, the ordinal collision to one, and the redraw loses the Remove focus) |
| `node shared/test/ui-files-transfer-focus.js` | 0 |

Headless Chrome exits 0 whether the page passes or fails; the verdict is the `#summary` line of the dumped DOM. The red run used a disposable tree under `~/orca/tmp` with the page and `704b4d95`'s `shared/ui-outbox.js` (`mac/ui-files.js` is identical between the two commits); it is not committed.

## Limits

- The browser is headless Chrome over `file://`; no accessibility tree is read, so names come from `aria-label` and the fallback text.
- Row heights are the page's own CSS, so the exact `scrollTop` numbers are that layout's; the check asserts 0 versus non-zero, not a shipping-window number.
- The UI kit is a stand-in, and the outbox sits inside the Files page, so the records run in both Direct and Multi-device even though the outbox is mode-independent.
- No real file transfer, device or screen input, contact, signing, stash, push, delegation or heavy build was used. Nothing is pushed.

# Receipt: exact Remove ordinals and per-row Remove clicks in the browser fixture

- Worktree: this one (`t3-1dd53fe9-9b2a81d5e109ce48`)
- Branch: `t3/tighten-file-transfer-remove-tests`, fast-forwarded from `94eb6cd1` to `00789297` (the worktree was clean)
- Files: `shared/test/files-transfer-focus.html`, the Files transfer focus in a real browser row in `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

The Remove cases accepted any ordinal from 1 to 3 for every row (`/[123] of 3/`), so a page that rotated the numbers between rows still passed, and only the mixed and ordinal-collision examples clicked anything. The whitespace twins were never clicked.

## What changed

- `shared/test/files-transfer-focus.html`:
  - `removeOrdinals` reads the trailing `(n of m)` from each Remove's collapsed name, and `eqList` compares the whole list, so each row must carry its own display position: `1 of 3`, `2 of 3`, `3 of 3` (and `1 of 2`, `2 of 2` for the twins).
  - `forgetByClick` clicks one row's Remove, requires exactly one `forgetSend`, and returns its id. Every example loops its rows and asserts the exact id: `r1`, `r2`, `r3`; `n1`, `n2`; `od0`, `od1`, `od2`.
  - The records and the other assertions are unchanged. No runtime file is edited.

## Exits (read from the logs, local Chrome headless on macOS)

| Check | Exit |
|---|---|
| headless Chrome `--dump-dom` on `file://$PWD/shared/test/files-transfer-focus.html`, this tree | Chrome 0; `#summary` `PASS - 20 passed, 0 failed` |
| the same page in a disposable tree with `shared/ui-outbox.js` ordinals rotated (`index: n` → `(n % total) + 1`, `index: i + 1` → `((i + 1) % labels.length) + 1`) | Chrome 0; `#summary` `FAIL - 14 passed, 6 failed`, one per mode per example, each on the exact-position ordinal (`expected ["1 of 3","2 of 3","3 of 3"], got ["2 of 3","3 of 3","1 of 3"]`; twins `expected ["1 of 2","2 of 2"], got ["2 of 2","1 of 2"]`) |
| `node shared/test/ui-files-transfer-focus.js` | 0 (`ui-files-transfer-focus: Pause, Resume and Remove keep their own transfer across a redraw`) |

Headless Chrome exits 0 whether the page passes or fails; the verdict is the `#summary` line of the dumped DOM. The rotated run used a disposable tree under `~/orca/tmp` (the page plus copies of `mac/ui-files.js` and the rotated `shared/ui-outbox.js`); it was deleted and is not committed.

## Limits

- The browser is headless Chrome over `file://`; no accessibility tree is read, so names come from `aria-label` and the fallback text.
- The UI kit, the batches and the outbox entries are stand-ins, and row heights are the page's CSS: the exact `scrollTop` numbers are that layout's, not the shipping window's.
- The records run in both Direct and Multi-device even though the outbox is mode-independent.
- No device or screen input, real data, contact, signing, stash, push, delegation or heavy build was used. Nothing is pushed.

---

# Receipt: Remove accessibility/focus integrated onto 766c7c53 (SubQ)

- Worktree: this one (`.t3/worktrees/twindesk/t3-b7a0d473-7b353bf6cf155d55`), branch `t3/remove-accessibility-focus-changes`
- Base: fast-forwarded from `94eb6cd1` to `766c7c53` (the worktree was clean)
- Source: `d31730f1..afc65d7c`, one commit, `afc65d7c` ("Isolate Remove accessibility/focus changes from the held Direct bridge")
- Direction: local integration only. Nothing is pushed, merged or released.

## Why

The Remove naming and same-action focus restore were reviewed on their own, while the Direct bridge and the encryption switch stay held. This integration brings only the Remove work onto `766c7c53`, so Mesh gets it without either held change.

## What changed

- `shared/ui-outbox.js`: taken from `1198b068` and verified byte-for-byte (`git diff --quiet 1198b068 -- shared/ui-outbox.js` exits 0). Each Remove keeps its visible `Remove` text and its `api.forgetSend(e.id)` click, gets an `aria-label` from the translated `Remove {name}` entry numbered over every row (waiting and paused), and a redraw restores the same action of the same entry with `focus({ preventScroll: true })`.
- `shared/test/ui-files-transfer-focus.js`: taken from `1198b068`, verified byte-for-byte. That copy leaves out the Encrypt file transfers block (12 lines), which belongs to the held encryption switch ancestor; `afc65d7c`'s copy still carried it.
- `shared/test/files-transfer-focus.html`: taken from `1198b068`, verified byte-for-byte.
- `docs/tests.md`: only the two Files transfer rows were updated ("Files transfer focus and labels on the Mac", "Files transfer focus in a real browser"). Exactly lines 397-398 differ from the fork's; every other line is unchanged.
- `receipt.md`: the three Remove-only delta receipts carried above, and this receipt. The staging receipt in `afc65d7c` is not carried; it names another worktree and base, and this receipt replaces it.

## Not changed (held)

- **Encryption switch ancestor:** the Encrypt file transfers row and switch checks are not in this change.
- **Direct bridge pending:** `mac/preload-control.js` still does not export `pauseSend`, `resumeSend` or `forgetSend`, so in Direct the Files Pause, Resume and Remove controls stay unbound. No Direct bridge is claimed working.
- Sender and outbox logic: `shared/outbox.js` and `shared/test/outbox.js` are unchanged.
- Mesh routing: `shared/filedrop-mesh.js` and `shared/test/filedrop-mesh.js` are unchanged.

## Exits (read from the logs, pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0)

| Check | Exit |
|---|---|
| `node shared/test/ui-files-transfer-focus.js` | 0 (`ui-files-transfer-focus: Pause, Resume and Remove keep their own transfer across a redraw`) |
| headless Chrome `--headless=new --dump-dom` on `file://$PWD/shared/test/files-transfer-focus.html`, disposable `--user-data-dir` | Chrome 0; `#summary` `PASS - 20 passed, 0 failed` |
| `node --check shared/ui-outbox.js` | 0 |
| `node --check shared/test/ui-files-transfer-focus.js` | 0 |
| `git diff --check` | 0 |

Logs: `~/orca/tmp/remove-focus-integration/` (`node-focus.log`, `node-focus.exit`, `chrome-dom.html`, `chrome-err.log`, `chrome.exit`). Headless Chrome exits 0 whether the page passes or fails; the verdict is the `#summary` line of the dumped DOM.

## Limits

- The red-run evidence in the carried receipts and in the two coverage rows is inherited from those reviewed runs; it was not re-run here.
- Direct bridge pending (see above); the fixtures stub the API, so they cannot prove it.
- The Node fixture's DOM is synthetic (`vm`), not a real browser: no accessibility tree, no device input.
- The browser run is headless Chrome over `file://` with a disposable profile: names come from `aria-label` and text, never an accessibility tree. The UI kit, batches and outbox entries are stand-ins, and row heights are the page's CSS, so the exact `scrollTop` numbers are that layout's, not the shipping window's.
- The outbox is mounted once in the Node fixture; the browser records run in both Direct and Multi-device even though the outbox is mode-independent.
- No real file transfer, data, contact, device or screen input, signing, stash, push, delegation or heavy build was used. The only Git action is a local commit.

---

# Receipt: hide the inert Encrypt file transfers row in Multi-device (R1)

- Worktree: `.t3/worktrees/twindesk/t3-7b059b92-8ec69f94b0708fd4`
- Branch: `t3/hide-mesh-encrypt-switch`, fast-forwarded `94eb6cd1 -> efb32e1a`
- Files: `mac/ui-files.js`, `shared/test/ui-files-transfer-focus.js`, `docs/tests.md`,
  `docs/mesh.md`, this receipt

## What changed

- `mac/ui-files.js`: in the page's render, beside the existing `inMesh` guard, `encryptRow.hidden = inMesh`.
  Unencrypted transfers (`fxPlain`) stay one-to-one only and Multi-device's file engine has no plain
  key (`docs/mesh.md`), so the switch could not change anything in Multi-device. Direct keeps the row,
  the switch, its hint and its `api.setFiles({ plain: !v })` behavior unchanged.
- `shared/test/ui-files-transfer-focus.js` (existing fixture, rendered in Direct and Multi-device):
  the Encrypt file transfers row is found in both modes, is hidden only in Multi-device, and its
  switch is on by default and off when `files.plain` is true, with the row still shown in Direct.
- `docs/tests.md`: the Files transfer focus coverage row names the new assertion.
- `docs/mesh.md` line about `fxPlain`: adds that the Mac Files page hides the switch in Multi-device.
- No IPC, settings, protocol or transport change.

## Tests (exit read from the log)

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `node shared/test/ui-files-transfer-focus.js` | 1 (AssertionError: `Multi-device: the Encrypt file transfers row is hidden`, false !== true) |
| Same fixture after the fix | `node shared/test/ui-files-transfer-focus.js` | 0 |
| Same fixture, pinned Node | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 0 (Node v22.24.0, `.node-version` 22.24.0) |
| Files long names | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-narrow.js` | 0 (3 pass, 0 fail) |

## Limits

- Visibility is asserted on the synthetic DOM in `shared/test/ui-files-transfer-focus.js` with
  synthetic state; no real browser layout, paint or screen reader was exercised.
- No real file transfer, device or screen input, contacts, signing, push, stash, delegation or
  heavy build was used. The only Git action is a local commit.

---

# Receipt: hide the inert Encrypt file transfers row before the first render (R2)

- Worktree: `.t3/worktrees/twindesk/t3-aefeb79f-366e7e60d55ffd96`
- Branch: `t3/mesh-encrypt-row-visibility`, fast-forwarded `94eb6cd1 -> d31730f1`
- Files: `mac/ui-files.js`, `shared/test/ui-files-transfer-focus.js`, `docs/tests.md`, this receipt

## What changed

- `shared/test/ui-files-transfer-focus.js` (existing fixture, Direct and Multi-device): before the
  page's first state render, the Encrypt file transfers row is found and asserted hidden in
  Multi-device and shown in Direct. The later checks reuse the same lookups; nothing else moved.
- `mac/ui-files.js`: `encryptRow.hidden` is set where the row is constructed, from the existing
  `UI.inMesh` guard (`!!(UI.inMesh && UI.inMesh())`). The render keeps the same value but writes it
  only when it differs. Unencrypted transfers (`fxPlain`) are one-to-one only, and Multi-device's
  file engine has no plain key (`docs/mesh.md`), so the switch could not change anything there.
  The window's mode is fixed for its life (`multi.json` is read at start; turning Multi-device on
  restarts), so the construction value cannot change later. Direct keeps the row, the switch, its
  hint and its `api.setFiles({ plain: !v })` behavior.
- The bug this closes: Search indexes a page by its rows and can read a page that never rendered
  (its Settings tab was remembered while another page opened). A row hidden only in the render was
  still offered in Multi-device until the first files state arrived.
- `docs/tests.md`: the Files transfer focus coverage row says the Encrypt row is checked before the
  first render and after it.
- No transport, settings, permissions, IPC or Search change.

## Tests (exit read from the log)

Pinned Node `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, `.node-version` 22.24.0).

| Check | Command | Exit |
|---|---|---|
| Regression before the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` in a scratch copy (`~/orca/tmp/r2-pre-fix`) of the `d31730f1` page plus the new test | 1 (AssertionError: `Multi-device: before the first render the Encrypt file transfers row is hidden`, false !== true) |
| Files transfer focus, after the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 0 |
| Files long names | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-narrow.js` | 0 (3 pass, 0 fail) |
| Search index (focused Search) | `~/orca/tmp/node-22.24.0/bin/node shared/test/search.js` | 0 (`search: ok`) |
| Search opens a gear (focused Search) | `~/orca/tmp/node-22.24.0/bin/node shared/test/search-opens-gear.js` | 0 (4 pass, 0 fail) |

Logs: `~/orca/tmp/r2-encrypt-row-pre-render/{pre-fix,files,files-narrow,search,search-opens-gear}.log`.

## Limits

- Visibility is asserted on the synthetic DOM in `shared/test/ui-files-transfer-focus.js` with
  synthetic state; no real browser layout, paint, screen reader or Search dialog was exercised.
  The Search consequence is covered only by the row-visibility assertion, since Search was not
  changed and its tests read synthetic pages.
- The pre-fix run used a scratch copy outside the worktree, which never held the old code.
- No real data or file transfer, device or screen input, contacts, signing, push, delegation,
  stash or heavy build was used. The only Git action is a local commit.

---

# Receipt: integrate the Mesh Encrypt switch visibility onto e4e79b65 (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-b1b273ca-8eca41f575676ebf`, branch `t3/mesh-switch-visibility`.
- Base: fast-forward `94eb6cd1 -> e4e79b65` on a clean checkout. No push.
- Applied only `efb32e1a..981e48c1` (`d31730f1`, `981e48c1`): the Encrypt file transfers row is hidden in
  Multi-device, where the file engine has no plain key, and hidden when the row is built so Search
  cannot offer a page that never rendered.

## What changed

- `mac/ui-files.js`: exactly `981e48c1`'s copy (2f683765), the construction-time hide plus the
  render writing only a differing value.
- `shared/test/ui-files-transfer-focus.html`'s Node fixture `shared/test/ui-files-transfer-focus.js`:
  every Remove check from `e4e79b65` is kept, and the Encrypt block (before the first render and
  after it, both modes, the switch following `files.plain` in Direct) is added.
- `docs/tests.md`: the shared Files transfer focus row keeps the Remove claim and adds the Encrypt
  claim; the browser row keeps `e4e79b65`'s Remove text.
- `docs/mesh.md`: the `fxPlain` line says the Mac Files page hides the switch in Multi-device.
- `receipt.md`: the earlier receipts are unchanged; the R1 and R2 source receipts are appended once,
  then this receipt.
- No preload, sender, IPC or transport change.

## Exits (read from the logs, pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0)

| Check | Exit |
|---|---|
| `node shared/test/ui-files-transfer-focus.js` | 0 (`ui-files-transfer-focus: Pause, Resume and Remove keep their own transfer across a redraw`) |
| `node shared/test/ui-files-narrow.js` | 0 (3 pass, 0 fail) |
| `node shared/test/search.js` | 0 (`search: ok`) |
| headless Chrome `--headless=new --dump-dom` on `file://$PWD/shared/test/files-transfer-focus.html`, disposable `--user-data-dir` | Chrome 0; `#summary` `PASS - 20 passed, 0 failed` |

Logs: `~/orca/tmp/mesh-switch-integration/` (`ui-files-transfer-focus.log`, `ui-files-narrow.log`,
`search.log`, `chrome-dom.html`, `chrome-err.log`, `*.exit`). Headless Chrome exits 0 whether the page
passes or fails; the verdict is the `#summary` line of the dumped DOM.

## Limits

- The Node fixture's DOM is synthetic (`vm`), not a real browser: no accessibility tree, no device
  input. The browser run is optional and manual, headless Chrome over `file://` with a disposable
  profile; the UI kit, batches and outbox entries are stand-ins.
- **Direct bridge pending:** `mac/preload-control.js` still does not export `pauseSend`, `resumeSend`
  or `forgetSend`, so in Direct the Files Pause, Resume and Remove controls stay unbound. No Direct
  bridge is claimed working. The fixtures stub the API, so they cannot prove it.
- The red-run evidence in the appended source receipts is inherited from those reviewed runs; it was
  not re-run here.
- No real file transfer, data, contact, device or screen input, signing, stash, push, delegation or
  heavy build was used. The only Git action is a local commit.

---

# Owner coordination rule (Dec 15 2026 5:34 PM ET)

- Writers: 6–8 SubQ writers run in parallel.
- Reviewer: exactly one Astra reviewer, and only for major changes: a new feature;
  protocol or transport; security or permissions; data storage or migration; build or
  signing; or more than about 150 changed lines.
- Queue: extra existing reviewers finish their current review, then retire without
  replacement.
- Small fixes (copy, a layout tweak, a one-file fix) merge on the suite plus `receipt.md`
  gates, without Astra review.
- Unchanged: the fork-only strict fast-forward rule and the keychain-gate hold.

### 2026-12-15, 5:35 PM ET — TwinDesk worker models

The owner reserved a single Astra reviewer for major changes. All other workers,
including writers, fixers, small-change checkers and auditors, use SubQ Savant
(`opencode-go/subq-savant-1.4-free`) or Muse 1.3 on OpenCode. Start no new
Astra, Claude or Gemini helpers. Let existing extra helpers finish their current
work, then retire them. Assign any further non-review work to SubQ or Muse.

Correction to the Files integration receipt for `8e7c2a1e`: the browser
fixture is `shared/test/files-transfer-focus.html`. Its paired Node fixture
is `shared/test/ui-files-transfer-focus.js`.

---

# Receipt R4: Search offers the Encrypt row only in Direct (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-00225bd9-3e8157cf7e6a6c99`, branch `t3/search-encrypt-regression`.
- Base: fast-forward `94eb6cd1..b65ac253` on a clean checkout. No push.
- Change: one regression added to the existing `shared/test/ui-files-transfer-focus.js` fixture. It mounts the real `mac/ui-files.js` with `td.tab.files` remembered as Settings and with no state rendered, then runs the real `shared/search-index.js` and `shared/ui-search.js` collector. Search for "encrypt" offers `Encrypt file transfers` in Direct and not in Multi-device. No production code changed.
- The fixture's synthetic DOM gained only what the real collector reads: `parentElement`, recorded event listeners, `closest`, `scrollIntoView` and the `:scope > .text > .label` lookup. The Files mount reuses the existing DOM, UI kit and page build; no production logic was copied.
- `docs/tests.md`: the `Files transfer focus and labels on the Mac` row now records the remembered-Settings Search check and lists `shared/search-index.js` and `shared/ui-search.js`.

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; `.node-version` is 22.24.0, the host node is 26.15.0). Exits are read from the logs in `~/orca/tmp/t3-mesh-search-encrypt`.

| Check | Command | Exit |
|---|---|---|
| Green at `b65ac253` | `node shared/test/ui-files-transfer-focus.js` | `EXIT[green b65ac253]=0` (`ui-files-transfer-focus: Pause and Resume keep their own transfer across a redraw`) |
| Red at `d31730f1` | the same test against `d31730f1`'s `mac/ui-files.js`, `shared/search-index.js` and `shared/ui-search.js` in `~/orca/tmp/t3-mesh-search-encrypt/red-d31730f1` | `EXIT[red d31730f1]=1` (AssertionError: `Multi-device: Search does not offer Encrypt file transfers before the Files page renders`, actual `true`) |
| Search index | `node shared/test/search.js` | `EXIT[search]=0` (`search: ok`) |

The red tree holds only the three `d31730f1` files plus symlinks to this worktree's `shared/ui-outbox.js` and `shared/lang`, so it is not a full merge.

## Limits

- The DOM is synthetic: no real browser layout, paint, screen reader or Search dialog was exercised.
- The regression reads the rendered Search titles, not a click on the result.
- Only the two suites above ran, not the full hosted gate.
- No real data or file transfer, device or screen input, contacts, signing, push, delegation, stash or heavy build was used. The only Git action is a local commit.

---

# Receipt: `dcdf63cf` integrated into the combined Files fixture (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-f60f2495-e51a3eea07e303fd`, branch `t3/integrate-files-fixture-docs`.
- Base: fast-forward `94eb6cd1..ada3cfb4` on a clean checkout. No push.
- Change: `b65ac253..dcdf63cf` (one commit, `dcdf63cf`) integrated only into `shared/test/ui-files-transfer-focus.js` and the `Files transfer focus and labels on the Mac` row of `docs/tests.md`. Every Remove check already in the combined fixture is kept, and the existing Encrypt row-visibility checks stay; the new check mounts Files with `td.tab.files` remembered as Settings and no state rendered, then runs the real `shared/search-index.js` and `shared/ui-search.js` collector: Encrypt file transfers is offered in Direct and not in Multi-device. `receipt.md`: Receipt R4 above is appended once, then this receipt. No runtime file changed.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0; logs in `~/orca/tmp/t3-integrate-files-fixture-docs/`)

| Check | Command | Exit |
|---|---|---|
| Combined fixture | `node shared/test/ui-files-transfer-focus.js` | `0` (`ui-files-transfer-focus: Pause, Resume and Remove keep their own transfer across a redraw`) |
| Search index | `node shared/test/search.js` | `0` (`search: ok`) |
| Search opens gear | `node shared/test/search-opens-gear.js` | `0` (4 pass, 0 fail) |
| Red at `d31730f1` | the combined fixture against `d31730f1`'s `mac/ui-files.js`, `shared/search-index.js` and `shared/ui-search.js` in `~/orca/tmp/t3-integrate-files-fixture-docs/red-d31730f1` | `1` (AssertionError: `Multi-device: Search does not offer Encrypt file transfers before the Files page renders`, `true !== false`) |

## Limits

- The red tree holds only the three `d31730f1` files plus symlinks to this worktree's `shared/ui-outbox.js` and `shared/lang`, so it is not a full merge.
- The DOM is synthetic: no real browser layout, paint, screen reader or Search dialog was exercised; the regression reads the rendered Search titles, not a click on the result.
- Only the three suites above ran, not the full hosted gate.
- No real data or file transfer, device or screen input, contacts, signing, push, stash, delegation or heavy build was used. The only Git action is a local commit.

---

# Receipt: Direct Files Pause, Resume and Remove reach their IPC actions (SubQ)

- Worktree: `/Users/AleksandrSlobodanyuk/.t3/worktrees/twindesk/t3-59dba25f-237e70465b9b92e5`
- Branch: `t3/fix-direct-preload-file-actions`, base `f44639ed`.
- Direction: fix only the Direct control preload's missing exports for three existing actions. No permission, IPC handler or transfer changes; no real transfers, devices or input, contacts, signing, stash, push, delegation or heavy build.

## Why

`mac/ui-files.js` calls `api.pauseSend(l.pause)`, and `shared/ui-outbox.js` (the Files page's waiting-to-send card, used in Direct too) calls `api.resumeSend(id)` and `api.forgetSend(id)`. `mac/ipc.js` already registers `pauseSend`, `resumeSend` and `forgetSend` from its `actions` object, and `mac/mesh/preload-control.js` already exposes all three. The Direct `mac/preload-control.js` ACTIONS list omitted them, so in Direct these controls called undefined functions.

## What changed

- `mac/test/preload-file-actions.test.js` first: for Direct and Multi-device it loads the real preload against a stubbed Electron (`contextBridge`, `ipcRenderer.send`, `webUtils`) and asserts the three functions exist; calling them must send exactly `['pauseSend', 'batch-7']`, `['resumeSend', 'entry-7']`, `['forgetSend', 'entry-7']`.
- `mac/preload-control.js`: added `pauseSend`, `resumeSend` and `forgetSend` to ACTIONS beside `cancelSend`, matching the Multi-device preload. Nothing else changed.
- `docs/tests.md`: new coverage row "Files transfer actions on the Mac".
- `receipt.md`: this receipt.

## Exits (read from the logs)

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (`.node-version` 22.24.0).

| Check | Command | Exit |
|---|---|---|
| Regression before the fix (HEAD preload in a scratch tree) | `node --test mac/test/preload-file-actions.test.js` | 1 (2 tests: 1 pass, 1 fail; `Direct exposes pauseSend`: undefined; Multi-device passed) |
| After the fix | `node --test mac/test/preload-file-actions.test.js` | 0 (2 tests, 2 pass) |
| Syntax | `node --check mac/preload-control.js` · `node --check mac/test/preload-file-actions.test.js` | 0 each |
| Whitespace | `git diff --check` | 0 |

## Limits

- Electron is stubbed: the test asserts the exposed functions and the exact channel and argument each sends, not a rendered Files page or a real IPC round trip.
- No transfer runs, no file is sent, and no device or screen input is used.
- The IPC handlers themselves were not changed or re-tested; the fix is the three preload exports only.

---

# Receipt: staging baseline 7c9dc67d..6f1f1a34 on ece7f7d5 (SubQ)

- Worktree: `.t3/worktrees/twindesk/t3-fe178185-57cefb7f3de61c46`
- Branch: `t3/integrate-staging-baseline`, fast-forwarded from `94eb6cd1` to `ece7f7d5` (the worktree was clean)
- Direction: local staging baseline only. Nothing is pushed, merged or released.

## Why

The three commits `1145ae5d`, `00789297` and `6f1f1a34` (Files Pause/Resume/Remove preload exports, outbox Remove names and focus, exact Remove ordinals in the browser fixture) were written on `t3/tighten-file-transfer-remove-tests`, whose merge base is `7c9dc67d`. `ece7f7d5` carries that base plus the history-keeper work. This integrates the range on top of `ece7f7d5` for local staging, without rewriting either side's history.

## What changed

- `mac/preload-control.js`, `mac/test/preload-file-actions.test.js`, `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, `shared/test/files-transfer-focus.html`: taken byte-for-byte from `6f1f1a34`. These paths were unchanged between `7c9dc67d` and `ece7f7d5`, so nothing was lost.
- `docs/tests.md`: the range's row delta applied to the current file (the two Files transfer rows were unchanged since `7c9dc67d`): the new "Files transfer actions on the Mac" row and the updated focus and browser rows.
- `receipt.md`: the current prefix is kept; the range's receipt delta (151 lines, the three receipts above) is appended once, and this receipt follows it.
- No other file is touched.

## Exits (read from the logs)

| Check | Exit |
|---|---|
| `~/orca/tmp/node-22.24.0/bin/node --test mac/test/preload-file-actions.test.js` | 0 (2 tests, 2 pass) |
| `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-files-transfer-focus.js` | 0 (`Pause, Resume and Remove keep their own transfer across a redraw`) |
| `~/orca/tmp/node-22.24.0/bin/node shared/test/outbox.js` | 0 (`outbox: ok`) |
| headless Chrome `--dump-dom` on `file://$PWD/shared/test/files-transfer-focus.html`, disposable `--user-data-dir` | Chrome 0; `#summary` `PASS - 20 passed, 0 failed` |
| `git diff --cached --check` | 0 |

Headless Chrome exits 0 whether the page passes or fails; the verdict is the `#summary` line of the dumped DOM.

## Limits

- Local staging baseline only: no push, merge or release, and this makes no end-to-end claim.
- Known hold: the off-retention Resume case is being fixed separately, so it is not covered here.
- The browser is headless Chrome over `file://` with a disposable profile; names come from `aria-label` and text, never an accessibility tree, and the UI kit, batches and outbox entries are stand-ins. Row heights are the page's CSS.
- The synthetic-DOM run models focus and scroll; it is not real browser focus.
- No real transfers, devices or screen input, contacts, signing, push, stash, delegation or heavy build was used.

# Receipt: Resume with Keep files to send off (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-03bd238e-70ad693680d128e0`
- Branch: `t3/preserve-paused-zero-retention-files`, fast-forwarded from `94eb6cd1` to `00789297` (the worktree was clean)
- Files: `shared/outbox.js`, `shared/test/outbox.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

The HOLD on the Direct preload enabling Resume: with Files › Keep files to send off at Off (`outboxHours` 0, `keepMs` 0), `Outbox.resume` set the paused entry to `waiting`, stamped `at = now`, and then `flush`'s prune dropped it at once (`now - at < 0` is false) before the send loop saw it. The entry was gone even when its matching device was connected and the sender would have accepted it; a resume with no device lost it too. `shared/outbox.js` is what the review at `~/orca/tmp/direct-247-review.VxPExh/` flagged (`direct_resume.log`: `{outboxHours: 0, afterPause: 'paused', entriesAfterResume: 0, sent: []}`).

## What changed

- `shared/test/outbox.js`: regression first. At `hours = 0` it keeps a two-file paused entry, then asserts that Resume with no device, with another device connected, and with the matching device connected but the sender refusing, each returns false and leaves the same entry `paused` with its original `at` and sends nothing. With the sender accepting and one file deleted meanwhile, Resume sends exactly one entry, carrying the original `cont` and only the file that still exists, and the entry is gone only then. A sender that calls Resume again for the same id from inside its send still sends one copy. A paused entry is still kept a week, then dropped.
- `shared/outbox.js`: `resume` branches when `keepMs <= 0` to `_resumeNow` instead of marking the entry waiting. `_resumeNow` sends one explicit copy only when the connected device is the entry's own (`e.peer === peer().id`), filters the files to those that still exist exactly as `flush` does, removes the entry only after `sendFn` accepted it, and touches neither `state` nor `at` otherwise; it never calls `flush`, so nothing is sent on reconnect. A `Set` of in-flight ids keeps a reentrant resume from sending a second copy. Nonzero retention keeps the old path (waiting, new `at`, flush), and `keep`/`add`/prune/persistence are untouched.
- `docs/tests.md`: a new row, "Files resume with nothing kept", with the receipt and limits.

## Exits (read from the logs, pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node shared/test/outbox.js`, this tree | 0 (`outbox: ok`) |
| the same test against `00789297`'s `shared/outbox.js` in a disposable tree | 1 (`AssertionError: true !== false`, `shared/test/outbox.js:107`) |
| probe: hours 0, paused entry, its device connected, sender accepts, `00789297` outbox | 0; `{hours:0, ret:true, entries:0, sent:0}` (the entry is lost, nothing sent) |
| the same probe, this tree's outbox | 0; `{hours:0, ret:true, entries:0, sent:1}` |
| `node --check shared/outbox.js`, `node --check shared/test/outbox.js` | 0 each |
| `node --test mac/test/preload-file-actions.test.js` | 0 (2 tests, 2 pass, 0 fail) |
| `node --test mac/test/photo-save-as.test.js` | 0 (24 tests, 24 pass, 0 fail) |
| `node shared/test/timeline.js` | 0 |
| `node shared/test/ui-files-transfer-focus.js` | 0 (`Pause, Resume and Remove keep their own transfer across a redraw`) |
| `node mac/mesh/test/sendset.test.js` | not run: no `node_modules` in this worktree (`Cannot find module 'ws'`), unrelated to this change |

The red run and the probe used disposable copies under `~/orca/tmp/outbox-regression.ZSMBsQ`; they are not committed. The suite stops at its first failing assertion.

## Limits

- Synthetic files in a temp folder and a stub sender; no real file transfer, device or screen input, contact, signing, stash, push, delegation or heavy build was used.
- The regression only reads the outbox in memory (and a small JSON file the earlier cases already used); it does not run Electron or a receiver.
- `mac/mesh/test/sendset.test.js` exercises the mesh outbox too, but it could not load in this worktree for the missing `ws` dependency; `shared/test/outbox.js` and `mac/test/photo-save-as.test.js` cover the shared and Direct paths.

## Integration: Files bridge, outbox Remove and browser, Resume Off

Assigned checkout fast-forwarded from `94eb6cd1` to local `7dade3e6` (Activity phone verification on `ece7f7d5`). On that base, `dfc602c1` (staging baseline for `7c9dc67d..6f1f1a34`: Files Pause/Resume/Remove preload exports, outbox Remove names and focus, exact Remove ordinals in the browser fixture) and `0b1164f5` (Resume with Keep files to send off Off) are integrated.

- Exact source blobs: `mac/preload-control.js`, `mac/test/preload-file-actions.test.js`, `shared/test/files-transfer-focus.html`, `shared/test/ui-files-transfer-focus.js`, `shared/ui-outbox.js` from `dfc602c1`; `shared/outbox.js`, `shared/test/outbox.js` from `0b1164f5`.
- `docs/tests.md`: only the Files rows change, to the source's: "Files transfer actions on the Mac", "Files resume with nothing kept", "Files transfer focus and labels on the Mac", "Files transfer focus in a real browser". The Activity repaint and Activity timeline order rows, and every other row, keep this tree's text from `7dade3e6`.
- `receipt.md`: this tree's prefix is kept; the source receipt deltas above are appended once each, in that order, and this section follows them.

## Exits (pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node --test mac/test/preload-file-actions.test.js` | 0 (2 tests, 2 pass, 0 fail) |
| `node shared/test/outbox.js` | 0 (`outbox: ok`) |
| `node shared/test/ui-files-transfer-focus.js` | 0 (`Pause, Resume and Remove keep their own transfer across a redraw`) |
| `node shared/test/file-resume.js` | 0 (`file-resume: ok`) |
| `node shared/test/timeline.js` | 0 |

## Limits

- No real file transfer, device, screen input, contact, signing, stash, push, delegation or heavy build was used.
- The Chrome browser fixture (`shared/test/files-transfer-focus.html`) is manual and local-Chrome only; it was not run here. Its row keeps the source's own result (PASS 20/0), and the Node checks above are what this integration verified.
- The focus checks use the tests' synthetic DOM, not real browser focus or an accessibility tree.

---

# Receipt: Resume at its expiry and to the row's own device (SubQ writer, round 3)

- Worktree: `.t3/worktrees/twindesk/t3-03bd238e-70ad693680d128e0`
- Branch: `t3/preserve-paused-zero-retention-files`, base `0b1164f5`
- Files: `shared/outbox.js`, `shared/filedrop-mesh.js`, `shared/test/outbox.js`, `shared/test/filedrop-mesh.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

Two holes the HOLD named in the round-2 fix:

1. At zero retention `_resumeNow` sent a paused entry past its week when nothing had read `view` first: the prune lives in `view`, `flush` and `_load`, not in `resume`, so an explicit Resume delivered an expired entry.
2. `MeshOutbox.resume` ran `outbox.resume` with `for = null`, so `peer()` was the selected device. With A owning the paused row, A and B connected and B selected, `_resumeNow` refused A (`e.peer !== B`) although A was connected. Nonzero retention's flush loop happened to cover A, but the explicit zero-retention send never reached it.

## What changed

- `shared/test/outbox.js` (regression first): with synthetic time and a stub sender, at `hours = 0` a pause resumed exactly at the week's deadline returns false, sends nothing, and the entry is gone (no view read first); one millisecond before the deadline it still returns true and sends once.
- `shared/outbox.js`: `resume` prunes before it looks the entry up (`if (this._prune()) this._changed();`), so the deadline drops the entry first and it can never be sent. The zero-retention path, the original `at` on refusal, the reentrancy guard and the nonzero-retention waiting+flush path are unchanged.
- `shared/test/filedrop-mesh.js` (regression first): with `outboxHours` 0, A owns the paused row, A and B are connected and B is selected, Resume returns true, A's FileDrop gets the send and B's gets nothing; with A disconnected it returns false, B still gets nothing, and the row stays paused.
- `shared/filedrop-mesh.js`: `MeshOutbox.resume` finds the entry and runs `with(e.peer, () => this.outbox.resume(id))`, then flushes each connected device under its own scope; an entry with no owner is refused. `mac/mesh/sendset.js` delegates to it, so the Mac path is fixed too.

## Exits (read from the logs, pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node shared/test/outbox.js`, this tree | 0 (`outbox: ok`) |
| `node shared/test/filedrop-mesh.js`, this tree | 0 (`filedrop-mesh: ok`) |
| `node shared/test/outbox.js` at `0b1164f5` (before the fix) | 1 (`AssertionError: true !== false`, the expired resume was sent) |
| `node shared/test/filedrop-mesh.js` at `0b1164f5` (before the fix) | 1 (`AssertionError: false !== true`, the selected device refused the owner's resume) |
| `node mac/mesh/test/sendset.test.js` with `NODE_PATH` at the coordinator worktree's `node_modules` | 0 (2 passed) |
| `node shared/test/ui-files-transfer-focus.js` | 0 (`Pause, Resume and Remove keep their own transfer across a redraw`) |
| `node --check` on the four changed `.js` | 0 each |

The two red runs were this tree before the code edit (it was clean at `0b1164f5`); the suite stops at its first failing assertion. Nothing was stashed or copied for them.

## Limits

- Synthetic time, temp files and stub senders; no real file transfer, device, screen input, contact, signing, push, delegation or heavy build was used. Nothing is pushed.
- `mac/mesh/test/sendset.test.js` needed `ws` from another checkout's `node_modules` (`NODE_PATH`); this worktree has no install of its own.

---

# Integration: Resume at its expiry and to the row's own device

- Worktree: `.t3/worktrees/twindesk/t3-616e83eb-8c49f110024d6d1e`, branch `t3/integrate-approved-commits`
- Base: fast-forwarded from `94eb6cd1` to local `caa7b162` (the worktree was clean)
- Source: only `0b1164f5..1eb130ae` (`1eb130ae`)
- Files: `shared/outbox.js`, `shared/filedrop-mesh.js`, `shared/test/outbox.js`, `shared/test/filedrop-mesh.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## What was integrated

- Exact source/test blobs from `1eb130ae`: `shared/outbox.js` `0be8f8a2`, `shared/filedrop-mesh.js` `b7b5862c`, `shared/test/outbox.js` `21a59d59`, `shared/test/filedrop-mesh.js` `6223ac11`.
- `docs/tests.md`: only the "Files resume at its expiry and in Multi-device" row delta is added after the tiles-browser row; every other row keeps this tree's text from `caa7b162`.
- `receipt.md`: this tree's prefix is kept, the source receipt above is appended once, and this section follows it.
- The Direct recipient and refusal pending holds are separate and were not touched.

## Exits (read from the logs, pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node shared/test/outbox.js` with only the source test blob (red: `actual: true`, `expected: false`) | 1 |
| `node shared/test/filedrop-mesh.js` with only the source test blob (red: `actual: false`, `expected: true`) | 1 |
| `node shared/test/outbox.js`, this tree | 0 (`outbox: ok`) |
| `node shared/test/filedrop-mesh.js`, this tree | 0 (`filedrop-mesh: ok`) |
| `node --check` on the four changed `.js` | 0 each |

The red runs were this tree at `caa7b162` with the source test blobs applied and the source fix not yet; the suite stops at its first failing assertion. Nothing was stashed or copied for them.

## Limits

- Synthetic files, time and stub senders; no real file transfer, device, screen input, contact, signing, stash, push, delegation or heavy build was used.
- `mac/mesh/test/sendset.test.js` exercises the mesh outbox too, but this worktree has no `ws` install, so it was not run; `shared/test/outbox.js` and `shared/test/filedrop-mesh.js` cover the shared and Multi-device paths.

---

# Integration: preload file actions, outbox and filedrop-mesh deltas onto efb32e1a

- Worktree: `.t3/worktrees/twindesk/t3-87b4a48f-2c2b82033c237dd4`
- Branch: `t3/integrate-preload-file-actions`, fast-forwarded `94eb6cd1` -> `efb32e1a` (clean worktree)
- Source: net `7dade3e6..1198b068` (`caa7b162`, `1198b068`) plus only `1eb130ae..a1dcd8b1` (`a1dcd8b1`)
- Files: `mac/preload-control.js`, `mac/test/preload-file-actions.test.js`, `shared/filedrop-mesh.js`, `shared/outbox.js`, `shared/test/filedrop-mesh.js`, `shared/test/files-transfer-focus.html`, `shared/test/outbox.js`, `shared/test/ui-files-transfer-focus.js`, `shared/ui-outbox.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## What was integrated

- Exact source/test blobs from `1198b068`: `mac/preload-control.js` `cffc0a70`, `mac/test/preload-file-actions.test.js` `37d764fc`, `shared/filedrop-mesh.js` `b7b5862c`, `shared/outbox.js` `0be8f8a2`, `shared/test/files-transfer-focus.html` `7da0bf12`, `shared/test/outbox.js` `21a59d59`, `shared/test/ui-files-transfer-focus.js` `9c3be461`, `shared/ui-outbox.js` `aa08752b`.
- `shared/test/filedrop-mesh.js`: `1198b068`'s blob `6223ac11` plus only `a1dcd8b1`'s hunk, giving `5f1a2ae4`; the refused Resume now asserts the entry's original `at` and name, not just its state and peer.
- `docs/tests.md`: only the rows in the net diff are added or replaced (Files transfer actions, Files resume with nothing kept, the two focus rows, Files resume at its expiry), the last with `a1dcd8b1`'s row text; every other line keeps this tree's `efb32e1a` text.
- `receipt.md`: this tree's `efb32e1a` prefix (11356 lines) is kept, the 330-line source receipt delta is appended once, and this section follows it.
- The Direct recipient and refusal pending holds are separate and were not touched.

## Exits (read from the logs, pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node mac/test/preload-file-actions.test.js` | 0 (2 tests, 2 pass, 0 fail) |
| `node shared/test/outbox.js` | 0 (`outbox: ok`) |
| `node shared/test/filedrop-mesh.js` | 0 (`filedrop-mesh: ok`) |
| `node shared/test/ui-files-transfer-focus.js` | 0 (`Pause, Resume and Remove keep their own transfer across a redraw`) |

Logs: `~/orca/tmp/mac-test-preload-file-actions.test-integrated.log`,
`~/orca/tmp/shared-test-outbox-integrated.log`,
`~/orca/tmp/shared-test-filedrop-mesh-integrated.log`,
`~/orca/tmp/shared-test-ui-files-transfer-focus-integrated.log`.

## Limits

- The source range was integrated as a net diff onto a newer base; the three source commits were not replayed individually.
- No mutant was re-run here: the source receipts' mutant evidence is inherited, not re-derived.
- `shared/test/files-transfer-focus.html` is the optional manual browser fixture and was not opened: no browser automation or Chrome was used.
- `mac/mesh/test/sendset.test.js` exercises the mesh outbox too, but this worktree has no `ws` install, so it was not run; `shared/test/outbox.js` and `shared/test/filedrop-mesh.js` cover the shared and Multi-device paths.
- Synthetic DOM, files, time and stub senders; no real file transfer, Electron, device or screen input was used.
- No push, signing, stash, heavy build, device input, contacts or delegation was used.

# Receipt: a1dcd8b1 and the Resume deadline wording (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-1bddb62a-1c50ceb545e216ce`
- Base: fast-forwarded from `94eb6cd1` to local `a1dcd8b1` on a clean worktree (`git merge --ff-only`)
- Files: `shared/test/filedrop-mesh.js`, `docs/tests.md`, this receipt

## a1dcd8b1 (already local, fast-forwarded)

`Resume row and the refused-A check say exactly what they cover` tightens the Resume row in `docs/tests.md` and the Multi-device refused-A check in `shared/test/filedrop-mesh.js`. Its parents' work is in the receipts above (`0b1164f5`, `1eb130ae`).

## This correction (a test-only HOLD)

The refused-A check read the paused row's `at` and compared it with that same read on the real clock. A refusal that reset `at` to `now()` would still pass whenever both reads fell in one millisecond, so the check could not catch it.

- `shared/test/filedrop-mesh.js`: before the disconnected A keep, `set2.outbox.now` is a deterministic clock (`t = 1e12`), and it advances 1 ms before the refused Resume. The row's `at` is then compared against a value the clock has moved past.
- `docs/tests.md`: the Resume row now says a paused entry's deadline is `max(168, outboxHours)` hours after `at`, seven days for every setting the Files page offers (0, 1, 24, 168 hours), that the exact deadline is tested only at `outboxHours` 0, and that nonzero retention is tested only while the entry is unexpired.
- No runtime file changed in the result: the injection below was temporary and restored with `git checkout -- shared/outbox.js`, then checked byte-identical (`cmp`) to a copy taken first.

## Proof the check catches a reset

Temporarily, `shared/outbox.js` `_resumeNow`'s refusal read `{ e.at = this.now(); return false; }`. `node shared/test/filedrop-mesh.js` then exited 1 with `refused: still paused with its original at and name`, actual `1000000000001`, expected `1000000000000`. After the restore the same command exits 0.

## Exits (pinned Node v22.24.0, `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node shared/test/filedrop-mesh.js`, this tree | 0 (`filedrop-mesh: ok`) |
| `node shared/test/outbox.js`, this tree | 0 (`outbox: ok`) |
| `node --check shared/test/filedrop-mesh.js` | 0 |
| `node shared/test/filedrop-mesh.js` with the injected `e.at = this.now()` refusal | 1 (`refused: still paused with its original at and name`, 1000000000001 !== 1000000000000) |

## Limits

Synthetic clock, synthetic files and stub senders; no real transfer, file, device, screen input, contact, signing, stash, delegation, push or heavy build. Nothing was pushed.

---

# Integration: the refused Resume check sees a moving clock

- Worktree: `.t3/worktrees/twindesk/t3-7d33995d-7cbe5a0918159969`, branch `t3/integrate-filedrop-mesh`
- Base: fast-forwarded from `94eb6cd1` to local `d7bdb188` (clean worktree, `git merge --ff-only`)
- Source: only `a1dcd8b1..a3e07fc2` (`a3e07fc2`)
- Files: `shared/test/filedrop-mesh.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## What was integrated

- `shared/test/filedrop-mesh.js`: the exact `a3e07fc2` hunk. Before the disconnected-A keep the test installs a deterministic clock (`t = 1e12`) and advances it 1 ms before the refused Resume, so the paused row's `at` is compared against a value the clock has moved past; a refusal that reset it to `now()` would fail.
- `docs/tests.md`: one corrected coverage row, "Files resume at its expiry and in Multi-device", with `a3e07fc2`'s text: a paused entry expires at `max(168, outboxHours)` hours after `at`, seven days for every setting the Files page offers (0, 1, 24, 168), the exact deadline is tested only at `outboxHours` 0, and nonzero retention is tested only while the entry is unexpired.
- `receipt.md`: this tree's `d7bdb188` prefix is kept, the source receipt delta above is appended once, and this section follows it.
- No runtime file changed.

## Exits (read from the logs, pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node shared/test/filedrop-mesh.js` | 0 (`filedrop-mesh: ok`) |
| `node shared/test/outbox.js` | 0 (`outbox: ok`) |
| `node ~/orca/tmp/twindesk-resume-regression/run.js --repo "$PWD" --candidate-dir "$PWD"` | 0 (candidate 4/4 passed; base `0b1164f5` exits 1, so the checks discriminate) |

Logs: `~/orca/tmp/td-a3e07fc2-filedrop-mesh.log`, `~/orca/tmp/td-a3e07fc2-outbox.log`, `~/orca/tmp/td-a3e07fc2-resume-regression.log`.

## Limits

- The source range was integrated as a diff onto a newer base; the source commit was not replayed.
- No mutant was re-run here: the source receipt's injected `e.at = this.now()` evidence is inherited, not re-derived.
- The scratch runner uses a synthetic clock, a fake hub, a recording transport and disposable files; its base run is `0b1164f5` from `git archive`, and `--candidate-dir` points at this worktree.
- Synthetic clock, files and stub senders; no real file transfer, Electron, device or screen input, contact, signing, stash, push, delegation or heavy build was used.

# Receipt: FILE_OFFER refusals (SubQ writer)

- Worktree: `.t3/worktrees/twindesk/t3-5c562107-83bd5e36ca367ebc`
- Branch: `t3/preserve-file-offer-refusal`, fast-forwarded from `94eb6cd1` to `0b1164f5` (the checkout was clean)
- Files: `mac/filesend.js`, `mac/test/filesend-offer.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

`FileSend._offerAll` set up the batch and every outgoing file and then ignored what `sendToClient` returned. `sendToClient` is `Server.send`, which returns false when it has no open socket for the client (or the message is not allowed there), so an offer that never went still read as a queued batch. With Files › Keep files to send off at Off, `Outbox._resumeNow` hands a paused entry to `sendFn` once and removes it when `sendFn` is truthy: a refused sole FILE_OFFER returned a batch object, so the paused entry was dropped while nothing had been offered. The batch also stayed in `batches` and its files in `outgoing`, a ghost no receiver would ever answer.

## What changed

- `mac/test/filesend-offer.js`: regression first, the real `FileSend` over a fake transport. It records what the transport took apart from what was tried, so an offer refused by the transport is not counted as delivered. It asserts that a refused sole offer leaves the 0h paused entry paused with its original `at`, with no batch and no offered file; that the second of three offers failing makes `sendBatch` return null, clears the batch and files, tries nothing after the failure, and withdraws the one delivered offer with a single `file.cancel {id, batch}`; that a double returning undefined still counts as sent; that a delivered Direct paste batch keeps its `pasteOwner` while a failed one leaves nothing; and that a receiver's `file.refuse` of the only offer still retires the batch.
- `mac/filesend.js`: `_offerAll` checks each offer's return and treats only an explicit `false` as a failure (`undefined` is the old double shape). On failure it deletes the batch and the outgoing files (including the one that did not go), redraws, then cancels the offers that did go with their batch id, and returns null. The local cleanup comes first so a synchronous receiver receipt for the cancelled batch finds no batch to finish.
- `docs/tests.md`: a new row, "Files offers that don't go", with the receipt and limits.

## Exits (read from the logs, pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node mac/test/filesend-offer.js`, this tree | 0 (`filesend offer: ok`) |
| the same test against `0b1164f5`'s `mac/filesend.js` in a disposable tree | 1 (`AssertionError: true !== false`, `mac/test/filesend-offer.js:51`, a refused sole offer counted as a delivery) |
| `node --check mac/filesend.js` | 0 |
| `node --check mac/test/filesend-offer.js` | 0 |
| `node --test mac/test/photo-save-as.test.js` | 0 (24 tests, 24 pass, 0 fail) |
| `node --test mac/test/files-relay.test.js` | 0 (2 tests, 2 pass, 0 fail) |
| `node shared/test/outbox.js` | 0 (`outbox: ok`) |
| `node shared/test/files-relay.js` | 0 (`files-relay: ok`) |
| `node shared/test/filedrop-mesh.js` | 0 (`filedrop-mesh: ok`) |
| `node mac/mesh/test/sendset.test.js` | not run: no `node_modules` in this worktree (`Cannot find module 'ws'`), unrelated to this change |

The red run used a disposable copy under `~/orca/tmp/filesend-red.gYGAhh`; it is not committed. The suite stops at its first failing assertion.

## Limits

- The transport is a fake EventEmitter: it takes or refuses a message by the test's rule and records it; no WebSocket, Electron, receiver or real file transfer is involved.
- Synthetic files in a temp folder; the offers carry only their paths and sizes, and nothing reads their bytes.
- No device or screen input, contact, credential, signing, stash, push, delegation or heavy build was used. Nothing is pushed.

# Receipt: FILE_OFFER refusals integrated (SubQ integration)

- Worktree: `.t3/worktrees/twindesk/t3-b042b006-371d561d7a4acf25`
- Branch: `t3/integrate-filesend-hold`, fast-forwarded from `94eb6cd1` to `1198b068` (the checkout was clean; nothing was pushed)
- Applied: only `0b1164f5..d2ba9bd9` (the one commit `d2ba9bd9`), on top of `1198b068`
- Files: `mac/filesend.js` and `mac/test/filesend-offer.js` are exactly `d2ba9bd9`'s blobs (`55efae2c`, `cb99153d`); `docs/tests.md` keeps this tree's text plus the source's "Files offers that don't go" row; `receipt.md` keeps this tree's prefix, the source receipt above is appended once, and this section follows it.
- Head: this commit (the receipt is committed with it)

## Exits (read from the logs, pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node mac/test/filesend-offer.js`, this tree | 0 (`filesend offer: ok`) |
| the same test against `0b1164f5`'s `mac/filesend.js` in a disposable tree | 1 (`AssertionError: true !== false`, `mac/test/filesend-offer.js:51`, a refused sole offer counted as a delivery) |
| `node --check mac/filesend.js` | 0 |
| `node --check mac/test/filesend-offer.js` | 0 |
| `node mac/test/preload-file-actions.test.js` | 0 (2 tests, 2 pass, 0 fail) |
| `node shared/test/outbox.js` | 0 (`outbox: ok`) |
| `node shared/test/filedrop-mesh.js` | 0 (`filedrop-mesh: ok`) |
| `node shared/test/files-relay.js` | 0 (`files-relay: ok`) |
| `node --test mac/test/photo-save-as.test.js` | 0 (24 tests, 24 pass, 0 fail) |
| `node mac/mesh/test/sendset.test.js` | not run: no `ws` install in this worktree |

The red run used a disposable tree under `~/orca/tmp/filesend-red.qOv1FH` (the old `mac/filesend.js`, the new test, `shared/` linked); it is not committed. The suite stops at its first failing assertion.

## Limits

- The transport is a fake EventEmitter: it takes or refuses a message by the test's rule and records it; no WebSocket, Electron, receiver or real file transfer is involved.
- Synthetic files in a temp folder; the offers carry only their paths and sizes, and nothing reads their bytes.
- A pending outbox entry whose recipient was replaced is not exercised: the fake transport has one device, and `Outbox._resumeNow` sends only while the device connected is the one the entry is for, so the other-device case stays untested here.
- No real data or transfer, device or screen input, contact, credential, signing, stash, push, delegation or heavy build was used. Nothing is pushed.
# Receipt: Direct FileSend keeps a batch with its session

- Worktree: `.t3/worktrees/twindesk/t3-f7653c82-2b192ecae53edf18`
- Branch: `t3/fix-direct-filesend-owner`, fast-forwarded from `94eb6cd1` to `0b1164f5` (the worktree was clean)
- Files: `mac/filesend.js`, `mac/test/filesend-owner.test.js`, `mac/test/photo-save-as.test.js` (one harness line), `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## Why

In Direct, a new welcome replaces the authenticated session (`mac/server.js` `authenticate`), but a
Send batch had no record of the session it was made for. Everything the batch did afterwards used
`server.current`: the in-flight file's chunks, `file.end`, a Pause's `file.cancel`, and the outbox
peer stamped by `_keepRest`. So an active Send to A could continue into B's socket, and Pause after
the replacement stamped B, so Resume offered A's file to B, both with Keep files to send off (the
explicit `_resumeNow` path) and at 24 h (the `flush` path). A `files.done`, `file.done`,
`file.refuse` or `file.cancel` from B could also settle or cancel A's batch. The paste path already
had this ownership fence (`pasteOwner`); Send did not.

## What changed

`mac/filesend.js`:

- `_offerAll` captures the creating session as the batch's non-writable `owner` (Direct only; a Mesh
  scoped peer already binds a batch to its device, and a relay view that returns a fresh object on
  each read has no stable session, so it keeps its old behavior). It is the same authenticated
  context across a socket promotion; a new welcome is a different one.
- `client` still retires a paste owned by another session. A Send is not retired: it survives,
  frozen for its own session, and any fast-file work for it is cancelled locally.
- New `_batchOf`, `_owns` and `_from` helpers. `_owns` gates everything that writes for a batch
  (offers' continuation, chunks, `file.resume`, `file.end`, pause and cancel messages, the outbox
  hand-off); `_from` gates everything a batch hears (`file.accept`, `file.done`, `file.refuse`,
  `file.cancel`, `files.done`).
- `_keepRest` stamps `b.owner` rather than `server.current`, so Pause after a replacement (or with no
  session at all) keeps the rest for A.
- `_next`, `_pump` and `_fast` stop a file whose session was replaced before sending anything else;
  they never turn that into a cancel on the new session.

`mac/test/photo-save-as.test.js`: its sender stub now delivers the receiver's replies with the
authenticated session as `ctx`, as the real server does.

## Tests

Regression first: `mac/test/filesend-owner.test.js` (synthetic contexts, a stub server that records
whom each message went to, and one small temp file; no transport, device or real data).

| Check | Exit |
|---|---|
| `node --test mac/test/filesend-owner.test.js`, this tree | 0 (5 tests, 5 pass) |
| the same test against `0b1164f5`'s `mac/filesend.js` in a disposable tree | 1 (5 fail) |
| `node --test mac/test/photo-save-as.test.js` | 0 (24 tests, 24 pass) |
| `node --test mac/test/files-relay.test.js` | 0 (2 tests, 2 pass) |
| `node --test mac/test/preload-file-actions.test.js` | 0 (2 tests, 2 pass) |
| `node shared/test/outbox.js` | 0 (`outbox: ok`) |
| `node shared/test/file-resume.js` | 0 (`file-resume: ok`) |
| `node shared/test/ui-files-transfer-focus.js` | 0 |
| `node --check mac/filesend.js`, `node --check mac/test/filesend-owner.test.js` | 0 each |
| `node --test mac/mesh/test/sendset.test.js` | not run: `Cannot find module 'ws'` (no `node_modules` in this worktree), unrelated to this change |

Node was pinned to v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node` (`.node-version`). Logs are under
`~/orca/tmp/filesend-owner-green/` and the red run at `~/orca/tmp/filesend-owner-red.log`; the
disposable `0b1164f5` tree is `~/orca/tmp/twindesk-head-check.7964`.

## Limits

- No device, screen input, real file transfer, contact, credential, signing, push, stash,
  delegation or heavy build was used.
- The regression test drives FileSend directly with in-memory contexts and a stub sender; it does
  not run Electron or a receiver.
- Ownership is by authenticated context identity, captured only when the server hands out a stable
  object for its current session; a wrapper with a per-read view keeps its previous behavior.
- The separate `sendToClient` false-return case is another writer's, in an isolated checkout.

## Integration: Direct owner fencing onto the refused-offer delta

- Worktree: `.t3/worktrees/twindesk/t3-c97fd2cc-7e5c457355ca464f`
- Branch: `t3/integrate-direct-owner-fencing`, fast-forwarded from `94eb6cd1` to `6dab6a92` (the checkout was clean). That base already integrates `d2ba9bd9`'s FILE_OFFER refusal delta.
- Integrated: `0b1164f5..deae08a6` (`deae08a6`, "Keep a Direct Send batch with the session that made it").
- Files: `mac/filesend.js`, `mac/test/filesend-offer.js`, `mac/test/filesend-owner.test.js`, `mac/test/photo-save-as.test.js`, `docs/tests.md`, this receipt.

### Conflicts and reconciliation

- `receipt.md` was the only conflict: both branches appended a receipt after the same shared prefix. This tree's earlier integration section is kept, `deae08a6`'s receipt follows it, and this section follows that.
- `mac/filesend.js` auto-merged and was checked hunk by hunk against both diffs. The refusal path (`sent === false` drops the batch and its files, withdraws what did go, returns null; `undefined` still counts as sent) and the owner fence (`owner` on a Direct batch, `_batchOf`/`_owns`/`_from`, a replacement frozen out of offers, chunks, ends and cancels, Pause stamping the batch's own outbox peer, and only the owner settling or cancelling it) are both present. One hand reconciliation: the withdrawal in `_offerAll` now runs only when `_owns(b)`, so a session replaced mid-offer is never told to withdraw offers it never received.
- `mac/test/filesend-offer.js`: `pasteOwner` became `owner` (the fence now covers paste and send), the receiver's refusal is emitted with the session as `ctx` as the real server does, and a new case 6 replaces the session mid-offer and asserts no withdrawal goes through it. The matching `docs/tests.md` row says the same.
- `mac/test/filesend-owner.test.js` and `mac/test/photo-save-as.test.js` are byte-identical to `deae08a6`'s; each docs row is kept from its own source.

### Exits (pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`; `NODE_PATH` set to the coordinator worktree's `node_modules`)

| Check | Exit |
|---|---|
| `node --test mac/test/filesend-owner.test.js` | 0 (5 tests, 5 pass, 0 fail) |
| `node mac/test/filesend-offer.js` | 0 (`filesend offer: ok`) |
| `node --test mac/test/photo-save-as.test.js` | 0 (24 tests, 24 pass, 0 fail) |
| `node --test mac/test/files-relay.test.js` | 0 (2 tests, 2 pass, 0 fail) |
| `node shared/test/files-relay.js` | 0 (`files-relay: ok`) |
| `node --test mac/test/preload-file-actions.test.js` | 0 (2 tests, 2 pass, 0 fail) |
| `node shared/test/filedrop-mesh.js` | 0 (`filedrop-mesh: ok`) |
| `node shared/test/outbox.js` | 0 (`outbox: ok`) |
| `node --test mac/mesh/test/sendset.test.js` | 0 (1 test, 1 pass, 0 fail) |
| `node --check mac/filesend.js`, `node --check mac/test/filesend-offer.js` | 0 each |

Red checks, in disposable trees under `~/orca/tmp` (not committed):

| Check | Exit |
|---|---|
| `filesend-owner` against `6dab6a92`'s `mac/filesend.js` | 1 (5 tests, 5 fail) |
| `filesend-offer` against `deae08a6`'s `mac/filesend.js` | 1 (`AssertionError: a refused offer is not a delivery`) |

Logs are under `~/orca/tmp/direct-owner-integration/`.

### Limits

- Synthetic contexts, stub transports and small temp files; no real file transfer, device, screen input, contact, signing, push, stash, delegation or heavy build was used.
- The mid-offer session replacement is synchronous in the stub; a real welcome arrives between tasks, which is why the guard matters only on the messages sent after it.
- Ownership is by authenticated context identity for Direct only; Mesh and a relay view that hands out a fresh object per read keep their previous behavior.

## Test precision: a replaced session's accept leaves A's file offered

- Worktree: `.t3/worktrees/twindesk/t3-0fe859a8-ee72f61df11745d7` (clean), fast-forwarded from `94eb6cd1` to `35b43f95`.
- Change: `mac/test/filesend-owner.test.js` only. After B (the replacement) accepts A's offer, the test now also asserts `outgoing.get(offer.id).state === 'offered'` and `batches.get(batch).admitted === false`. No runtime change.

### Exits (pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node --check mac/test/filesend-owner.test.js` | 0 |
| `node mac/test/filesend-owner.test.js` | 0 (5 tests, 5 pass, 0 fail; duration 19.18 ms) |

### Limits

- Synthetic contexts, a stub server and one small temp file; no real file transfer, device, screen input, contact, signing, push, stash, delegation or heavy build was used.
- Test-only precision: the new assertions pin behavior the runtime already had, so they pass on the base and do not by themselves prove a runtime fix.

# Receipt: FileSend sender deltas integrated onto e095387b (SubQ integration)

- Worktree: `.t3/worktrees/twindesk/t3-00e03f22-300de469e23e07f6`
- Local staging only, under HOLD; nothing is pushed
- Base: fast-forwarded `94eb6cd1` to `e095387b` (clean checkout)
- Source range: `1198b068..124caebb` (three commits: `6dab6a92`, `35b43f95`, `124caebb`), integrated as its net diff, not replayed
- Files: `mac/filesend.js`, `mac/test/filesend-offer.js`, `mac/test/filesend-owner.test.js`, `mac/test/photo-save-as.test.js`, `docs/tests.md`, this receipt
- Head: this commit (the receipt is committed with it)

## What changed

- `mac/filesend.js` (sender) and the test blobs `mac/test/filesend-offer.js`, `mac/test/filesend-owner.test.js` and `mac/test/photo-save-as.test.js` are `124caebb`'s exact blobs.
- `docs/tests.md`: only the range's two added rows, "Direct file send ownership" and "Files offers that don't go". The fork's existing rows are kept, including the corrected expiry wording in "Files resume at its expiry and in Multi-device" and "Files resume with nothing kept".
- `receipt.md`: the source receipt delta (lines 11356-11559 of `124caebb:receipt.md`) is appended once, then this section.

## Exits (read from the logs, pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node mac/test/filesend-owner.test.js` | 0 |
| `node mac/test/filesend-offer.js` | 0 (`filesend offer: ok`) |
| `node mac/test/preload-file-actions.test.js` | 0 |
| `NODE_PATH=<t3-dec11-coordinator>/node_modules node mac/mesh/test/sendset.test.js` | 0 |
| `node mac/test/photo-save-as.test.js` | 0 (24 tests, 24 pass, 0 fail) |
| `node --check mac/filesend.js` | 0 |
| `node ~/orca/tmp/twindesk-combined-sender-check/run.js --candidate-dir "$PWD"` | 0 (verdict: 4/4 harnesses exited 0) |

Logs: `~/orca/tmp/td-124caebb-logs/`. The combined run's own logs are in its per-run directory under `~/orca/tmp/twindesk-combined-sender-check.QVOKhL/`.

## Limits

- **The held Bluetooth path is unresolved.** A file held on a Bluetooth session until Wi-Fi arrives (`mac/peer.js` `hold`, `shared/netlink.js`, `sendNow`) is not exercised by these fixtures or by the combined sender check; the check says so in its own coverage limits. Nothing here proves it.
- Offline and synthetic: fake/recording transports, a stub server, a fake hub, synthetic files in temp folders and outbox JSON; no real transfer, peer or live data.
- No device or screen input, contacts, signing, stash, push, delegation or heavy build was used.

# Receipt: Direct held-file ownership integrated onto cfed94e3

- Worktree: `.t3/worktrees/twindesk/t3-8cef45da-9463c95622548716`
- Local HOLD staging only; nothing is pushed
- Base: fast-forwarded `94eb6cd1` to `cfed94e3` (clean checkout)
- Source range: `deae08a6..8af64bec` (one commit, `8af64bec`, "Fence held files to their Direct session"). `deae08a6` itself is already in this tree, with its receipt above.
- Files: `shared/netlink.js`, `shared/test/netlink-regressions.js`, `mac/peer.js`, `mac/main.js` and `mac/test/peer-held-owner.test.js` are `8af64bec`'s exact blobs; `docs/tests.md` gets only its one new row; this receipt.
- Head: this commit (the receipt is committed with it)

## Scope

- The four code files at `cfed94e3` were byte-identical to `deae08a6`'s (`git diff --stat deae08a6 HEAD -- <file>` is empty for each), so `8af64bec`'s exact blobs apply with no reconciliation and no runtime adjustment.
- `docs/tests.md` is not replaced: only the "Direct held file ownership" row is added after "Direct file send ownership". Every existing row is kept.
- `receipt.md`: every existing section, including `deae08a6`'s receipt and the FileSend sender integration, is kept; this section is appended.
- `AGENTS.md` and every other file are untouched.

## Exits (read from the logs; pinned Node v22.24.0 at `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `node shared/test/netlink-regressions.js` | 0 (14 tests, 14 pass, 0 fail) |
| `node shared/test/netlink-fallback.js` | 0 (7 tests, 7 pass, 0 fail) |
| `node --test mac/test/peer-held-owner.test.js` | 0 (1 test, 1 pass, 0 fail) |
| `node --test mac/test/filesend-owner.test.js` | 0 (5 tests, 5 pass, 0 fail) |
| `node mac/test/filesend-offer.js` | 0 (`filesend offer: ok`) |
| `node ~/orca/tmp/twindesk-combined-sender-check/run.js --candidate-dir "$PWD"` | 0 (verdict: 4/4 harnesses exited 0) |

Red checks, in a disposable `git archive` of `cfed94e3` under `~/orca/tmp/nl-red-28005` with this tree's test files copied in (not committed):

| Check | Exit |
|---|---|
| `shared/test/netlink-regressions.js` | 1 (2 fail: "a replacement retires the held queue, its needs and its waiters", "a stale close after the new session started leaves its queue"; the same-context and legacy cases pass on the base by design) |
| `mac/test/peer-held-owner.test.js` | 1 (1 test, 1 fail: "a held message is delivered only by the exact context that held it") |

Logs are under `~/orca/tmp/` (`nl-regressions.log`, `nl-fallback.log`, `peer-held-owner.log`, `filesend-owner.log`, `filesend-offer.log`, `combined-sender.log`); the combined run's own per-harness logs are in `~/orca/tmp/twindesk-combined-sender-check.YUKhu4/`.

## Limits

- Synthetic contexts and inert messages only: no device, screen input, tap, real file transfer, contact, credential, signing, push, stash, delegation or heavy build was used.
- The combined sender harness still does not exercise the held Bluetooth path; `shared/test/netlink-regressions.js` drives NetLink directly with synthetic sessions, and `mac/test/peer-held-owner.test.js` drives `Peer` with a stub server.
- These checks report behavior at one tree; they do not decide which side should change.

---

# Receipt: time-only outbox updates refresh only the age hints

- Branch: `t3/refresh-outbox-age-hints`, fast-forwarded cleanly to `ada3cfb4` (`git merge --ff-only`, no stash, no push).
- Files: `shared/ui-outbox.js`, `shared/test/ui-files-transfer-focus.js`, one row in `docs/tests.md`, this receipt. No device or screen input, real data, signing, stash, push, delegation or heavy build.

## Why

`shared/ui-outbox.js` keyed its redraw on `JSON.stringify(view) + Math.floor(Date.now() / 60000)`. `UI.ago` (`mac/control.js`) rounds: seconds under a minute, then minutes, then hours, then a date. So an age can cross a rounding boundary (59 s → 1 min, or an hour boundary) *inside* one clock minute and stay stale, while a minute tick rebuilds all rows even when a row older than an hour shows the same label. The `~/orca/tmp/outbox-bench` run (read only) measured both: a no-op 50-row rebuild on every tick, and the missed sub-minute change.

## What changed

`shared/ui-outbox.js`:

- The content key is `JSON.stringify(box)` only. The minute suffix is gone.
- `hintOf(e)` builds the hint once, for both the rebuild and the refresh.
- On an unchanged key, each row's hint is recomputed and written **only** if its text differs. Rows, buttons and focus are untouched, and an identical high-rate push does no DOM write.
- The rebuild path is unchanged: same ordinal naming, same `resumeSend`/`forgetSend` routing, same focus restore, same `outboxHours` select, and `shared/outbox.js` retention is not touched.

`shared/test/ui-files-transfer-focus.js`: `mountOutbox` takes an optional `ago`, and a new block uses a movable clock with `mac/control.js`'s rounding:

- 59.4 s shows `59 s ago`; half a second later, still the same clock minute, it must show `1 min ago`, with the same Resume node still focused.
- A row older than an hour keeps `2 h ago` across a minute: the hint is not written and the row is not rebuilt.

## Tests (pinned Node 22.24.0, `~/orca/tmp/node-22.24.0/bin/node`)

| Run | Exit |
|---|---|
| `shared/test/ui-files-transfer-focus.js` on this tree | 0 |
| `shared/test/outbox.js` on this tree | 0 |
| `ui-files-transfer-focus.js` against `ada3cfb4`'s `shared/ui-outbox.js` (regression first) | 1, `an age crossing a boundary inside one clock minute is refreshed`, `'Paused, 59 s ago' !== 'Paused, 1 min ago'` |
| Mutant: write every hint, unchanged or not | 1, `an unchanged age label writes nothing`, 1 !== 0 |
| Mutant: rebuild on every push | 1, `a time-only refresh keeps the row and its Resume` |

The mutants ran in disposable `git archive HEAD` copies under `~/orca/tmp`, since removed.

## Limits

- Synthetic DOM in Node, not a real browser: no accessibility tree, no device input. The age clock is a test closure over `mac/control.js`'s rounding, not real time.
- No timer was added: with no push, a label can still age until the next update, as before.
- The outbox is mounted once because it is mode-independent.

---

# Receipt: an optional single-edit focus check in the Activity repaint benchmark (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-f6d9dfbd-c3d45bcf5e04f36d`, branch `t3/activity-edit-bench`.
- Base: fast-forward `94eb6cd1..766c7c53` on a clean checkout (no divergence). No push.
- Files: `mac/bench/activity-repaint.html`, `mac/bench/activity-repaint-bench.js`, `docs/tests.md`, this receipt. `AGENTS.md` needed no edit: no line in it became false.
- Folded one optional edit phase into the existing bench instead of taking the scratch fixture: after the 900 time-only pushes and the live Copy reading, the clock is held still, the edited notification row's Copy is focused and left with `Copied`, its title changes, and a fresh clone is rendered. A fresh, equivalent MutationObserver is attached for that one render and drained after it. Asserts: exactly one list rebuild, one row rebuilt, one element added and one removed; the edited row is the one replaced; the unchanged sibling row and its button are the same nodes; focus is on the rebuilt row's new Copy action (the check requires the row and button to be replaced and the new Copy to be the focused one, so an ignored edit that leaves the old focused button reports no restore); and that Copy reads the edited item while the row shows the edited title. All the default time-only counters and assertions are unchanged, and there is still no timing threshold.
- Reference `~/orca/tmp/twindesk-activity-edit-bench` was read only: no file in it was written. The `7469fe08` renderer there is the committed blob `81ca3833a208` (`git show 7469fe08:shared/ui-timeline.js` hashes the same).

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; `.node-version` is 22.24.0, the host node is 26.15.0). Exits read from the logs in `~/orca/tmp/twindesk-activity-edit-verify/logs`.

| Check | Command (pinned node) | Exit | First failure / key output |
|---|---|---|---|
| Shipping, run 1 | `node mac/bench/activity-repaint-bench.js` | 0 | `ok`; 0 rebuilds, 0/0 elements, 0 UI.el, 6 buckets; row/button/focus/label kept; edit: 1 rebuild, 1 row, 1/1 elements, sibling and its button kept, focus restored, edited Copy matches |
| Shipping, run 2 | same | 0 | byte-identical to run 1 |
| Old renderer `7469fe08` | `TIMELINE=~/orca/tmp/twindesk-activity-edit-bench/renderer/ui-timeline-7469fe08.js node mac/bench/activity-repaint-bench.js` | 1 | 2 failures: `the visible edit did not restore focus to the rebuilt row's Copy action`, `the visible edit lost focus to the body`; every time-only and edit counter, the sibling and the edited Copy passed |
| Pre-optimization `f428c5a3^` (scratch `ui-timeline-preopt.js`, blob `3b1c0c97d2c8`) | `TIMELINE=~/orca/tmp/twindesk-activity-edit-verify/ui-timeline-preopt.js node mac/bench/activity-repaint-bench.js` | 1 | 15 failures: 6 rebuilds, 2100 rows, 2100/2100 elements, row, button, focus, label; edit: 0 rebuilds/rows/elements, edited row not replaced, old title and old Copy |
| Push-count override | `PUSHES=300 node mac/bench/activity-repaint-bench.js` | 0 | `ok` (2 buckets crossed) |
| No Chrome | `CHROME=/nonexistent/chrome node mac/bench/activity-repaint-bench.js` | 2 | `skip: no Chrome at /nonexistent/chrome; ... Nothing ran.` |
| `TIMELINE` missing | `TIMELINE=/nonexistent/timeline.js node mac/bench/activity-repaint-bench.js` | 1 | `TIMELINE points at nothing: /nonexistent/timeline.js` |
| Syntax | `node --check mac/bench/activity-repaint-bench.js` | 0 | — |

## Limits

- The state is synthetic, the UI kit is a stand-in and the DOM is headless Chrome; no notification, device, clipboard, contact or network is touched, and no real clipboard is written (the Copy payload is captured by the stand-in `copyLiteral`).
- The counts are the evidence: there is no timing threshold, and elapsed time is not compared.
- Only the benchmark and `node --check` ran, not the full hosted gate or every `shared/test` file.
- The pre-optimization and `7469fe08` runs use scratch copies of those revisions, so they prove this fixture against those blobs, not a full checkout of either.
- No runtime change, live data, device or screen input, contacts, signing, stash, push, delegation or heavy build; the commit is local.

---

# Receipt: two low findings in the Activity repaint benchmark's edit check (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-5aca8d2d-7cf21a7914f8cdd9`, branch `t3/copy-focus-benchmark-fixes`.
- Base: fast-forward `94eb6cd1..7a448b05` on a clean checkout (no divergence). No push.
- Files: `mac/bench/activity-repaint.html`, `mac/bench/activity-repaint-bench.js`, `docs/tests.md`, `receipt.md`. `AGENTS.md` needed no edit: no line in it became false.
- Finding 1, a false restore: `editFocusRestored` was `editLiveRow != null && editLiveRow.contains(editActive) && isCopy(editActive)`. When the edit is ignored the old row and its still-focused Copy survive, so the check reported yes with nothing rebuilt. It now requires the row to be the replaced one, the live Copy to be a different button from the one focused before the edit, and that new Copy to be the focused element: `editRowReplaced && editLiveBtn != null && editLiveBtn !== editBtn && editActive === editLiveBtn && isCopy(editActive)`.
- Finding 2, wrong wording: the edit attaches a new MutationObserver, not the time-only one. The bench header, the fixture comment, the `docs/tests.md` row and the earlier receipt entry now say a fresh, equivalent observer.

## Verification

Pinned interpreter `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0; `.node-version` is 22.24.0, the host node is 26.15.0). Headless Chrome at `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` with a disposable profile per run (the bench makes and removes it). Exits read from the logs in `~/orca/tmp/twindesk-activity-focus-verify/logs`.

| Check | Command (pinned node) | Exit | First failure / key output |
|---|---|---|---|
| Shipping, run 1 | `node mac/bench/activity-repaint-bench.js` | 0 | `ok`; 0 rebuilds, 0/0 elements, 6 buckets; row/button/focus/label kept; edit: 1 rebuild, 1 row, 1/1 elements, edited row replaced, sibling and its button kept, `focus restored on the rebuilt Copy: yes`, edited Copy matches |
| Shipping, run 2 | same | 0 | byte-identical to run 1 (`diff` empty) |
| Pre-optimization `f428c5a3^` (scratch `ui-timeline-preopt.js`, blob `ba836824`, the same blob as `git show f428c5a3^:shared/ui-timeline.js`) | `TIMELINE=~/orca/tmp/twindesk-activity-focus-verify/ui-timeline-preopt.js node mac/bench/activity-repaint-bench.js` | 1 | 16 failures: 6 rebuilds, 2100 rows, 2100/2100 elements, row, button, focus, label; edit: 0 rebuilds/rows/elements, edited row not replaced, `focus restored on the rebuilt Copy: NO`, old title and old Copy, and `the visible edit did not restore focus to the rebuilt row's Copy action` |
| Old renderer `7469fe08` (regression: still only the focus case) | `TIMELINE=~/orca/tmp/twindesk-activity-edit-bench/renderer/ui-timeline-7469fe08.js node mac/bench/activity-repaint-bench.js` | 1 | 2 failures: `the visible edit did not restore focus to the rebuilt row's Copy action`, `the visible edit lost focus to the body`; `focus restored on the rebuilt Copy: NO` |
| Syntax | `node --check mac/bench/activity-repaint-bench.js` | 0 | — |

- Before this fix the pre-optimization run reported `focus restored on the rebuilt Copy: yes · focus lost: NO · active after: BUTTON:"Copied"` with 15 failures (the previous receipt's log in `~/orca/tmp/twindesk-activity-edit-verify/logs/preopt.log`). After it the same ignored edit reports `NO` and gains the focus failure (16), so an ignored edit no longer reads as a successful restore. The shipping run is unchanged at `yes`.

## Limits

- The state is synthetic, the UI kit is a stand-in and the DOM is headless Chrome; no notification, device, clipboard, contact or network is touched, and no real clipboard is written (the Copy payload is captured by the stand-in `copyLiteral`).
- The counts are the evidence: there is no timing threshold, and elapsed time is not compared.
- Only the benchmark and `node --check` ran, not the full hosted gate or every `shared/test` file.
- The pre-optimization and `7469fe08` runs use scratch copies of those revisions, so they prove this fixture against those blobs, not a full checkout of either.
- No runtime change, live data, device or screen input, contacts, signing, stash, push, delegation or heavy build; the commit is local.

---

# Receipt: `766c7c53..29684977` integrated onto `043fe040` (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-6a2fef67-7d09477caf174fc8`, branch `t3/integrate-activity-benchmark`.
- Base: fast-forward `94eb6cd1..043fe040` on a clean checkout (no divergence). No push.
- Change: the net `766c7c53..29684977` only. `mac/bench/activity-repaint-bench.js` and `mac/bench/activity-repaint.html` are exactly the `29684977` blobs (`043fe040` still had the `766c7c53` ones, so the applied diff is byte-identical to the net diff). `docs/tests.md`: only the two corrected lines (the Activity repaint runner paragraph and the `Activity repaint on an unchanged list` row); every other row is kept. `receipt.md`: the net delta's 65 lines (both source receipts, verbatim) appended once; every earlier receipt is kept. No runtime file changed. `AGENTS.md` needed no edit: no line in it became false.
- A second discrepancy, not fixed here: the second source receipt says the pre-optimization scratch blob is `ba836824`, but `git show f428c5a3^:shared/ui-timeline.js` hashes to `3b1c0c97d2c8` (what the first receipt says). The receipts are kept as written.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0; `TMPDIR=$HOME/orca/tmp`; logs in `~/orca/tmp/t3-integrate-activity-benchmark/logs/`)

| Check | Command | Exit | First failure / key output |
|---|---|---|---|
| Shipping, run 1 | `PUSHES=900 node mac/bench/activity-repaint-bench.js` | 0 | `ok`; 0 rebuilds, 0/0 elements, 0 UI.el, 6 buckets; row/button/focus/label kept; edit: 1 rebuild, 1 row, 1/1 elements, sibling and its button kept, focus restored, edited Copy matches |
| Shipping, run 2 | same | 0 | byte-identical to run 1 (`diff` empty) |
| Old renderer `7469fe08` | `TIMELINE=.../ui-timeline-7469fe08.js node mac/bench/activity-repaint-bench.js` (blob `81ca3833a208`) | 1 | 2 failures: `the visible edit did not restore focus to the rebuilt row's Copy action`, `the visible edit lost focus to the body`; every time-only and edit counter, the sibling and the edited Copy passed |
| Pre-optimization `f428c5a3^` | `TIMELINE=.../ui-timeline-preopt.js node mac/bench/activity-repaint-bench.js` (blob `3b1c0c97d2c8`) | 1 | 16 failures: 6 rebuilds, 2100 rows, 2100/2100 elements, row, button, focus, label; edit: 0 rebuilds/rows/elements, edited row not replaced, `focus restored on the rebuilt Copy: NO`, old title and old Copy |
| Syntax | `node --check mac/bench/activity-repaint-bench.js` | 0 | — |
| Whitespace | `git diff --check` | 0 | — |

## Limits

- The state is synthetic, the UI kit is a stand-in and the DOM is headless Chrome with a disposable profile per run; no notification, device, clipboard, contact or network is touched.
- The counts are the evidence: there is no timing threshold, and elapsed time is not compared.
- Only the benchmark, `node --check` and `git diff --check` ran, not the full hosted gate or every `shared/test` file.
- The `TIMELINE` runs use scratch copies of those revisions, so they prove this fixture against those blobs, not a full checkout of either.
- No production edit, real data, device or screen input, contacts, signing, stash, push, delegation or heavy build; the commit is local.

### Activity benchmark reference checksums

The two identifiers above describe the same renderer bytes. For `f428c5a3^`,
the Git blob ID starts with `ba836824ec62` and the file SHA-1 starts with
`3b1c0c97d2c8`. For `7469fe08`, the Git blob ID starts with `ffddc4e75b50`
and the file SHA-1 starts with `81ca3833a208`. Verified with git rev-parse
and git show piped to shasum. Git includes an object header in its hash.

# Receipt: Phone Files folder rows are keyboard reachable (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-bfdb35e3-2122ca8008268ec0`.
- Base: fast-forward `94eb6cd1..043fe040` on a clean checkout (`git merge --ff-only 043fe040`). No push.
- Task: the Mac Files evidence report `~/orca/tmp/mac-files-report-766c7c53.md`, finding F1 (P1): a Phone Files folder row was pointer-only, so a keyboard could not enter a folder.

## What changed

- `shared/ui-pfiles.js` (+5/−1): a directory row's chevron is now a native `<button class="chev hub-fs-open">` named `Open {folder}` (the folder name filled in), whose click runs the same `open(join(name))` as the row. The row stays a plain div with no `tabindex`, its checkbox is untouched, and its pointer click is untouched: `UI.row`'s handler ignores targets inside `input,button,select`, so a button click opens exactly once and a click elsewhere on the row opens exactly once. File rows keep only Save.
- `shared/phonehub.css` (+9): `.hub-fs-open` resets the native button to the chevron look, keeps a 24×24 minimum target without growing the row, and gives `:hover` and `:focus-visible` states from existing tokens.
- `shared/lang/*.js` (one line in each of the nine catalogs): `Open {folder}`; the non-English values translate Open and keep the placeholder. English stays the key.
- `shared/test/ui-pfiles.js` (+36): the regression, written first. It asserts the folder row's native button and name, that the row has no `tabindex`, that a file row still has only Save, that the checkbox still selects without a list request, that the button opens the folder exactly once, and that a plain row click still opens it exactly once.
- `docs/tests.md`: a new `Phone file keyboard` row.
- `receipt.md`: this receipt appended.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0; logs in `~/orca/tmp/t3-bfdb35e3-2122ca8008268ec0/logs/`)

| Check | Command | Exit |
|---|---|---|
| Red at `043fe040` | `node shared/test/ui-pfiles.js` in `~/orca/tmp/t3-bfdb35e3-2122ca8008268ec0/red`, holding `043fe040`'s `shared/ui-pfiles.js` and this test | `1` (AssertionError: `a folder row has a native control`) |
| Phone Files | `node shared/test/ui-pfiles.js` | `0` (5 pass, 0 fail) |
| i18n catalogs | `node shared/test/i18n.js` | `0` (`3915 catalog entries passed`) |
| Mac i18n | `node shared/test/mac-i18n.js` | `0` |
| Mac i18n features | `node shared/test/i18n-mac.js` | `0` |
| Phone error i18n | `node shared/test/i18n-phone-errors.js` | `0` |
| Language pick | `node shared/test/lang-pick.js` | `0` |
| Syntax | `node --check` on the nine catalogs and `shared/ui-pfiles.js` | `0` (each) |

## Limits

- No Phone Files browser fixture exists in this tree and none was added, so native Enter and Space activation on the button was not exercised: that is the browser's behavior for a real `<button>`, while the synthetic fixture runs the same click handler. A rendered fixture would be a new full UI-kit page, beyond this narrow change.
- The DOM is synthetic: no real browser layout, paint or screen reader was exercised. No device, contacts or screen input was used.
- Only the suites above ran, not the full hosted gate.
- No real data or file transfer, device or screen input, contacts, signing, push, stash, delegation or heavy build was used. The only Git action is a local commit.

---

# Receipt: Mac Mesh sidebar keeps the keyboard across a rebuild (SubQ writer, round 1/3)

- Worktree: `~/.t3/worktrees/twindesk/t3-3fbb74dc-e6ede5984677e15f` (the completed lane's idle checkout, clean at `30a7844d`; verified with `git status --porcelain` before branching)
- Branch: `t3/sidebar-rename-focus`, base `d5e53022`
- Files: `mac/mesh/ui-start.js`, `mac/mesh/test/sidebar-rest.test.js`, `shared/test/i18n-mac-shell.js`, `docs/tests.md`, this receipt. No push, no device, no build, no archive.
- Reference only: `~/orca/tmp/twindesk-home-bench` (README and its measured result at `8e7c2a1e`: one rename rebuilds every tile and a focused sibling loses both its node and its focus).

## Finding

`renderPhones` keeps a JSON key; an unchanged push and a ping-only change take the fast path (`paintSubs`, no DOM rebuild), but any structural change (a rename, connect state, selection) calls `replaceChildren` on `#phones`. Every tile is a new node, so the keyboard falls back to `BODY`. The ping fast path was right and is kept.

## Fix (code `mac/mesh/ui-start.js`, +30/−2)

- Each restorable control carries `data-focus-key`: a tile `tile:<id>`, its forget × `forget:<id>`, the fold button `more`.
- Before `replaceChildren`, `focusKeyIn(list, document.activeElement)` reads the key by walking up to `#phones` (null when the focus is outside the list or on the list).
- After it, `findByFocusKey` looks for that exact key and focuses it with `{ preventScroll: true }` (a plain `focus()` only if the option itself throws). A missing key means the device or control is gone, so nothing is focused: another device's key never matches.
- The key guard and `paintSubs` are untouched.

## Tests

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin` (Node v22.24.0, the `.node-version` pin). `NODE_PATH` for the two mesh suites pointed read-only at the coordinator worktree's `node_modules` (`ws`); nothing was installed.

| Check | Command | Exit |
|---|---|---|
| Sidebar renderer | `node --test mac/mesh/test/sidebar-rest.test.js` | 0 (8 pass, 0 fail) |
| Mesh ping push | `node mac/mesh/test/rtt-push.test.js` | 0 (`the Mesh ping path stays light`) |
| Mesh phone route | `node mac/mesh/test/phones.test.js` | 0 (all passed) |
| Shell i18n | `node shared/test/i18n-mac-shell.js` | 0 |
| Shell first run | `node shared/test/ui-mac-shell-first-run.js` | 0 (8 pass) |
| Mac features i18n | `node shared/test/i18n-mac-features.js` | 0 |
| Phone select | `node shared/test/phone-want-select.js` | 0 (`ok`) |
| Syntax | `node --check` on both changed `.js` | 0 each |

Regression first: the new focus tests failed on the unfixed tree (rename and fold: `focused` undefined; the ping test was green). Mutants, each applied alone to the fixed file, run, then reverted:

| Mutant | Caught by |
|---|---|
| no restore (`keep = null`) | rename and fold tests |
| wrong fallback (`findByFocusKey(...) || list.children[0]`) | the device-leaves test (another device got the focus) |
| plain `focus()` instead of `preventScroll` | rename and fold tests |

## Limits

- The focus is the vm stub's, not real browser focus: the test's `Element.focus` records the options and the active element; the browser fixture in the bench was not run (it needs an extracted archive, and disk is low).
- The bench directory was read only; nothing in it was written or recreated.
- No device, screen input, contact, real data, signing, push, stash, delegation or heavy build was used.
- The reported behavior is at this tree only.

---

# Receipt: the sidebar focus restore stays inside the list (SubQ writer, membership follow-up)

- Worktree: `~/.t3/worktrees/twindesk/t3-3fbb74dc-e6ede5984677e15f`
- Branch: `t3/sidebar-focus-membership`, from `98473125` (`git status --porcelain` was empty before branching)
- Files: `mac/mesh/ui-start.js` (+7/−2), `mac/mesh/test/sidebar-rest.test.js` (+13/−1), `docs/tests.md`, this receipt. No Forget behavior, signing, push, stash or delegation.

## Finding

`focusKeyIn(root, active)` walked up from `active` and returned the first `data-focus-key` it saw, stopping only if it happened to reach `#phones`. When the focused element was outside the list, the walk never reached `root`, so a matching key on an outside control was accepted, and `findByFocusKey` then moved the keyboard to the tile with that key inside the list.

## Fix

`focusKeyIn` now keeps the first key it sees on the way up but returns it only once the walk reaches `root`; an element outside `#phones` yields `null`, so nothing in the list is focused. The tile, forget × and fold keys and the `findByFocusKey` restore are unchanged.

## Tests

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0, the `.node-version` pin). `NODE_PATH` for the two mesh suites pointed read-only at the coordinator worktree's `node_modules` (`ws`); nothing was installed. Logs: `~/orca/tmp/twindesk-sidebar-focus-membership`.

Regression first: a new test puts an artificial control outside the list on `document.body` with `data-focus-key = tile:b`, focuses it, then renames `b`. On the unfixed tree the rebuilt tile `b` was focused (assertion `actual: true, expected: undefined`); after the fix it is not, the outside control keeps its single focus call, and no list child is focused.

| Check | Command | Exit |
|---|---|---|
| Sidebar renderer | `node --test mac/mesh/test/sidebar-rest.test.js` | 0 (9 pass, 0 fail) |
| Mesh ping push | `node mac/mesh/test/rtt-push.test.js` | 0 (`the Mesh ping path stays light`) |
| Mesh phone route | `node mac/mesh/test/phones.test.js` | 0 (all passed) |
| Shell i18n | `node shared/test/i18n-mac-shell.js` | 0 |
| Shell first run | `node shared/test/ui-mac-shell-first-run.js` | 0 (8 pass) |
| Mac features i18n | `node shared/test/i18n-mac-features.js` | 0 |
| Phone select | `node shared/test/phone-want-select.js` | 0 (`ok`) |
| Syntax | `node --check` on `mac/mesh/ui-start.js` and `mac/mesh/test/sidebar-rest.test.js` | 0 each |

## Limits

- The focus is the vm stub's (`Element.focus` records the options and sets `activeElement`), not real browser focus; the stub does not blur the previous element, so the assertions read the focused tile and the outside control's focus count rather than the active element.
- No browser, device, screen input, contact, real data, signing, push, stash, delegation or heavy build was used.
- The reported behavior is at this tree only.

# Receipt: Phone Files status is a polite live region (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-6a2fef67-7d09477caf174fc8`, verified clean at `ca982a04` before branching. Local branch `t3/phone-files-status-live` from `38d2c00a`. No push.
- Task: the Mac Files evidence report `~/orca/tmp/mac-files-report-766c7c53.md`, finding F4 (P2): Phone Files async status and errors were not announced. Confirmed at `shared/ui-pfiles.js:86`, where the status line was a plain `div.hint`.

## What changed

- `shared/ui-pfiles.js` (+3/−1): the status line gains `role="status"` and `aria-live="polite"`, the same pair `shared/ui-media.js` and `mac/ui-files.js` already use. Its writers are unchanged: Save and Send progress, listing errors, `fs.done` errors and the listing's free-space line. Row names stay in the list and never enter this region. **Corrected by the R2 receipt below:** the status line carries a saved file's name, the open folder and raw error text, so making that same line live reads them aloud. The line is no longer live; a separate hidden region announces generic words.
- `shared/test/ui-pfiles.js` (+17/−2): the regression, written first. It asserts both live attributes, that a listing error's text reaches the region, and that a successful listing with a file named `secret.txt` shows only `12.0 GB free of 64.0 GB`, never the name. **Corrected below:** it checked the attributes but not the names, folder and errors that the live line also received.
- `docs/tests.md`: a new `Phone file status` row.
- `receipt.md`: this receipt.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0; logs in `~/orca/tmp/t3-6a2fef67-7d09477caf174fc8/logs/`)

| Check | Command | Exit |
|---|---|---|
| Red at `38d2c00a` | `node shared/test/ui-pfiles.js` with the new test and the old source | `1` (5 pass, 1 fail: the live-region test's first assertion) |
| Phone Files | `node shared/test/ui-pfiles.js` | `0` (6 pass, 0 fail) |
| Syntax | `node --check shared/ui-pfiles.js` and `node --check shared/test/ui-pfiles.js` | `0` (each) |
| Whitespace | `git diff --check` | `0` |

## Limits

- The DOM is synthetic: the attributes and text changes are asserted, but no screen reader, real browser layout or paint was exercised.
- The free-space line shares the live region, since it is the folder's status and not a file name. A listing with unchanged free space may still mutate the text node, so a screen reader's repeat behavior is not measured here. **Corrected below:** it shares only the hidden announcement region, never the visible line; Save, Send and errors are announced as generic words there.
- No Phone Files browser fixture exists in this tree and none was added; a rendered fixture would be a new full UI-kit page, beyond this narrow change.
- Only the Phone Files suite and the syntax checks above ran, not the full hosted gate.
- No new worktree, full archive, real data, device or screen input, contacts, signing, stash, push, delegation or heavy build was used. The only Git action is a local commit; the only scratch is the two logs above.

# Receipt R2: Phone Files announces generically, never names, folders or raw errors (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-6a2fef67-7d09477caf174fc8`, at `520cd964`, local branch `t3/phone-files-status-live`. No push.
- Why R2: `520cd964` made the visible Phone Files status line itself the polite live region. That line is written with a saved file's name (`names[0]`), with the open folder for a Send, and with the raw error text, which can carry a path. A screen reader would read each aloud.
- The two claims corrected in place above: the status line does receive names, and the regression checked the attributes but not what reached the region.

## What changed

- `shared/ui-pfiles.js`: the visible `status` line keeps exactly the text it showed and is no longer live. A separate visually hidden `live` region carries `role="status"` and `aria-live="polite"` and receives only generic text: `Saving` (existing catalog key) after a Save, `Sending…` after a drop, `That didn’t work` for a listing or action error, and the listing's free-space text, which has no names. No file name, folder or raw error goes there.
- `shared/phonehub.css`: `.hub-fs-live`, the standard clipped visually hidden rule.
- `shared/test/ui-pfiles.js`: the regression. The visible line has no `role` or `aria-live`, the hidden region has both. A listing error `Permission denied: /Users/me/secret.txt` stays verbatim on screen while the region says `That didn’t work`. A listing with `secret.txt` repeats only `12.0 GB free of 64.0 GB`. One Save shows `Saving secret.txt to Mac’s Downloads…` on screen and `Saving` in the region. A dropped `/Users/me/secret.txt` in `Docs` shows `Sending a file to Docs…` and `Sending…`. A failed action `ENOENT: /Users/me/secret.txt` stays on screen and the region says `That didn’t work`.
- `docs/tests.md`: the `Phone file status` row corrected to the split and the generic announcements.
- `receipt.md`: this receipt.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0)

| Check | Command | Exit |
|---|---|---|
| Red at `520cd964` | `node shared/test/ui-pfiles.js` with the new test and the old source, in a scratch copy under `~/orca/tmp/pfiles-status-red.Vagvj6` | `1` (5 pass, 1 fail: the visible status still had `aria-live="polite"`) |
| Phone Files | `node shared/test/ui-pfiles.js` | `0` (6 pass, 0 fail) |
| Syntax | `node --check shared/ui-pfiles.js` and `node --check shared/test/ui-pfiles.js` | `0` (each) |
| Whitespace | `git diff --check` | `0` |

## Limits

- The DOM is synthetic: the attributes and text changes are asserted, but no screen reader, real browser layout or paint was exercised, so the hidden rule is not rendered here.
- `Saving` is the existing catalog key; most languages leave it in English (Hebrew translates it). Send and the error use `Sending…` and `That didn’t work`, which the catalogs translate. That gap is in the catalog, not introduced here.
- Repeated identical announcements are not measured: a screen reader's repeat behavior for the same text is outside a synthetic DOM.
- Only the Phone Files suite and the checks above ran, not the full hosted gate.
- No new worktree, full archive, real data, device or screen input, contacts, signing, push, stash, delegation or heavy build was used. The only Git action is a local commit; the only scratch is the red-run copy above.

# Receipt R3: Localized `Saving` announcement in the shared catalogs (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-303eba79-1f953e41d9e5e9c7`, fast-forwarded from `94eb6cd1` to local `02fec6dd` (376 commits, clean tree, `git merge --ff-only`). No push.
- Scope: `shared/lang/*.js` only. No Phone Files runtime or test file was edited.

## What changed

- `shared/lang/{zh-CN,zh-TW,ru,tr,pt-BR,de,es}.js`: the existing `"Saving"` entry, which still held the English fallback, now carries the language's wording, matching its own catalog conventions (`正在保存`, `正在儲存`, `Сохранение`, `Kaydediliyor`, `Salvando`, `Wird gespeichert`, `Guardando`).
- `shared/lang/he.js` already had `"Saving": "שומר"`; it was left unchanged. `en.js` is the source and was left unchanged.
- `Sending…` and `That didn’t work` were checked: every one of the eight non-English catalogs already translates both, so no catalog changed for them.
- No key was added or removed, so the placeholder and extra-key rules are untouched.

## Missing-localization evidence (same script before and after)

```sh
node -e 'const I18n=require("./shared/i18n.js");const en=require("./shared/lang/en.js");
for (const k of ["Saving","Sending…","That didn’t work"]) {
  const missing=I18n.LANGUAGES.filter(l=>l!=="en").filter(l=>require("./shared/lang/"+l+".js")[k]===en[k]);
  console.log(JSON.stringify(k),"untranslated in:",missing.length?missing.join(", "):"none"); }'
```

| Key | Before | After |
|---|---|---|
| `Saving` | `zh-CN, zh-TW, ru, tr, pt-BR, de, es` | `none` |
| `Sending…` | `none` | `none` |
| `That didn’t work` | `none` | `none` |

## Exits (Node from the environment)

| Check | Command | Exit |
|---|---|---|
| Catalog | `node shared/test/i18n.js` | `0` (3915 entries passed) |
| Mac source keys | `node shared/test/mac-i18n.js` | `0` |
| Mac i18n | `node shared/test/i18n-mac.js` | `0` |
| Android | `node shared/test/android-i18n.js` | `0` (1716 texts in 8 languages) |
| iPhone | `node shared/test/ios-i18n.js` | `0` (1195 texts in 8 languages) |
| Web | `node shared/test/web-i18n.js` | `0` (630 texts in 8 languages) |

## Limits

- `shared/test/i18n.js` checks that each key is present with matching placeholders, not that a translation reads well. The new values follow the same catalogs' existing wording, but native-speaker review remains for quality.
- Only the six Node i18n checks above ran. The Electron i18n window tests, device installs and rendering were not run.
- No Phone Files runtime/test edit, device or screen input, contacts, signing, stash, push, delegation or heavy build was used. The only Git action is a local commit on top of `02fec6dd`.

---

# Receipt: the two-process cursor-portal fixture waits for the transition (SubQ writer FIX)

- Worktree: `.t3/worktrees/twindesk/t3-e44f027e-f5a097515dc3efde`
- Branch: `t3/stabilize-cursor-portal-test`, base `fd5388d2` (fast-forwarded from `94eb6cd1`; clean worktree)
- Files: `shared/test/cursor-portals-process.js`, this receipt. No runtime change, no push, no device or screen input, no contacts, no signing, no heavy build, no delegation, no stash.

## Finding

The fixture synchronized the two peers with `await pause()` (`setTimeout` 50 ms) after `portal` and after `return`. Under the coordinator sweep the forwarded wire message sometimes arrived after that pause: 7 of 40 parallel runs failed on the old code, 6 at line 80 (`outB.mode` `home` vs `driven`) and one at line 85 (`homeA.mode` `driving` vs `home`). It passed standalone. A fixed pause is a guess at delivery time, not a check.

## Fix

- Each peer reports every KVM mode change: `kvm.on('where', …)` sends `{ type: 'where', mode, prev }`.
- `waitWhere(child, mode, label)` registers a waiter before the trigger and resolves only when that child reports the expected mode; it rejects after `WAIT_MS` (2000 ms) naming the child and the mode. `cleanup()` clears its timer.
- After `portal`, the coordinator waits for A `driving` and B `driven`; after `return`, it waits for A and B `home`. The existing `assert.equal` checks stay, so a reached-but-wrong state still fails.
- The pause after `init` is removed: `init` and the following `state` request travel on the same IPC channel, so they are already ordered.
- `CURSOR_PORTALS_WIRE_DELAY_MS` (default 0) delays the coordinator's wire forwarding, so the fixture itself can be proved under synthetic delayed delivery. It is inert unless set.

## Exits (read from the log)

Node v26.15.0 on the host.

| Check | Command | Exit |
|---|---|---|
| Normal | `node shared/test/cursor-portals-process.js` | 0 (`two-process IPC simulation: MSI portal and return passed`) |
| Synthetic delivery delay, 250 ms | `CURSOR_PORTALS_WIRE_DELAY_MS=250 node shared/test/cursor-portals-process.js` | 0 (same line) |
| Same 250 ms delay injected externally, current fixture | `PROOF_WIRE_DELAY_MS=250 NODE_OPTIONS="--require $HOME/orca/tmp/cp-proof/delay-wire.js" node shared/test/cursor-portals-process.js` | 0 (same line) |
| Same 250 ms delay injected externally, old fixture at `fd5388d2` | same, run from `~/orca/tmp/cp-proof` | 1 (`'home' !== 'driven'` at old line 80) |
| Coordinator sweep, normal, 60 parallel | same as Normal | 60/60 exit 0 |
| Coordinator sweep, 250 ms delay, 20 parallel | same as delay row | 20/20 exit 0 |
| Failure check: wait for a transition that never happens (`waitWhere(b, 'driving')` in a scratch copy) | same as Normal | 1 (`timed out after 2000 ms waiting for B to be driving`) |
| Adjacent: rule model | `node shared/test/cursor-portals.js` | 0 |
| Adjacent: KVM routing | `node shared/test/cursor-portals-kvm.js` | 0 |
| Adjacent: IPC | `node shared/test/cursor-portals-ipc.js` | 0 |
| Adjacent: editor | `node shared/test/cursor-portals-ui.js` | 0 |
| Syntax | `node --check shared/test/cursor-portals-process.js` | 0 |

## Docs

- `docs/tests.md` needs no change: no row describes this fixture's timing, and the product behavior it covers is unchanged. The Gate section already runs it as part of `shared/test/*.js`.

## Limits

- The synchronization observes KVM mode transitions, not the wire message itself: a run that ends in the expected mode passes even if it took an unexpected path. The existing state and helper-command assertions still pin the path's outcome.
- `WAIT_MS` is 2000 ms, so a transition slower than that fails instead of hanging; the whole fixture keeps its 5 s guard.
- The 250 ms delay is a synthetic proof knob, not a claim about real transport latency. The real take timeout is 1000 ms, so a longer proof delay times out by design.
- No device, screen input, contacts, signing, heavy build, push, stash or delegation ran.

---

# Receipt: Phone Files selection keeps its rows and focus (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-079f7f55-74442f3e78fed1dd`, branch `t3/phone-files-checkbox-focus`.
- Base: fast-forward `94eb6cd1..043fe040` on a clean checkout. No push.
- Scope: only F2 from `~/orca/tmp/mac-files-report-766c7c53.md`: a Phone Files selection rebuilt the whole list, detaching the focused checkbox. F1 (keyboard-operable folder rows), F3-F12, folder navigation, the inline editors' own focus and the File Shelf are not touched.
- Change: `shared/ui-pfiles.js` now has `paintChosen()`, used by every selection-only path (checkbox toggle, Shift range, All, Save, confirmed Delete, Done). It toggles each painted row's `chosen` class and checkbox in place, and refreshes the selection bar and Rename/Move visibility, instead of `list.replaceChildren(...)`. Rows remember their name in `_fsName`. A full `paint()` still runs when an inline Rename/Move editor opens or closes (guarded by `paintedEditing`), and on navigation, listing, device change and import, so no editor is left behind. Every action and the selection state are unchanged.
- Regression first: a new case in `shared/test/ui-pfiles.js` focuses a checkbox, selects it, selects a second row and deselects; it asserts `document.activeElement`, node identity and attachment after each step. It fails on `043fe040` and passes with the fix.
- `docs/tests.md`: new `Phone file selection focus` row.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0, `.node-version`; host node 26.15.0; logs in `~/orca/tmp/t3-pfiles-focus/`)

| Check | Command | Exit |
|---|---|---|
| Red, base `043fe040` | `node shared/test/ui-pfiles.js` in a scratch tree with `043fe040`'s `shared/ui-pfiles.js` | `1` (`the chosen row stays in the list`) |
| Green, fixed | `node shared/test/ui-pfiles.js` | `0` (5 pass, 0 fail) |
| Syntax | `node --check shared/ui-pfiles.js` and `node --check shared/test/ui-pfiles.js` | `0` both |
| Host Node 26.15.0 | `node shared/test/ui-pfiles.js` | `0` (5 pass, 0 fail) |

## Limits

- The DOM is synthetic: the harness models focus, node attachment and click dispatch, but there is no real browser layout, paint, accessibility tree or screen reader, and no device or screen input.
- The red tree holds only `043fe040`'s `shared/ui-pfiles.js` plus this worktree's `shared/ui-share-lists.js` and test, so it is not a full merge.
- Only `shared/test/ui-pfiles.js` ran (no other suite consumes `shared/ui-pfiles.js`); not the full hosted gate or any Android/iOS/Mac build.
- No real data, contacts, signing, push, stash, delegation or heavy build was used. The only Git action is a local commit.

---

# Receipt: Phone Files Shift-click keeps its endpoint checked (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-079f7f55-74442f3e78fed1dd`, branch `t3/phone-files-checkbox-focus`.
- Base: `6fbbbf56` on a clean checkout. No push.

## R2 finding and what was wrong

A Shift-click on a Phone Files checkbox called `preventDefault()` and then `shiftSelect()` in place. Chrome toggles a checkbox before the click handler and, because the click was canceled, restores its pre-click checked state after the handler returns. `shiftSelect()` had already checked the range's endpoint through `paintChosen()`, so the browser then unchecked that endpoint: the row stayed `chosen` while its checkbox read unchecked.

## Chrome evidence (real DOM, trusted input)

A scratch page (`~/orca/tmp/pfiles-r2/pfiles.html`) loads the real `shared/ui-share-lists.js` and `shared/ui-pfiles.js` with a stand-in UI kit on the real document, delivers five synthetic `fs.list` entries, anchors on `file1.txt` with an ordinary click, marks every row node and focuses `file10.txt`. A CDP driver (`~/orca/tmp/pfiles-r2/cdp.js`) sends a trusted Shift mouse click (`Input.dispatchMouseEvent`, modifiers 8):

| Tree | After Shift-click `file10.txt` | Rows rebuilt | Focus |
|---|---|---|---|
| `6fbbbf56` | chosen `file1, file2, file10`; checked `file1, file2` (endpoint unchecked) | no | on the endpoint checkbox |
| fixed | chosen and checked `file1, file2, file10` | no | on the endpoint checkbox |

On the fixed tree the same run then Shift-clicks `file2` (range kept), plain-clicks `file2` twice (deselect, then select as the new anchor) and Shift-clicks `Zebra`; each step's chosen rows and checked boxes agree and no row node is replaced. Chrome 159.0.8154.108, headless.

## Change

`shared/ui-pfiles.js`: a checkbox Shift-click no longer prevents the click. The row's click records the Shift key, and the change that follows runs `shiftSelect()` instead of the single toggle. A normal click still toggles and sets the anchor; the range, focus and in-place update are unchanged. `docs/tests.md`: the `Phone file selection keeps rows, focus and checked state` row now states the Shift-click endpoint and focus.

## Regression

`shared/test/ui-pfiles.js` now asserts that after a Shift-click the checked rows equal the chosen rows, that focus is still on the endpoint checkbox and that its row was not rebuilt; it also keeps the already-checked second Shift-click.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0, `.node-version`; host node 26.15.0; logs in `~/orca/tmp/pfiles-r2/logs/`)

| Check | Command | Exit |
|---|---|---|
| Red, base `6fbbbf56` | `node shared/test/ui-pfiles.js` in `~/orca/tmp/pfiles-r2/red` with `6fbbbf56`'s `shared/ui-pfiles.js` | `1` (`AssertionError`: expected `['Zebra','file1.txt','file2.txt']`, actual `['Zebra','file1.txt']`) |
| Green, fixed | `node shared/test/ui-pfiles.js` | `0` (5 pass, 0 fail) |
| Syntax | `node --check shared/ui-pfiles.js` and `node --check shared/test/ui-pfiles.js` | `0` both |
| Host Node 26.15.0 | `node shared/test/ui-pfiles.js` | `0` (5 pass, 0 fail) |

## Limits

- The Chrome page and CDP driver are scratch (`~/orca/tmp/pfiles-r2`), not committed; the committed regression is the Node harness, which models the browser's canceled-click revert.
- The Chrome page uses a stand-in UI kit and synthetic list entries: no real phone, file, device or screen input.
- The red tree holds only `6fbbbf56`'s `shared/ui-pfiles.js` plus this worktree's `shared/ui-share-lists.js` and test, so it is not a full merge.
- Only `shared/test/ui-pfiles.js` ran (no other suite consumes `shared/ui-pfiles.js`); not the full hosted gate or any Android/iOS/Mac build.
- No real data, contacts, signing, push, stash, delegation or heavy build was used. The only Git action is a local commit.

---

# Receipt R3: Phone Files selection and select-all integrated onto the status fix (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-b5716207-001fac7809d73dac`, branch `t3/integrate-pfiles-receipts`.
- Base: fast-forward `94eb6cd1..0aad4c25` on a clean checkout (it already carries the status fix through `02fec6dd` and the sidebar focus fix `fd5388d2`). Then only the net `98473125..168dbed1` (`ba13c433`, `168dbed1`) was squash-merged onto it. No push, no stash.
- Preserved: the visible status line and its separate polite region, the sidebar focus membership fix, and every other `0aad4c25` change. The conflicts were the test's `mountPfiles` return object and the end of this file. `shared/ui-pfiles.js` after the merge is byte-identical to `git merge-file` of `0aad4c25` with the net source change, so there is no extra edit. The test's return object is the union of both sides (`status, live, done, drop` from the checkout, `el, pressKey` from the source); every other line the source test diff adds is present. `docs/tests.md` takes the source row as amended by `168dbed1` (Cmd/Ctrl+A and the Shift endpoint), and the source receipt delta above is appended once, verbatim.

## R3 correction

The R3 commit message (`168dbed1`) reports the available Node as 22.22.3 and says the pinned 22.24.0 is not installed. That does not hold in this checkout: `~/orca/tmp/node-22.24.0/bin/node` is v22.24.0 and matches `.node-version` (`22.24.0`), so every exit below was measured with the pin, not the host Node. The source receipt's `5 pass` is for its own tree; this integrated tree runs 8 tests.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0; host node v26.15.0; logs in `~/orca/tmp/t3-pfiles-r3-integrate/logs/`)

| Check | Command | Exit |
|---|---|---|
| Red, `0aad4c25`'s `shared/ui-pfiles.js` and `shared/ui-share-lists.js` plus the integrated test | `node shared/test/ui-pfiles.js` in `~/orca/tmp/t3-pfiles-r3-integrate/red` | `1` (5 pass, 3 fail: the Shift-click endpoint was rebuilt, the in-place selection lost its checkbox, and Cmd/Ctrl+A was `expected: true, actual: false`) |
| Green, integrated | `node shared/test/ui-pfiles.js` | `0` (8 pass, 0 fail) |
| Syntax | `node --check shared/ui-pfiles.js` and `node --check shared/test/ui-pfiles.js` | `0` both |
| Host Node 26.15.0 | `node shared/test/ui-pfiles.js` | `0` (8 pass, 0 fail) |
| Selection diff | `shared/ui-pfiles.js` against a three-way merge of `0aad4c25` and the net source change | identical, and the staged change touches only `docs/tests.md`, `receipt.md`, `shared/test/ui-pfiles.js` and `shared/ui-pfiles.js` |

## Limits

- The DOM is synthetic: focus, node attachment and click dispatch are modelled, but there is no real browser layout, paint, accessibility tree or screen reader, and no device or screen input.
- The red tree holds only `0aad4c25`'s `shared/ui-pfiles.js` and `shared/ui-share-lists.js` plus the integrated test, so it is not a full merge.
- Only `shared/test/ui-pfiles.js` ran (no other suite consumes `shared/ui-pfiles.js`); not the full hosted gate or any Android/iOS/Mac build.
- No device or screen input, contact, real data, signing, push, stash, delegation or heavy build was used. The Git actions are the fast-forward to `0aad4c25` and one local commit.

---

# Receipt: Phone Files inline Rename/Move focus and stale editor (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-15e01701-76087c7170e06ae6`, branch `t3/phone-files-rename-focus`.
- Base: fast-forwarded to `168dbed1` on a clean checkout. No push.

## Change

`shared/ui-pfiles.js`:

- An inline Rename or Move that is canceled (Escape or its Cancel button) returns focus to the button that opened it. Before, only an invalid Move did; a canceled Rename left the keyboard on `<body>`.
- An invalid Rename submit (empty or slashed name) keeps the field open with focus in it, as Move already did. An unchanged name closes the field and returns focus to Rename.
- `paint()` closes an editor when its own button or its chosen name goes away, for Rename as well as Move. A refresh that prunes the choice can no longer reopen the old field when the same name comes back.

`docs/tests.md`: a `Phone file inline edit focus` row.

## Regression

`shared/test/ui-pfiles.js` now models browser focus (a focused node removed from the document leaves focus on `<body>`) and adds four cases: Escape on each field, the Cancel button on each field, invalid and unchanged Rename names, and a pruned choice that must not reopen. The Move, selection and action assertions are unchanged.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0, `.node-version`; logs in `~/orca/tmp/t3-pfiles-inline/logs/`)

| Check | Command | Exit |
|---|---|---|
| Red, base `168dbed1` | `node red/test/ui-pfiles.test.js` with `168dbed1`'s `shared/ui-pfiles.js` and this worktree's test | `1` (4 fail: the four new cases; 7 pass) |
| Green, fixed | `node shared/test/ui-pfiles.js` | `0` (11 pass, 0 fail) |
| Scratch focus harness | `node ~/orca/tmp/pfiles-inline-focus/test/inline-focus.test.js shared` | `0` (7/7) |
| Syntax | `node --check shared/ui-pfiles.js` and `node --check shared/test/ui-pfiles.js` | `0` both |

## Limits

- The DOM is synthetic: it models focus, node attachment and click dispatch, but not real browser layout, paint, an accessibility tree or a screen reader.
- No device, screen input, contacts or real data was used.
- Only `shared/test/ui-pfiles.js` ran; not the full hosted gate or an Android/iOS/Mac build.
- No signing, push, stash, delegation or heavy build. The only Git action is a local commit.

---

# Receipt: Phone Files inline editor integrated onto the selection change (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-01f677b8-5dd6959313e16900`, branch `t3/integrate-test-contexts`.
- Base: fast-forward `94eb6cd1..a4f8ec92` on a clean checkout. Then only `168dbed1..93303dfe` (`93303dfe`) was cherry-picked onto it. No push, no stash.

## Resolution

- `shared/ui-pfiles.js` auto-merged: it keeps the in-place `paintChosen()` selection and the editor focus/prune change. Its diff from `a4f8ec92` is exactly `93303dfe`'s source change.
- `shared/test/ui-pfiles.js` keeps both harness changes: the document keydown recorder with `pressKey`, and the document body with focus membership plus `inputByLabel`, `buttonInList`, `key` and `tick`. Its return object is the union (`status, live, done, drop` and `el, pressKey`, plus the four new helpers). The four editor cases are grouped into a main path (Escape and Cancel on both fields) and a failure path (invalid and unchanged Rename, then a pruned choice), with every assertion kept, so the integrated tree runs 10 tests instead of 12.
- `docs/tests.md` keeps the status, selection and inline edit focus rows; no row was dropped or duplicated.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0, `.node-version`; host node v26.15.0)

| Check | Command | Exit |
|---|---|---|
| Green, integrated (pinned) | `node shared/test/ui-pfiles.js` | `0` (10 pass, 0 fail) |
| Host Node 26.15.0 | `node shared/test/ui-pfiles.js` | `0` (10 pass, 0 fail) |
| Syntax | `node --check shared/ui-pfiles.js` and `node --check shared/test/ui-pfiles.js` | `0` both |

## Limits

- The DOM is synthetic: focus, node attachment and click dispatch are modelled, but there is no real browser layout, paint, accessibility tree or screen reader, and no device or screen input.
- Only `shared/test/ui-pfiles.js` ran (no other suite consumes `shared/ui-pfiles.js`); not the full hosted gate or any Android/iOS/Mac build.
- No device or screen input, contacts, real data, signing, push, stash, delegation or heavy build was used. The Git actions are the fast-forward to `a4f8ec92` and one local commit.

---

# Receipt: the kvm-chain phone fixture waits for B's release (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-dfd6cf88-47400d722f6dc81f`, branch `t3/fix-kvm-chain-fixture-ordering`.
- Base: fast-forward `94eb6cd1..a4f8ec92` on a clean checkout. No push, no stash.
- Files: `mac/mesh/test/kvm-chain.test.js`, this receipt. No runtime change, no device or screen input, no contacts, no signing, no delegation, no heavy build.

## Finding

In the phone-at-the-end test, A takes the phone through the bridge and is `driving` it as soon as the bridge answers (`setImmediate`), while the `kvm.release` A sent to B is still travelling on B's socket. Line 351 asserted the count immediately, so a loaded machine saw `0 !== 1` even though B is released a moment later. It passes standalone because the release arrives first.

Reproduced before the fix: 30 parallel copies of the file, 1 failed (`log-20.txt`: `AssertionError [ERR_ASSERTION]: B was released`, `0 !== 1`, line 351).

## Fix

- One bounded `waitFor(() => got(B, T.KVM_RELEASE).length >= 1, 'B gets kvm.release')` before the existing assertions.
- The exact count assertion (`=== 1`) and `B.kvm.mode === 'home'` are unchanged, so a duplicate release or a wrong mode still fails. Fixture only.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0; `NODE_PATH` a sibling worktree's `mac/node_modules` for `ws`; logs in `~/orca/tmp/kvm-chain-repro/`)

| Check | Command | Exit |
|---|---|---|
| Before, standalone | `node mac/mesh/test/kvm-chain.test.js` | `0` (6 passed) |
| Before, 30 parallel copies | same file, 30 at once | 1 of 30 failed at line 351 (`0 !== 1`) |
| Synthetic 400 ms release delay, old fixture (`a4f8ec92`, scratch copy, removed) | `PROOF_RELEASE_DELAY_MS=400 NODE_OPTIONS="--require ~/orca/tmp/kvm-chain-repro/delay-release.js" node mac/mesh/test/kvm-chain-old.tmp.js` | `1` (same line 351, `0 !== 1`) |
| Same 400 ms delay, fixed fixture | same, `mac/mesh/test/kvm-chain.test.js` | `0` (6 passed) |
| Fixed, standalone | `node mac/mesh/test/kvm-chain.test.js` | `0` (6 passed) |
| Fixed, 60 parallel copies | same file, 60 at once | 60/60 `0` |
| Syntax | `node --check mac/mesh/test/kvm-chain.test.js` | `0` |

## Limits

- The 400 ms delay is a proof-only hook (`delay-release.js`, scratch, not committed); it delays inbound `kvm.release` JSON frames, not real transport latency.
- The bounded wait is 10 s (the harness default), so a release that never arrives fails the test instead of hanging forever.
- Parallel copies are a load simulation, not the coordinator's own sweep; no other suite ran, and no Android/iOS/Mac build.
- `docs/tests.md` needs no change: no row names this fixture, and the product behavior it covers is unchanged.

---

# Receipt: positive Show focus restoration on a visible Activity edit

- Branch: `t3/show-focus-restoration-test`, fast-forwarded to `17f1fcfb` before the change.
- Test-only: `shared/test/timeline.js` gains 43 lines; no runtime file changes.

## Why

`docs/tests.md` recorded that the Activity focus restoration was asserted for Copy and
only for Show *lost*, never for Show *restored*. A mutant that restores only Copy
therefore passed the suite.

## What the new case pins

A file row with an empty name and the folder path `/tmp/inbox/` shows its file count as
its title (`3 files`). Its id is `file:in:<at>::/tmp/inbox/`, so changing the count to 4
is a visible edit that keeps the row identity. Show stays offered (`path` and `ok`
unchanged). Show is focused, the count changes, and the test asserts the row was
replaced, the title now reads `4 files`, the rebuilt row's Show is `document.activeElement`
with `preventScroll`, and clicking it reveals `rid-1`.

## Exits (read from the logs, pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin`)

| Check | Command | Exit |
|---|---|---|
| Unchanged tree | `node shared/test/timeline.js` | 0 |
| Mutant: `focusAction` returns unless the action is Copy | same | 1 (`focus follows the same item and the Show action`) |
| Runtime restored | same | 0 |

## Limits

- The harness's DOM models focus and the drop on removal; it is not real browser focus.
- No device, screen input, contacts, signing, heavy build, push, stash or delegation ran.
---

# Receipt: Phone file inline edit focus claim narrowed (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-d4a1ce4f-c76d19524206b57b`, branch `t3/clarify-inline-edit-test-claims`.
- Base: fast-forward `94eb6cd1..55a8ed93` on a clean checkout. No push.

## Change

`docs/tests.md`, the `Phone file inline edit focus` row:

- The claim no longer says an inline Rename or Move "never strands the keyboard". It now names what the suite asserts: cancellation (Escape or Cancel), an invalid Rename (empty or slashed), an unchanged Rename, and a pruned choice that cannot reopen.
- The detail adds the limit: a successful Rename or Move is not covered; it sends its `fs.do` and leaves focus on the page body.

`receipt.md`: no analogous over-claim needed correcting. Both existing receipts for this work already describe only the cancellation, invalid, unchanged and pruned cases (the earlier one also records that a canceled Rename used to leave focus on `<body>`).

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0, `.node-version`)

| Check | Command | Exit |
|---|---|---|
| Fixture, after the docs edit | `node shared/test/ui-pfiles.js` | `0` (10 pass, 0 fail) |

## Limits

- Documentation only: no runtime file changed.
- The DOM is synthetic: no real browser layout, paint, accessibility tree or screen reader.
- No device or screen input, contacts, real data, signing, push, stash, delegation or heavy build. The Git actions are the fast-forward to `55a8ed93` and one local commit.

---

# Receipt: shared-folder editor dialog and focus, rounds 1 and 2 (SubQ writer)

- Branch: `t3/drive-dialog-focus`.
- Round 1: `b901a263` (`Shared-folder editor: name the dialog and return focus after redraw`), no receipt was added then; this section covers it.
- Round 2 (R2 HOLD fixes): this commit, on top of `b901a263`.
- Files: `shared/ui-drive.js`, `shared/test/ui-drive.js`, `docs/drive.md`, one row in `docs/tests.md`, this receipt. No product build, device, screen input, real folder or data, signing, push, stash or delegation.

## Why

The editor carried `role=dialog` with no accessible name on the panel and no name at all on the native `<dialog>`, and closing it lost focus because the redraw replaced the Edit button that opened it. R2 then found: closing redrew from the stale view captured when the pop-up opened, so a folder the host had already dropped came back and could take focus; focus was restored even when the editor never had it, and was lost again on the changed-device Save redraw; `folderSheet(null)` was sent on Save and Stop too, so a new Share sent both calls.

## What changed

Round 1 (`b901a263`): the heading gets an id per drive card, the panel points `aria-labelledby` at it, and a map of the current list's Edit buttons by folder id lets closing focus the same folder's rebuilt button (nothing when the folder is gone, never another folder's).

Round 2 (this commit), in `shared/ui-drive.js`:

- Closing redraws from the latest host view (`last`), not the snapshot captured when the pop-up opened: a removed folder is never resurrected, even when a new immutable snapshot keeps the same devices.
- A pending Edit id is kept across the following host redraw (Save changes devices, the list is rebuilt again), and is cleared when the folder is gone or when the person has moved focus to another live control.
- Focus is restored only if the editor had it when it closed (`document.activeElement` inside the dialog).
- The native `<dialog>` is the one dialog and is named by the heading; the inner `.sf-sheet` panel no longer has `role=dialog` or `aria-modal`.
- `folderSheet(null)` is sent only on cancellation (Escape, Cancel, backdrop). Save and Stop send only their action, so a new Share sends `folderShare` alone.

`shared/test/ui-drive.js`: the fixture now sends immutable host snapshots (`push` builds new objects, nothing edited in place), models a modal dialog taking focus and a browser dropping focus when a node leaves the document, and compares exact call arrays. New checks cover the native dialog's name with no nested dialog role, focus surviving the changed-device redraw, no resurrection of a removed folder, no focus taken when it has left the dialog, and cancellation versus share calls.

## Tests (pinned Node 22.24.0, `~/orca/tmp/node-22.24.0/bin/node`)

| Check | Exit |
|---|---|
| `shared/test/ui-drive.js` against round 1's `shared/ui-drive.js` (`git show b901a263:shared/ui-drive.js` in a scratch copy) | 1 (5 of 8 fail: native dialog, changed-device Save focus, removed folder, focus left, share calls) |
| `shared/test/ui-drive.js` on this tree | 0 (8 tests, 8 pass, 0 fail) |
| `node --check shared/ui-drive.js` | 0 |
| `node --check shared/test/ui-drive.js` | 0 |
| `python3 ~/.agents/skills/agent-instructions/scripts/check_reachable.py .` | 0 (`scope: docs - 27 files, 27 reachable, 0 not`) |

## Limits

- The DOM is a stub in Node: no real browser, accessibility tree or screen reader, and the host redraw is simulated by pushing snapshot objects, not by running the Electron app.
- No folder on disk was read or written, no device was touched, and nothing was pushed.

---

# Receipt: shared-folder editor focus after a rebuild (SubQ writer fix, round 1/3)

- Worktree: `~/.t3/worktrees/twindesk/t3-b11fc8a8-b2699100702a5737`
- Branch: `t3/drive-dialog-focus`, base `c4e98428` (R2 of the dialog fix)
- Files: `shared/ui-drive.js`, `shared/test/ui-drive.js`, `docs/drive.md`, `docs/tests.md`, this receipt.
  No push, no device, no input, no signing, no build.

## Finding

`shared/ui-drive.js` asked `had.isConnected()` as a function, but `isConnected` is the native DOM
boolean property (every other product use in this tree treats it so). The test's DOM stub also
modelled it as a method, which hid the bug; with the stub modelling the native getter, four tests
fail (`had.isConnected is not a function`): Escape, Cancel, Save and the no-device/sheet case.

The check also read connectivity after the list rebuild, when the old focused node is already
detached, so a person who moved to another folder's Edit button before the host's next redraw had
focus pulled back to the folder they had left.

## Fix

- `shared/ui-drive.js`: read `had.isConnected` as the boolean property, captured before the rebuild
  (`hadConnected`). `focusBack` remembers the Edit node it last restored to (`node`); once restored,
  a redraw keeps the focus only while it is still on that node or has dropped to the body, and
  otherwise clears `focusBack` and focuses nothing.
- `shared/test/ui-drive.js`: the DOM stub models `isConnected` as a getter, as a browser does; new
  regression `focus moved to another folder's Edit button is not pulled back by the next redraw`
  (Cancel restores Alpha, the person tabs to Beta, the host's redraw takes no focus).
- `docs/drive.md` and the `docs/tests.md` Shared-folder editor row state the moved-focus case.

## Exits (read from the log, pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin`)

| Check | Command | Exit |
|---|---|---|
| Green | `node shared/test/ui-drive.js` | 0 (9 tests, 9 pass, 0 fail) |
| Mutant: the restored-focus guard removed (scratch copy) | same | 1 (8 pass, 1 fail: `focus moved to another folder's Edit button is not pulled back by the next redraw`) |
| Syntax | `node --check shared/ui-drive.js` and `node --check shared/test/ui-drive.js` | 0 each |

## Unresolved

None. The DOM is still a stub (no browser, accessibility tree or screen reader), and no device was
touched.

---

# Receipt: shared-folder editor focus, round 4 (R4 findings)

- Worktree: `~/.t3/worktrees/twindesk/t3-b11fc8a8-b2699100702a5737`
- Branch: `t3/drive-dialog-focus`, base `0df00ee8` (R3: keep focus the person moved)
- Files: `shared/ui-drive.js`, `shared/test/ui-drive.js`, `docs/drive.md`, `docs/tests.md`, this
  receipt. No push, no device, no screen input, no signing, no build, no real folder or data.

## Findings

- **F1.** After a close restored focus to Alpha's Edit, the person tabbed to Beta's Edit. The host's
  next redraw rebuilt the list and detached Beta's button, and `restoreFocus` cleared the anchor and
  focused nothing: focus fell to the body although Beta was still listed.
- **F2.** Ticking a device ran `draw()`, which emptied and refilled the device list. The focused
  checkbox was detached, so a later Escape found focus on the body and returned it nowhere.
  `All devices` was unaffected because its own checkbox is never rebuilt.

## Fix

- `shared/ui-drive.js`:
  - A device tick no longer redraws: `syncSave()` updates only Save's disabled state, since the
    checkbox's checked state is already what the person set. `All devices` still redraws because it
    adds or removes the per-device rows, and its own checkbox survives that.
  - Before the rebuild, `drawFolders` resolves the focused node in `editBtns` to its folder id.
    `restoreFocus` follows a move to that folder's rebuilt Edit button and re-anchors on it, so later
    redraws keep following; a folder the host dropped focuses nothing and clears the anchor. Every
    other control keeps the R3 behavior (anchor cleared, nothing focused).
- `shared/test/ui-drive.js`: replaced the R3 "not pulled back" expectation with "follows that folder
  across the next redraw" (one focus attempt on Beta, still Beta on a later push, then a dropped Beta
  leaves the body and a later redraw stays quiet), and added the tick case (same checkbox node, still
  focused, Save disabled on the last tick off and enabled when ticked back, Escape returns to
  Alpha's Edit).

## Exits (read from the log, pinned Node 22.24.0 at `~/orca/tmp/node-22.24.0/bin`)

| Check | Command | Exit |
|---|---|---|
| Red, before the fix | `node shared/test/ui-drive.js` on `0df00ee8` | 1 (8 pass, 2 fail: `one focus, on Beta` `0 !== 1`; `the same checkbox node is still in the dialog` `false !== true`) |
| Green | `node shared/test/ui-drive.js` | 0 (10 tests, 10 pass, 0 fail) |
| Syntax | `node --check shared/ui-drive.js` and `node --check shared/test/ui-drive.js` | 0 each |

## Limits

- The DOM is a stub in Node: no real browser, accessibility tree or screen reader; host redraws are
  pushed snapshot objects, not the Electron app.
- The editor is still rebuilt when the host changes its device list while it is open (`drawPopup`
  keys on `fv.devices`); that pre-existing focus loss is outside these findings.
- No folder on disk was read or written, no device was touched, and nothing was pushed.
# Receipt: 5000-entry Phone Files selection benchmark (SubQ test sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-e2942141-0e06fe92121684f6`, branch `t3/compact-selection-benchmark`.
- Base: a clean checkout fast-forwarded `94eb6cd1..a4f8ec92` (no push, no stash). Reference read only: `~/orca/tmp/mac-files-bench`.
- Deliverable: one opt-in benchmark in the existing Phone Files fixture, `docs/tests.md`, this receipt. No runtime change (`shared/ui-pfiles.js` is untouched).

## Change

`shared/test/ui-pfiles.js`: the fixture now returns `allBtn` too, and one test delivers 5000 synthetic entries (the phone's folder cap, `FsBrowse`; every tenth a folder, with times and sizes) into the real `shared/ui-pfiles.js` builder. It asserts 5000 rows and 5000 checkboxes, then clicks row 0, row 2500 and row 0 again: after each click the row count is unchanged, the checkbox at that row is the same node, and `document.activeElement` is still that checkbox; the chosen count and text follow (1 chosen after the third click). All chooses every row with every row and checkbox node kept, and Done clears the count, keeps the nodes and unchecks every box. No duration is measured or compared. It is skipped unless `PFILES_BENCH=1`, so the ordinary gate run does not slow down.

`docs/tests.md`: the `Phone file selection keeps rows, focus and checked state` row names the opt-in command.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0; host node v26.15.0)

| Check | Command | Exit |
|---|---|---|
| Ordinary gate run | `node shared/test/ui-pfiles.js` | `0` (8 pass, 0 fail, 1 skipped) |
| Benchmark, fixed tree | `PFILES_BENCH=1 node shared/test/ui-pfiles.js` | `0` (9 pass, 0 fail) |
| Mutant, `17f1fcfb`'s `shared/ui-pfiles.js` in a scratch tree | `PFILES_BENCH=1 node --test-name-pattern="5000-entry" shared/test/ui-pfiles.js` | `1` (`row 0: the same checkbox node is still there`) |
| Syntax | `node --check shared/test/ui-pfiles.js` | `0` |

## Limits

- The existing fixture's DOM is synthetic: there is no real browser layout, paint, accessibility tree or screen reader, and focus is the stub's `document.activeElement`.
- The benchmark is opt-in and asserts counts only: it measures, prints and compares no duration.
- The mutant tree holds only `17f1fcfb`'s `shared/ui-pfiles.js` with this tree's `shared/ui-share-lists.js` and test, so it is not a full merge.
- Only `shared/test/ui-pfiles.js` ran; not the full hosted gate or any Android/iOS/Mac build.
- No device or screen input, contact, real data, signing, push, stash, delegation or heavy build was used. The Git actions are the fast-forward to `a4f8ec92` and one local commit.

---

# Receipt: the 5000-entry Phone Files selection benchmark integrated onto 4f0b2141 (SubQ test sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-e6bbe7d0-4de97d6374a0ef6f`, branch `t3/preserve-pfiles-click-assertions`.
- Base: a clean checkout fast-forwarded `94eb6cd1..4f0b2141` (no push, no stash). Integrated only `a4f8ec92..d91a6e71`, the single commit `d91a6e71`; `4f0b2141`'s Rename and status helpers, tests and docs rows are preserved. The source receipt above is `d91a6e71`'s, kept once, measured on its own tree.
- Deliverable: the opt-in benchmark in `shared/test/ui-pfiles.js`, a `docs/tests.md` clause, this receipt. No runtime change (`shared/ui-pfiles.js` is untouched).

## Change

`shared/test/ui-pfiles.js`: the fixture destructures and returns `allBtn` alongside the existing `clearBtn`, `inputByLabel`, `buttonInList`, `key` and `tick`, and one test delivers 5000 synthetic entries (the phone's folder cap, `FsBrowse`; every tenth a folder, with times and sizes) into the real `shared/ui-pfiles.js` builder. It asserts 5000 rows and 5000 checkboxes, then clicks row 0, row 2500 and row 0 again: after EACH click the row count is unchanged, the checkbox at that row is the same node, `document.activeElement` is still that checkbox, and the chosen count and its text are 1, 2 and 1. All asserts the explicit 5000-row count, every row chosen and checked and the kept nodes, and Done asserts the explicit 5000-row count, 0 chosen, the hidden bar, the kept nodes and every checkbox unchecked. No duration is measured or compared. It is skipped unless `PFILES_BENCH=1`.

`docs/tests.md`: the `Phone file selection keeps rows, focus and checked state` row names the opt-in command.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0; host node v26.15.0)

| Check | Command | Exit |
|---|---|---|
| Ordinary gate run | `node shared/test/ui-pfiles.js` | `0` (10 pass, 0 fail, 1 skipped) |
| Benchmark, integrated tree | `PFILES_BENCH=1 node shared/test/ui-pfiles.js` | `0` (11 pass, 0 fail) |
| Mutant, `17f1fcfb`'s `shared/ui-pfiles.js` in a scratch tree | `PFILES_BENCH=1 node --test-name-pattern="5000-entry" shared/test/ui-pfiles.js` | `1` (`row 0: the same checkbox node is still there`) |
| Syntax | `node --check shared/test/ui-pfiles.js` | `0` |

## Limits

- The existing fixture's DOM is synthetic: there is no real browser layout, paint, accessibility tree or screen reader, and focus is the stub's `document.activeElement`.
- The benchmark is opt-in and asserts counts only: it measures, prints and compares no duration.
- The mutant tree holds only `17f1fcfb`'s `shared/ui-pfiles.js` with this tree's `shared/ui-share-lists.js` and test, so it is not a full merge.
- Only `shared/test/ui-pfiles.js` ran; not the full hosted gate or any Android/iOS/Mac build.
- No device or screen input, contact, real data, signing, push, stash, delegation or heavy build was used. The Git actions are the fast-forward to `4f0b2141` and one local commit.

---

# Receipt: an unchanged sibling keeps the Home sidebar keyboard across a rename (SubQ test sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-3e503fda-097ec8e60f7ea6a2`, branch `t3/home-sidebar-rename-test`.
- Base: fast-forward `94eb6cd1..5cbbdbad` on a clean checkout (`git merge --ff-only 5cbbdbad`). No push, no stash.
- Files: `mac/mesh/test/sidebar-rest.test.js` (+12), `docs/tests.md` (the `Mac Mesh sidebar focus across a rebuild` row), this receipt. No production edit.

## Task and what was already there

The Home sidebar is the `#phones` device list `renderPhones` draws in `mac/mesh/ui-start.js`. `mac/mesh/test/sidebar-rest.test.js` already pins two of the three behaviours asked for:

- a rename rebuilds the list and the **focused device** keeps the keyboard on its new node, with `preventScroll`, and no other tile is focused;
- a **ping-only** change keeps the same tile node, patches the subtitle text in place (`42 ms`) and makes no focus call (the focus options are untouched).

It did not pin an **unchanged sibling**: a tile that is not the renamed device, focused before another device is renamed. That is the case an index-based or changed-device-based restore would pass the existing test with and fail here, so it is new, not a duplicate. No ping case was added, because the existing one already asserts the same-node paint.

## Reference, read only

`~/orca/tmp/twindesk-home-bench` was read only: no file in it was written (its files still carry their 17:34-17:45 mtimes). Its README documents the browser benchmark. I ran that benchmark, unmodified, against a fresh `git archive 5cbbdbad` extraction at `~/orca/tmp/home-bench-5cbbdbad` (SRC override; the bench's own snapshot `src-8e7c2a1e` is untouched):

| Push | Measured at `5cbbdbad` |
|---|---|
| 20 unchanged | 0/0 elements, 0 text changes, 380/380 tiles kept, 0 `el()` calls |
| one ping change | 0/0 elements, 2 text changes, focused sibling focus yes, same node yes |
| one rename | 128/128 elements, 19/19 tiles replaced, 118 `el()` calls, focused sibling `focus NO, same node NO`, activeElement after `BUTTON` |

The rename line is why this was not "report instead": the benchmark's focus flag is `document.activeElement === <the pre-rename node>`, and a rebuild always replaces that node, so the flag is NO whichever node is focused afterwards. It exercises the scenario but does not assert the invariant (the same device's new node has the focus). The new vm case does. The bench exited 0; it treats the structural rebuild as reported, not failed.

## The new case

`renaming another device keeps an unchanged sibling's keyboard on its new node`: boot the renderer, focus the TV tile (not the renamed device), rename `b`, then assert the list was rebuilt (`after !== keep`), the TV's new tile is focused with `preventScroll`, and the renamed device's tile is not focused.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0, the `.node-version` pin; `NODE_PATH` read-only at this checkout's `mac/node_modules`; logs in `~/orca/tmp/t3-home-sidebar-rename-test/logs/`)

| Check | Command | Exit |
|---|---|---|
| Sidebar renderer | `node --test mac/mesh/test/sidebar-rest.test.js` | `0` (10 pass, 0 fail) |
| Mutant: restore disabled (`if (false && keep)`) | same | `1` (`not ok 6`, `the unchanged sibling keeps the keyboard`; the existing rename and fold cases also fail) |
| Restored tree | same | `0` (10 pass) |
| Syntax | `node --check mac/mesh/test/sidebar-rest.test.js` | `0` |
| Whitespace | `git diff --check` | `0` |

## Limits

- The focus is the vm stub's, not real browser focus: `Element.focus` records the options and the active element. The read-only benchmark is the browser DOM, but its focus flag compares node identity and so cannot confirm the restore; no browser assertion of the sibling restore was added.
- Only `sidebar-rest.test.js` ran, not the full hosted gate or the other `shared/test` files.
- No production edit, real data, device or screen input, contacts, signing, push, stash, delegation or heavy build; the only Git actions are the fast-forward and one local commit.

## Files retention selector · 9125f93b

The outbox selector uses its row’s translated Keep files to send label. The shared UI kit and retention settings are unchanged. The coordinator reran both checks using Node v22.24.0 from ~/orca/tmp/node-22.24.0/bin.

- node shared/test/ui-files-transfer-focus.js exited 0. The synthetic DOM checks the translated accessible label.
- node shared/test/outbox.js exited 0.

These checks cover the renderer fixture and outbox logic. They do not measure screen-reader speech or real transfers.

---

# Receipt: the files-fallback port fixture retries only a lost port (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-32a1ca9d-0c0c977ad55cd251`, branch `t3/integrate-pinned-test-receipt`.
- Base: fast-forward `94eb6cd1..284e23dd` on a clean checkout (`git merge --ff-only 284e23dd`). No push, no stash.
- Integrated: `bd37254a..59e5f1b3`, the exact test file only: `git checkout 59e5f1b3 -- shared/test/files-fallback.js` (+40/−2). No other path from the range was taken, and no production file changed.
- Files: `shared/test/files-fallback.js`, this receipt.

## What the integrated test pins

The fixture probed a free port and then asked the engine to listen on it; a parallel suite can take the port in between, so the engine falls back and `assert.equal(a.port, want, 'the port it had')` fails. The fix retries the probe and bind pair, bounded at 5 rounds, only when the first bind really met EADDRINUSE, closing the fallback server before the next round. The engine keeps its server private until it is listening, so the fixture reads the first bind error code by watching `https.createServer` and always restores it. Both exact port assertions are unchanged. A synthetic block pins the policy without sockets: a competing bind is retried and its stray server closed; an EACCES miss is not retried.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0)

| Check | Command | Exit |
|---|---|---|
| Integrated fixture | `node shared/test/files-fallback.js` | 0 (`files-fallback: ok`) |
| Proof, synthetic port pool | `node proof.js` (in `~/orca/tmp/fb-port-race`) | 0 (`proof: ok`) |
| Real Engine, a competing listener takes the first probed port | `node real-race.js` (same folder) | 0 (`files-fallback: ok`) |
| Real Engine, a non-EADDRINUSE miss | `node real-mismatch.js` (same folder) | 1, expected (`AssertionError: the port it had`) |
| Syntax | `node --check shared/test/files-fallback.js` | 0 |
| Whitespace | `git diff --check` | 0 |

`proof.js` shows the old fixture standalone passing, then failing under one competing bind at `the port it had` (want 54905, engine 54906), and the second assertion failing too (`taken: any port`, b.port 54905); the retrying version wins after two steals (`{want: 54907, a: 54907, b: 54908, rounds: 3}`).

## Docs

- `docs/tests.md` needs no change: no row names `files-fallback`, and the product behavior it covers is unchanged. No other doc line was made false by the integrated test.

## Limits

- `real-mismatch.js` was generated against another checkout (`t3-b227ffa0-8db531b62aef7334`); its first listen fails on a fake TLS key and certificate (`PEM routines::no start line`), not EACCES as its header comment says. It still proves a non-EADDRINUSE miss is not retried (its probe would throw on a second try, and it did not), while the committed fixture's synthetic block is what pins EACCES by code.
- The proof scripts are synthetic or scratch-only: `proof.js` uses no sockets, and the real ones exercise the Engine from the other checkout, not this one.
- Only this fixture ran, not the full hosted gate or any Mac, Android or iOS build.
- No device or screen input, contacts, real data, signing, push, stash, delegation or heavy build. The Git actions are the fast-forward, the file checkout and one local commit.

# Receipt R4: File Shelf tab describes the Mac shelf, with one open action (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-6ef5d00e-aaf63d380509c585`, fast-forwarded from `94eb6cd1` to `5df5cba4` (clean tree, `git merge --ff-only`), local branch `t3/fix-mac-file-shelf-open`. No push.
- Scope: `shared/ui-shelf.js`, the nine `shared/lang` catalogs it uses, a new `shared/test/ui-shelf-tab.js`, and the `docs/tests.md` row. No transport, IPC or window behavior changed.

## What changed

- The Mac shelf retired its holding surface in `7be3936f` and kept the read-only window in `mac/file-shelf.js`: `show()` takes no view, the preload exposes only `read`, `onState`, `reveal`, `drag` and `close`, and `mac/ipc.js` and both mains discard a view argument. The tab still promised under-pointer opening, drop-to-keep, right-click Copy/Move and a share corner, and offered two buttons that opened the same window and list.
- `shared/ui-shelf.js`: one open button (`api.showFileShelf()`), and four steps that match the window: it opens at the top-right corner, lists what TwinDesk already received newest first, supports drag-out and Show in Finder, and leaves an edge mark while it holds something. Shake to open and its setting are unchanged.
- `shared/lang/{en,zh-CN,zh-TW,ru,tr,pt-BR,de,es,he}.js`: the four new English keys and their translations, beside the shelf keys. The old step keys stay in every catalog (unused, not removed).
- `shared/test/ui-shelf-tab.js`: the regression. It mounts the real `shared/ui-shelf.js` in a synthetic DOM with the real `UI` control shapes. Before the fix it failed on two buttons and on the first retired promise; after it passes.
- `docs/tests.md`: the `File Shelf tab` row.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, Node 22.24.0)

| Check | Command | Exit |
|---|---|---|
| Red before the fix | `node shared/test/ui-shelf-tab.js` | `1` (1 pass, 2 fail: 2 open buttons, `...under the pointer` promised) |
| File Shelf tab | `node shared/test/ui-shelf-tab.js` | `0` (3 pass, 0 fail) |
| Catalog | `node shared/test/i18n.js` | `0` (3919 catalog entries) |
| Mac source keys | `node shared/test/mac-i18n.js` | `0` |
| Mac i18n | `node shared/test/i18n-mac.js` | `0` |
| Syntax | `node --check shared/ui-shelf.js`, each edited catalog, and `shared/test/ui-shelf-tab.js` | `0` (each) |
| Whitespace | `git diff --check` | `0` |

## Limits

- The DOM is synthetic: the buttons, steps and switch are read from the mounted tab, but no real control window, shelf window or animation was rendered.
- The drawing still illustrates the retired holding shelf (kept file, share corner). The brief's option 1 corrects the steps and the buttons only; redrawing it is option 3, with the holding-shelf port, for the owner.
- The eight translations are new text reviewed only by the placeholder/key test, not by native speakers.
- Only the checks above ran, not the full hosted gate. No device or screen input, real data, signing, stash, push, delegation or heavy build was used.

# Receipt R5: File Shelf tab draws the shelf it opens (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-6f1f415f-ac55e1e18167f8d5`, fast-forwarded from `94eb6cd1` to `f1fff393` (clean tree, `git merge --ff-only`). Local commit only; no push.
- Scope: `shared/ui-shelf.js`, `shared/ui-shelf.css`, `shared/ui-away.css`, `shared/test/ui-shelf-tab.js`, `shared/test/ui-away.js`, new `mac/dev/shelf-rendered.html` and `mac/dev/shelf-layout-check.js`, `docs/tests.md`, this receipt. No transport, IPC, window or shelf behaviour changed.

## What changed

- The drawing in `shared/ui-shelf.js` is one static SVG of the read-only Mac shelf (`mac/file-shelf.js`): the window at the top-right with two received rows and the open slot of the row that left, a file with the pointer dragged out to another app, and the slim mark on the right edge. The retired holding-shelf shapes are gone: the share corner opening into devices, the kept file, and the shake-onto-shelf loop.
- `shared/ui-shelf.css`: the new shapes styled from the control window's own tokens (`--card`, `--content`, `--line`, `--control-line`, `--text`, `--muted`, `--accent`). Every `sh-` keyframe, animation rule and the Reduce-motion override are removed; nothing moves, so there is no reduced-motion variant to keep.
- `shared/ui-away.css`: its five shelf pause selectors removed with the animations. `shared/test/ui-away.js` drops the retired `sh-dev` note and lowers its endless-animation floor from 15 to 14.
- `shared/test/ui-shelf-tab.js`: three new regressions. The drawing is static (no SVG animation element, no `sh-` keyframes, no shelf selector in `ui-away.css`); it shows received rows, a drag out, the pointer and the edge mark, and none of the retired shapes; and every rect, line and translate stays in the 320x170 frame, with each row and the open slot inside the panel and the rows not overlapping.
- `mac/dev/shelf-layout-check.js` + `mac/dev/shelf-rendered.html`: the rendered check. The real `shared/ui-shelf.js` tab is built with the real `shared/ui-shelf.css` in headless Chrome at 380 px (the drawing's maximum), 300 and 240 px. It fails if the drawing is not the container's width up to 380 with its 320:170 height, a painted box (as Chrome lays it out; a stroke's width is not included) leaves the frame, a received row or the open slot leaves the panel, the dragged file is not left of the panel, or the edge mark does not touch the desk's right edge.
- `docs/tests.md`: the File Shelf tab row now covers the drawing, and a paragraph runs the rendered check.

## The right-edge mark and the four steps, against the Mac

- `mac/file-shelf.js` `_updateEdge()` makes a 16x72 tab at `area.x + area.width - 16`, vertically centred in the work area, shown while `_holds()` (an item is received), also while the window is closed; closing the window does not take it away. The drawing puts that tab on the desk's right edge.
- `show()` opens the window at the top-right: `x = area.x + area.width - width - min(16, ...)`, `y = area.y + 16`. The list is `drop.recent` filtered to items that still exist, and Recent is newest first (`mac/drop.js`: `unshift`, "newest first"); `file-shelf:drag` starts a native drag, `file-shelf:reveal` is Show in Finder. Each of the four steps states one of those and nothing the window cannot do.

## Exits (Node v26.15.0; Chrome /Applications/Google Chrome.app/Contents/MacOS/Google Chrome)

| Check | Command | Exit |
|---|---|---|
| File Shelf tab | `node shared/test/ui-shelf-tab.js` | `0` (6 pass, 0 fail) |
| File Shelf drawing, rendered | `node mac/dev/shelf-layout-check.js` | `0` (380, 300 and 240 px: 34 painted boxes each, 2 received rows, no overflow) |
| Mac shelf receipts | `node mac/test/file-shelf-receipts.js` | `0` (6 pass, 0 fail) |
| Away animations | `node shared/test/ui-away.js` | `0` (`ui-away: ok`) |
| Syntax | `node --check shared/ui-shelf.js`, `shared/test/ui-shelf-tab.js`, `shared/test/ui-away.js`, `mac/dev/shelf-layout-check.js` | `0` (each) |
| Whitespace | `git diff --check` | `0` |

## Limits

- The rendered check uses synthetic state and the real drawing: no shelf window, control window, received file or device is opened, and Chrome is local, not part of hosted CI.
- The drawing shows two received rows, not the window's eight-item list: it shows the shape of the list, not a count.
- The rendered check measures the drawing alone. The steps list's wrapping in the real control window and the dark theme were not rendered.
- No device or screen input, real data, signing, stash, push, delegation or heavy build was used. The only Git action is a local commit on top of `f1fff393`.

# Receipt R6: qualify the shelf's order and mark steps, and the stroke wording (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-6f1f415f-ac55e1e18167f8d5`, branch `t3/refresh-received-items-illustration`, base `2b1b5ecf`. Local commit only; no push.
- HOLD: `mac/file-shelf-receipts.js:35–45` pins a backed-up photo first without edge mark.
- Scope: the nine `shared/lang/*.js` catalogs, `shared/ui-shelf.js`, `shared/test/ui-shelf-tab.js`, `mac/test/file-shelf-receipts.js`, a comment in `mac/file-shelf-receipts.js`, `mac/dev/shelf-layout-check.js`, `docs/tests.md`, this receipt. No shelf, transport, IPC or window behaviour changed.

## HOLD

`_candidates()` sorts the received rows (Recent and LocalSend receipts) by `at`, newest first, then pins the latest backed-up photo in front of them whatever its time; `_holds()` leaves that photo row out of the edge mark unless the same file was also received. Both are kept as they are. What was wrong was the tab's words: the order step said the whole list was newest first, and the mark step said the mark stays while the shelf holds something, which the pinned photo alone contradicts.

- `It lists what TwinDesk already received, newest first` → `It lists received files newest first, with the latest backed-up photo at the top` (all nine catalogs and `shared/ui-shelf.js`).
- `A mark on the right edge stays while the shelf holds something` → `A mark on the right edge stays while the shelf holds a received file`.
- `mac/file-shelf-receipts.js`: a comment at the pin says the sort is the received files' and the photo sits outside it.
- `mac/test/file-shelf-receipts.js`: the bounded-list assertions now say the photo stays first even when every received file is newer, and that the received rows after it are newest first.

## Stroke wording

`mac/dev/shelf-layout-check.js` measures with `getBoundingClientRect()`, and Chrome returns the geometry box there, without a stroke's width (checked in headless Chrome: a 100x100 rect with a 20 px stroke measures 100x100). The `(stroke included)` claim was removed from the check's header, the `docs/tests.md` paragraph and the R5 receipt line above; the check itself is unchanged.

## Regression first (AGENTS 1.4)

`shared/test/ui-shelf-tab.js` gains `the steps qualify the order and the edge mark to received files`. Before the catalog change it failed: exit 1, `AssertionError: the order is the received files`, actual `It lists what TwinDesk already received, newest first`. After: exit 0, 7 pass, 0 fail.

## Exits (read from the logs)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (Node v22.24.0, the `.node-version` pin). Logs in `~/orca/tmp/t3-shelf-qualify-logs`.

| Check | Command | Exit |
|---|---|---|
| Shelf tab (regression) | `node shared/test/ui-shelf-tab.js` | 1 before the change (1 fail), 0 after (7 pass, 0 fail) |
| i18n catalogs | `node shared/test/i18n.js` | 0 (3919 catalog entries passed) |
| Mac texts | `node shared/test/mac-i18n.js` | 0 |
| Web, Android, iOS i18n | `node shared/test/web-i18n.js`, `android-i18n.js`, `ios-i18n.js` | 0 each |
| Mac feature catalogs | `node shared/test/i18n-mac-features.js`, `i18n-mac-general.js`, `i18n-mac-shell.js`, `i18n-mac-window.js` | 0 each |
| Mac shelf receipts | `node mac/test/file-shelf-receipts.js` | 0 (6 pass, 0 fail) |
| Mac shelf | `node mac/test/file-shelf.js` | 0 (5 pass, 0 fail) |
| Rendered shelf drawing | `node mac/dev/shelf-layout-check.js` | 0 (380, 300 and 240 px: 34 painted boxes, 2 received rows, no overflow) |
| Syntax | `node --check` on the 14 changed `.js` | 0 each |
| Whitespace | `git diff --check` | 0 |

## Limits

- The eight translations are new text checked by the key and placeholder tests, not by native speakers.
- The rendered check was run on this Mac's Chrome only; Chrome is local, not hosted CI.
- No device or screen input, real data, signing, stash, push, delegation or heavy build was used. The only Git action is a local commit on top of `2b1b5ecf`.

---

# Receipt R7: the File Shelf order step is mode-neutral (File Shelf R3 HOLD) (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-6f1f415f-ac55e1e18167f8d5`, branch `t3/refresh-received-items-illustration`, base `4e93e8d6`. Local commit only; no push.
- HOLD: `shared/ui-shelf.js` promised the pinned photo in a step shown in Mesh too, but only Direct supplies a photo.
- Scope: the nine `shared/lang/*.js` catalogs, `shared/ui-shelf.js`, `shared/test/ui-shelf-tab.js`, a comment in `mac/file-shelf-receipts.js`, `docs/tests.md`, this receipt. No shelf, transport, IPC, window, CSS or edge-mark behaviour changed.

## HOLD

`mac/main.js` creates the shelf with a photo getter (`() => photoBackup?.latest()`, plus its recheck); `mac/mesh/main.js` does not, so Mesh's shelf has no pinned photo row. The tab is the same `shared/ui-shelf.js` in both windows (`mac/control.html` and `mac/mesh/control.html` both load it), so its order step promised something half its readers can never see. The photo itself stays pinned in Direct, first whatever its time, and alone it still leaves the edge mark off (`mac/file-shelf-receipts.js`, unchanged).

## What changed

- `It lists received files newest first, with the latest backed-up photo at the top` → `It lists received files newest first` in `shared/ui-shelf.js` and all nine catalogs. Each translation keeps its existing wording for the received order and drops only the photo clause.
- `shared/test/ui-shelf-tab.js`: the order test now pins the exact mode-neutral string and asserts no photo is promised; its comment says why (Direct has one, Mesh does not).
- `mac/file-shelf-receipts.js`: the comment that said the tab's steps say exactly that the photo is pinned now says the shared step gives only the received order, because only Direct supplies a photo.
- `docs/tests.md`: the File Shelf tab row says the order step names the received files and no photo.

## Regression first (AGENTS 1.4)

The order test was changed before the UI or catalogs. Before: exit 1, 6 pass, 1 fail, `AssertionError` in `the steps qualify the order and the edge mark to received files, and promise no photo`. After: exit 0, 7 pass, 0 fail.

## Exits (read from the logs)

Pinned interpreter: `~/orca/tmp/node-22.24.0/bin/node` (Node v22.24.0, the `.node-version` pin). Logs in `~/orca/tmp/t3-shelf-r3-logs`.

| Check | Command | Exit |
|---|---|---|
| Shelf tab (regression) | `node shared/test/ui-shelf-tab.js` | `1` before (6 pass, 1 fail), `0` after (7 pass, 0 fail) |
| i18n catalogs | `node shared/test/i18n.js` | `0` (3919 catalog entries passed) |
| Mac texts | `node shared/test/mac-i18n.js` | `0` |
| Mac shelf receipts | `node mac/test/file-shelf-receipts.js` | `0` (6 pass, 0 fail) |
| Mac shelf | `node mac/test/file-shelf.js` | `0` (5 pass, 0 fail) |
| Syntax | `node --check` on the three changed `.js` | `0` each |
| Whitespace | `git diff --check` | `0` |

## Limits

- The eight translations are the existing reviewed text with the photo clause removed, checked by the key and placeholder tests, not by native speakers.
- The tab test is synthetic (a stub DOM): no rendered tab, window or shelf was opened. The drawing and CSS did not change, so the rendered shelf check was not rerun.
- No device or screen input, real data, signing, push, stash, delegation or heavy build was used. The only Git action is a local commit on top of `4e93e8d6`.

## Drop fixture with a temporary directory under home

The File Shelf sweep with TMPDIR=$HOME/orca/tmp hit ENOENT when the clash check used a shortened display path for a disk read. The normal sweep passed. Integrated the test-only change from 8c6d4702 to expand that prefix for the read, preserving the distinct-path and byte checks.

Node v22.24.0 ran shared/test/drop-async.js with the normal temporary directory and with TMPDIR=$HOME/orca/tmp. Both exited 0. These are synthetic local writes. No transfer or application code changed.

---

# Receipt: Mac General's App font, Language and Input protocol selects are named (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-a64eb5c3-c88f90286c5faf3b`, branch `t3/mac-general-select-labels`.
- Base: fast-forward `94eb6cd1..f3fa942e` on a clean checkout (`git merge --ff-only f3fa942e`). No push, no stash.
- Files: `mac/ui-general.js`, `shared/ui-look.js`, `shared/test/i18n-mac-general.js`, `docs/tests.md`, this receipt.

## What changed

`UI.select` draws a bare `<select>`; the visible row text is a sibling `<span class="label">`, so the control had no accessible name. Each call site now names its select with the translated text the row already shows, and the global kit is untouched:

- `mac/ui-general.js`: `language.el.setAttribute('aria-label', t('Language'))` and `protoSel.el.setAttribute('aria-label', t('Input protocol'))`.
- `shared/ui-look.js` (`fontRow`): `sel.el.setAttribute('aria-label', t('App font'))`.

`shared/test/i18n-mac-general.js` gained the regression: its select stub now exposes `.el` and records attributes like the real kit, it walks the General body to find the language and protocol selects, and it runs the real `shared/ui-look.js` in a small separate context for the font picker. Both the direct language pickers and the font check assert the label equals `t(...)` in `en` and `zh-CN`. `docs/tests.md`'s Mac General translations row now states the naming and lists `shared/ui-look.js`.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0)

| Check | Command | Exit |
|---|---|---|
| Reference a11y check, before the fix | `node ~/orca/tmp/t3-mac-general-a11y/check.js --root $PWD --quiet` | 1 (six unlabeled: App font, Language, Input protocol in Direct and Mesh) |
| Reference a11y check, after the fix | same | 0 (`0 unlabeled control(s) on General`) |
| Regression fixture, before the fix | `node shared/test/i18n-mac-general.js` on the HEAD copies of the four sources | 1 (`AssertionError: ... undefined !== 'Language'`) |
| Regression fixture, after the fix | `node shared/test/i18n-mac-general.js` | 0 (`i18n-mac-general: ...`) |
| Font row owner | `node shared/test/app-font.js` | 0 (`app-font: ok`) |
| ui-look loader, peer labels | `node shared/test/peer-labels.test.js` | 0 (3 pass) |
| ui-look loader, literal labels | `node shared/test/label-literal-files.js` | 0 (1 pass) |
| Syntax | `node --check` on the three edited scripts | 0 |
| Whitespace | `git diff --check` | 0 |

The red proof ran in `~/orca/tmp/red-general-labels.SbRGpE`, a scratch copy of the HEAD sources plus the new fixture.

## Limits

- The fixture's DOM is a stub, not a browser; it proves the attribute is set to the translated row text, not what VoiceOver speaks.
- The reference check is an external read-only harness in `~/orca/tmp`, not part of this repo; it was run against this checkout, not committed.
- Only `en` and `zh-CN` run, and only the General page's selects are covered; the adjacent unnamed `UI.segmented` radiogroup and the unassociated `UI.row` labels are out of scope.
- No device or screen input, contacts, real data, signing, push, stash, delegation or heavy build; the Git actions are the fast-forward and one local commit.

---

# Receipt: Mac General Appearance's Style and Theme segmented groups are named (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-f133f931-5f9ddbcef44393f5`, branch `t3/translate-appearance-radio-labels`.
- Base: fast-forward `94eb6cd1..99efd36e` on a clean checkout (`git merge --ff-only 99efd36e`). No push, no stash.
- Files: `shared/ui-look.js`, `shared/test/i18n-mac-general.js`, `docs/tests.md`, this receipt.

## Why

`UI.segmented` (`mac/control.js:98`) draws a `div` with `role="radiogroup"` and no accessible name. The visible text beside it is `UI.row`'s sibling `<span class="label">`, and `UI.row` (`mac/control.js:169`) associates no label with its controls. So General › Appearance's Style and Theme groups were announced as an unnamed radiogroup. This is the `UI.segmented` gap the previous receipt left out of scope.

## What changed

- `shared/ui-look.js`: `seg.el.setAttribute('aria-label', t('Style'))` in `UI.styleRow`, and the same with `t('Theme')` in `UI.themeRow`. These are the translated row labels the two rows already show.
- `shared/test/i18n-mac-general.js`: the small `ui-look.js` context gained a `segmented` stub returning the real shape, and one compact case asserts `styleRow.children[0].attrs['aria-label'] === t('Style')` and the Theme equivalent, in `en` and `zh-CN`. The existing App font select check is unchanged and still runs.
- `docs/tests.md`: the Mac General translations row now states that Appearance's Style and Theme groups are named like the selects.

## Actual API, verified

- `UI.segmented(options, onChange)` returns `{ el, set, disable }`; it takes no label argument, and `el` is the `role="radiogroup"` element.
- `el` is a real DOM element, so `setAttribute` is available (the file already does this for `aria-checked` and the accent group).
- `UI.row` gives the group no `aria-labelledby`, so naming the group itself is the only in-call-site option.
- `mac/control.js` is untouched: no global kit or behavior change, only an attribute on two groups.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0)

| Check | Command | Exit |
|---|---|---|
| Reference segmented check (read-only, before the fix) | `node ~/orca/tmp/mac-ui-segmented-check.js --root $PWD --rev HEAD` | 1 (5 passed, 11 failed; both group-name checks fail, the rest are kit behavior) |
| Regression fixture, before the fix | `node shared/test/i18n-mac-general.js` | 1 (`AssertionError` at `shared/test/i18n-mac-general.js:179`, `undefined !== 'Style'`) |
| Regression fixture, after the fix | same | 0 (`i18n-mac-general: ...`) |
| Font row owner | `node shared/test/app-font.js` | 0 (`app-font: ok`) |
| ui-look loader, peer labels | `node shared/test/peer-labels.test.js` | 0 (3 pass) |
| ui-look loader, literal labels | `node shared/test/label-literal-files.js` | 0 (1 pass) |
| Syntax | `node --check shared/ui-look.js` and on the test | 0 |
| Whitespace | `git diff --check` | 0 |

## Limits

- The fixture's DOM is a stub; it proves the attribute value equals the translated row text, not what VoiceOver speaks.
- The reference check is an external read-only harness in `~/orca/tmp`, not part of this repo. Its remaining failures (label argument, row association, initial `aria-checked`, roving tab stop, keyboard, click state) are in the shared kit and were left alone by instruction. Only the two `ui-look.js` groups are named here.
- Only `en` and `zh-CN` run. `accentRow` was already named; `bigTextRow` is a switch.
- No device or screen input, contacts, real data, signing, push, stash, delegation or heavy build; the Git actions are the fast-forward and one local commit.

---

# Receipt: Mac General Startup's Keep the display awake segmented group is named (SubQ implementation sub-agent)

- Worktree: `.t3/worktrees/twindesk/t3-7d92bdc6-dca16ac72b9663ec`, branch `t3/label-awake-segment`.
- Base: fast-forward `94eb6cd1..788415a5` on a clean checkout (`git merge --ff-only 788415a5`). No push, no stash.
- Files: `mac/ui-general.js`, `shared/test/i18n-mac-general.js`, `docs/tests.md`, this receipt.

## Why

Chrome's accessibility tree found one General group still unnamed in both modes (Direct and Multi-device): Startup's "Keep the display awake" radiogroup. `UI.segmented` (`mac/control.js:98`) draws a `div` with `role="radiogroup"` and no accessible name, and `UI.row` associates no label with its controls, so the group was announced with an empty name. This is the awake group the previous two receipts left out of scope.

## What changed

- `mac/ui-general.js:62`: `awakeSeg.el.setAttribute('aria-label', t('Keep the display awake'))` right after the segment is built. It reuses the translated row label the row at line 142 already shows, so no new `tr()` literal is added.
- `shared/test/i18n-mac-general.js`: pinned first, before the fix. It finds General's segmented node whose options include `always` and asserts `attrs['aria-label'] === t('Keep the display awake')`, in `en` and `zh-CN`. The existing select and Style/Theme cases are unchanged and still run.
- `docs/tests.md`: the Mac General translations row now also states that Startup's Keep the display awake group is named like the selects.

## Actual API, verified

- `UI.segmented(options, onChange)` returns `{ el, set, disable }`; `el` is the `role="radiogroup"` element and has `setAttribute`.
- `UI.row` gives the group no `aria-labelledby`, so naming the group itself is the only in-call-site option.
- `mac/control.js` is untouched: one attribute on one group, no kit or behavior change.

## Exits (pinned `~/orca/tmp/node-22.24.0/bin/node`, v22.24.0)

| Check | Command | Exit |
|---|---|---|
| Reference AX check (read-only, before the fix) | `node ~/orca/tmp/td-coord-backlog.0l8rGw/ax403.js --candidate $PWD` | 1 (2 findings: direct and mesh "Startup › Keep the display awake" radiogroup name EMPTY) |
| Regression fixture, before the fix | `node shared/test/i18n-mac-general.js` | 1 (`AssertionError` at `shared/test/i18n-mac-general.js:90`, `undefined !== 'Keep the display awake'`) |
| Reference AX check, after the fix | same | 0 (`PASS: 0 finding(s)`, both modes named) |
| Regression fixture, after the fix | same | 0 (`i18n-mac-general: ...`) |
| Mac source-scan translations | `node shared/test/mac-i18n.js` | 0 |
| Catalog selection and interpolation | `node shared/test/i18n.js` | 0 (3919 catalog entries passed) |
| Page script loads | `node shared/test/page-scripts.js` | 0 (`page-scripts: ok`) |
| Camera page | `node shared/test/ui-camera.js` | 0 |
| Screen permission | `node shared/test/ui-mac-screen-permission.js` | 0 |
| Mac shell first run | `node shared/test/ui-mac-shell-first-run.js` | 0 |
| Syntax | `node --check mac/ui-general.js` and on the test | 0 |
| Whitespace | `git diff --check` | 0 |

## Limits

- The fixture's DOM is a stub; it proves the attribute value equals the translated row text, not what VoiceOver speaks. The AX harness corroborates the computed name in both modes.
- The reference check is an external read-only harness in `~/orca/tmp`, not part of this repo; it was run against this checkout, not committed.
- Only `en` and `zh-CN` run.
- No device or screen input, contacts, real data, signing, push, stash, delegation or heavy build; the Git actions are the fast-forward and one local commit.
