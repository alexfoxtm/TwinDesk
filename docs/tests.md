# Tests

Coverage map for the rules in [architecture.md](architecture.md) and [permissions.md](permissions.md). A row is **existing** only when a test in this tree asserts that rule, including the deny case named here. Proposed rows are not coverage. There is no `flows.md`; the journeys below are the permission-bearing paths those two docs name.

## Gate

Hosted CI is [`.github/workflows/test.yml`](../.github/workflows/test.yml). On every pull request, and on every push to `main`, it runs each `shared/test/*.js` except `shared/test/movebench.js` with `node`, then `node --check` on tracked `*.js` outside `web/` and `node_modules`. That is the gate this repository states. It does not run `mac/test/`, `windows/test/`, `windows/mesh/test/`, `linux/` tests, `tools/twindesk-mcp/test.js`, or `go test` under `network/`.

Those other suites are real tests. They are outside the hosted gate. A change that only those suites would catch can merge on a green `test.yml`. That is a finding for the owner, not a proposal to replace the workflow.

Local command for a shared test, matching the header in the file: `node shared/test/<file>.js`. Mac fork-link tests use the node test runner: `node --test mac/test/fork-links.js`. Read the exit code from the log.

Run the Android fold fixtures from `android/` with `./gradlew :app:testFullDebugUnitTest --tests '*FoldLayoutTest'`.

The helper's Swift tests in `mac-helper/test/` are compiled with the sources their header names, from `mac-helper/`: `swiftc -o /tmp/<name> Sources/macshare-helper/<Source>.swift test/<name>.swift && /tmp/<name>`. Other Mac unit tests run with `node --test mac/test/<file>.js`.

### Foldable simulator checks

Install an iOS simulator build made with Xcode 27.1 or later on iPhone Duo and a debug APK on a foldable Android AVD. Open the app through T3 Device. Change pose with the bound `agent-device fold closed`, `fold half-open`, and `fold open` commands. Take a new snapshot after each pose since the old coordinates refer to the previous window.

| Pose | Expected |
|---|---|
| Closed | One column, with Pair and Search reachable. Android uses the bottom bar. The Duo's native tabs and side status area have their own space. |
| Half-open | Check book and tabletop orientations. Page content stays clear of the hinge. A dialog and menu fit where their controls are reachable. In the iOS peer photo preview, Save stays at the bottom of the pane during loading and after the picture appears. In the computer viewer, inspect the picture and controls on opposite sides. Show the keyboard and confirm that Android's bottom bar remains usable if it moves to the upper pane. Remote's voice or touchpad page moves to the upper pane when the lower one is shorter than its chrome. |
| Unfolded | On Duo, Overview and Connection show their groups side by side when wide enough. On Android, the sidebar and selected page appear together. Enter a test address without submitting it, scroll, open and close the fold, and check the draft, scroll position, selection, and Back destination. |

Use test profiles or a test peer for the pairing, Remote, and media checks. The Android fixtures cover window geometry and editor identity without a live peer.

## Existing coverage

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Mac custom URL | Register and dispatch `alexfoxtm-twindesk://` only | Direct and Mesh claim share-folder, send-files, and `pc-app/`. `macshare://` is not claimed, not dispatched, and not queued | [permissions.md](permissions.md) · `mac/main.js` `open-url` · `mac/test/fork-links.js` | unit (production handlers in a vm) | existing |
| Finder folder link | Hex path must be an absolute folder of this scheme | `alexfoxtm-twindesk://share-folder` returns the folder. Relative hex, a `send` URL, and `macshare://share-folder` / `send-files` return null or empty | [permissions.md](permissions.md) · `shared/foldermenu.js` · `shared/test/foldermenu.js` | unit | existing |
| Fork bundle identity | Mac and Android ids are the fork's | Build script, both Mac mains, share extension, and `applicationId` contain `io.github.alexfoxtm.twindesk` and `alexfoxtm-twindesk`, and the scanned files do not match the upstream bundle or `macshare` scheme patterns | [permissions.md](permissions.md) · `mac/test/fork-identity.js` | unit (source scan of a fixed file list) | existing |
| Mac fork SSH config | The Mac fork only writes its own SSH names | Connect, rename, takeDefault, disconnect, a disabled answer, Bluetooth, and direct mode write and remove only `Host alexfoxtm-twindesk`, `Host alexfoxtm-twindesk-<name>`, and `alexfoxtm_twindesk_known_hosts*`. A pre-existing `Host twindesk` block, `Host twindesk-<name>` block, and `macshare_*` files stay byte for byte. Unscoped `setHost` still adds and removes `Host twindesk`. An unreadable config is left unchanged. A mesh device that is not selected does not replace the fork default. Rename leaves that device's upstream alias. A failed pin write clears the fork default and reports the error; selecting the same connected peer again retries the install. A late close of a direct connection that a new session already replaced does not clear the replacement. Two devices with the same name share an alias; disconnecting the one that did not write it leaves the selected device's block and pin. Selecting a phone, or nothing, clears only the fork default. The terminal row shows the Mac command and the Windows and Linux command | [mesh-graph.md](mesh-graph.md) · `mac/ssh-client.js` · `mac/test/fork-ssh-isolation.test.js` · `mac/test/fork-isolation.js` | unit (temp HOME) | existing |
| Pairing lockout | Five failures in ten minutes lock that address | The fifth failure locks; another address stays open; a success clears; attempts older than the window fall off; `127.0.0.1` never locks. The six host implementations lock after `MAX`, and a cancel counts | [permissions.md](permissions.md) · `shared/pairfail.js` · `shared/test/pairfail.js` | unit / host wiring | existing |
| Local API | Loopback plus bearer, or refuse | No key and a wrong key are 401. `Origin`, `Sec-Fetch-Site`, and a foreign `Host` are 403. Non-JSON is 415. Stop removes the key file and the port | [local-api.md](local-api.md) · `shared/localapi.js` · `shared/test/localapi.js` | integration | existing |
| Feature switches | Each device has its own direction | The selected device reads `settings`. Another device reads its saved pair. `set` on an unselected device persists and sends `pair.sync`. An unknown feature stays off | [permissions.md](permissions.md) · `shared/consent.js` · `shared/test/consent.test.js` | unit | existing |
| Plain file transfer | Unencrypted bytes need the plain token from welcome; the session's fx token is refused there | With plain on, a bad hash is `checksum mismatch`. A send the plain server refuses raises before the body (403). Plain off: no offer, port 0 | [architecture.md](architecture.md) · `shared/test/fx2.js` | integration | existing |
| Biometric unlock | One-time signature over user and nonce | A matching P-256 signature verifies. Another user, nonce, or key, and garbage, do not. A spent nonce is `expired`. A wrong signature does not unlock | [full-kvm.md](full-kvm.md) · `shared/fullkvm/unlock.js` · `shared/test/fullkvm-unlock.js` | unit / local socket | existing |
| Embedded tailnet | Witnessed ingress, Mac-only dial, account isolation | A non-Mac node is not a dial target. Unwitnessed loopback is `ingress-denied`. A claim succeeds once. A stale generation is refused. A wrong bridge token is rejected. Logout removes that phone's account directory and leaves the tablet's session | [architecture.md](architecture.md) · `network/README.md` · `network/engine/integration_test.go` `TestPrivateTailnet` | integration (private control fixture) | existing |
| Embedded session attach | Control and TURN follow a witnessed engine | `claimIngress` requires the current generation. No login UI is opened | `mac/embedded-tailnet.js` · `mac/test/embedded-tailnet.test.js` | unit (engine request stubbed) | existing |
| macOS permission prompts | Accessibility is asked by Electron main | The helper is not asked for Accessibility. Input Monitoring still asks the helper | `mac/test/permission-reset-entrypoints.js` | unit | existing |
| Mesh auto-join | An already paired hub can introduce two guests with no second code | With auto-join on, M and P (each paired only to W) get a direct link and M stores P. With it off, there is no M–P link and no intro message. A forged grant is ignored | [multi-device.md](multi-device.md) · `windows/mesh/test/autojoin.test.js` | integration (loopback, test certs) | existing |
| Android fold layout | Keep the viewer and launcher state while changing panes | A viewer and its editor keep their identity. Navigation and a Deck editor draft survive tabletop, book and flat. Back on the flat inner window returns to More. A keyboard-sized window keeps the bottom bar clear of the hinge. Remote keeps the same page when a keyboard resize or a simulated IME inset moves it into the upper pane. It stays below when an undersized upper pane would offer less room. A peer picture's measured size matches the frame | [FoldLayoutTest.kt](../android/app/src/test/java/com/twindesk/android/FoldLayoutTest.kt) · [LauncherFoldLayoutTest.kt](../android/app/src/test/java/com/twindesk/android/LauncherFoldLayoutTest.kt) | Robolectric (local) | existing |
| Extend reshape in place | Slot 0 takes a new shape on the same display | A rotation (twice quickly) and a fold keep the display id and its windows. A refused apply falls back to making the display again (windows to the main display) and is logged. A size past the envelope, or a display already gone, is made without trying in place. The Mac asks for in place only while slot 0 is up on the current helper, and takes the new id when the helper made it again | [screen-mesh.md](screen-mesh.md) · `mac-helper/test/virtual-display-reshape.swift` · `mac/test/displays-reshape.js` | unit (stand-in display; helper and Electron stubbed) | existing |
| Extend fold on Android | A Mac that sends `extendFill` gets each fold while sharing | Half-open, flat and rotated sizes reach the Mac while it extends; the same size twice is sent once. Without `extendFill` (an older Mac) the fold is held, as before | `android/.../IdleWiringTest.kt` | Robolectric (local) | existing |
| Slot 0 size | The pane's aspect at 2x, a long side of at least 800 pt, even, inside the envelope | iPad Pro 13-inch portrait, landscape and Split View; Galaxy Z Fold cover and inner in both orientations; iPhone Duo closed (2x and 3x), open and half folded (upper pane, one side); a phone without a hinge. A 466 pt cover is not clamped to 480 x 678. Rotation gives the rotated size. A sliver keeps 4:1; no usable pane is null | [screen-mesh.md](screen-mesh.md) · `shared/test/slot-shape.js` · `mac/test/displays-reshape.js` | unit | existing |
| Extend by default | A phone or tablet opens a Mac's screen in Extend | A Mac that sends `extendFill` and offers Extend gets `screen.ctl {mode: "extend"}` when the viewer opens; the viewer's saved Mirror or Extend wins; an older Mac or no Extend offered starts in Mirror. While extending on such a Mac the viewer sends each new pane; in Mirror or on an older Mac it holds the size while sharing, and the iPad sends its pane only to a Mac that reshapes in place | [screen-mesh.md](screen-mesh.md) · `ios/test/screen-start.swift` · `android/.../ExtendShapeTest.kt` · `android/.../IdleWiringTest.kt` | unit (swiftc) · Robolectric (local) | existing |
| Mirror fills by default | A Mac's picture fills the phone or tablet with no bars | With nothing saved the viewer opens with `viewScale: "fill"`; a saved Fit or Actual size wins; a pinch ("custom") is not saved | [screen-mesh.md](screen-mesh.md) · `ios/test/screen-start.swift` · `android/.../ExtendShapeTest.kt` · `android/.../IdleWiringTest.kt` | unit (swiftc) · Robolectric (local) | existing |
| Slot 0 guard | Other users do not take slot 0 from a phone | A phone viewer counts only while it shows slot 0; then Apps › Open on a virtual display takes no `apps-open` hold (one taken earlier stays) and Move windows parks past the edge; both use slot 0 again once the phone has gone. In Multi-device a phone that picked TwinDesk's display reshapes it while the shared mode is Mirror (Fold cover 540 x 1260 pt) | [screen-mesh.md](screen-mesh.md) · `mac/test/slot-guard.js` · `mac/mesh/test/streams.test.js` | unit (Electron stubbed) · mesh (local sockets) | existing |

`mac/test/fork-links.js`, `mac/test/fork-identity.js`, `mac/test/fork-isolation.js`, and `mac/test/fork-ssh-isolation.test.js` are outside `test.yml`. They exist; the hosted gate does not run them.

## Proposed tests

| Name | Assert | Negative | Type |
|---|---|---|---|
| `fork-scheme-all-platforms` | Extend the `fork-identity.js` scan to `windows/main.js`, `windows/mesh/main.js`, `linux/main.js`, `ios/TwinDesk/Info.plist`, and `android/app/src/main/AndroidManifest.xml` | A fixture line `setAsDefaultProtocolClient('macshare')`, `<string>macshare</string>`, or `android:scheme="macshare"` fails the scan | unit |
| `sas-code-stable` | `P.sasCode` in `shared/protocol.js` is the same 6 digits for the same fingerprint and nonces, and changes when either nonce changes | A missing or odd-length hex input does not return a code another caller could reuse | unit |
| `token-matches-constant` | `P.tokenMatches` accepts the token whose sha256 was stored and rejects a different string of the same length | A non-string token or hash is false | unit |

## Journeys

| Journey | Spec in the tree | Real session | Missing |
|---|---|---|---|
| Mac open-url for a Finder or Dock link | `mac/test/fork-links.js` extracts `handleLink` from `mac/main.js` and `mac/mesh/main.js` | No Electron launch, no OS URL delivery | An end-to-end open of `alexfoxtm-twindesk://` against a packaged app |
| Pair two devices and compare the 6-digit code | `pair` and `pairPhone` in `mac/mesh/test/lib/mesh.js` and the Windows and Linux copies compare both sides' codes. `shared/test/pairfail.js` refuses a reveal that does not match the commitment | Mesh only, loopback sockets, not in `test.yml` | Direct mode; a fixed-vector `P.sasCode` test |
| Local API send and clipboard | `shared/test/localapi.js` drives the real loopback server | The test process is the client. No paired peer receives the file | The paired-peer half of `POST /v1/send` |
| Embedded phone dials the paired Mac | `network/engine/integration_test.go` | Fixture control plane, not a Tailscale account | A device run is manual |
| Biometric unlock | `shared/test/fullkvm-unlock.js` | A generated P-256 key stands in for the phone biometric | The OS biometric prompt itself |
| Auto-join without a second code | `windows/mesh/test/autojoin.test.js` | Sockets on `127.0.0.1` with test certificates | Not in `test.yml` |
| Screen share, clipboard, and KVM on a desk | No single end-to-end spec | — | Manual on the desk. Do not send taps or message real contacts while checking |

## Gaps

Ranked by what a miss exposes.

1. **Pairing code construction has no unit test, and the hosted gate does not check it.** The mesh suites compare both sides' codes on loopback sockets (`pair` and `pairPhone` in `mac/mesh/test/lib/mesh.js` and the Windows and Linux copies), and `shared/test/pairfail.js` refuses a reveal that does not match the commitment. No test pins `P.sasCode` to a known value or compares the codes in Direct mode.
2. **`macshare://` on Windows, Linux, iOS, and Android is untested.** The Mac scan and the Mac handlers are tested. The other platforms register or emit `twindesk://`, and nothing in the gate fails if one of them also registers `macshare`.
3. **Hosted CI does not run the fork-scheme tests or the Go tailnet test.** A pull request can go green on `test.yml` after either suite would have failed.
4. **Android diagnostic-log network limits** in [debug.md](debug.md) (macOS owner, on-link Wi-Fi or Ethernet, relayed reader) have `shared/test/phone-debug.test.js` in the tree. Nobody has checked that file's assertions against the doc, so this map does not count it as pinning the full deny matrix. The doc is the rule for this row.
