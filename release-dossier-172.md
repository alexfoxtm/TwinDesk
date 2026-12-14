# TwinDesk fork 3.3.4 (172) release dossier

Compiled 2026-12-14 from existing records. This dossier cites the lanes; it does not
re-verify an artifact. Version 3.3.4, fork build 172, Android phone and TV
`versionCode` 100172, iOS app/Share/Broadcast build 172.

## 1. Release source and pushed commit

- Pushed build commit: `9db270e0` "build: bump fork build counter to 172", parent
  `2612912e` "Record the candidate 8h integration receipt", tree `37410ff4`.
  It is on `alexfoxtm/main` (current head `8bc38b07` at compilation).
- The release record validates commit `85945786`, which has the same parent
  (`2612912e`) and tree (`37410ff4`) as `9db270e0`; only the commit object differs.
  The records treat them as the same release source (IPA builds are not
  byte-reproducible).
- Fork release tag/entry: `v3.3.4-172`; the CHANGELOG entry exists on main and is
  not touched by this dossier.

Sources: [record-verified receipt](/Users/AleksandrSlobodanyuk/orca/tmp/t3-record-verified/receipt.md),
[record-ipa receipt](/Users/AleksandrSlobodanyuk/orca/tmp/t3-record-ipa/receipt.md).

## 2. Staged artifacts and digests

Lane heads: record-verified `927aa508` ("Verify the build-172 release-matrix
digests"), record-ipa `7ff08613` ("Correct the build-172 IPA digest to the
delivered copy"). The IPA row was corrected in the second lane; its earlier route
copy `c8b4a345…` is superseded.

| Artifact | Version, build | Digest / identity |
|---|---|---|
| Mac app `TwinDesk Fork.app` | 3.3.4 (172), Apple Development `86RNYWFF97`, team `5H4D7574Z4` | CDHash `cd4a9ac5bfb15315f210b1b1210adf30559b06d1` |
| Mac app bundle tree | 3.3.4 (172) | sha256 `86d129a9fbdf64e8b6d238c747d35c1ea9186f4caa1286691f725dc11b9edf9b` |
| DMG (arm64) | unsigned container | sha256 `ca24e051fff1f42e4ba782e167a160c999e0ef1bc416299038a092471bc2b51e` |
| Phone APK | 3.3.4 (100172), android-debug | sha256 `6906729be8b1932d65db7736379562af4ad5df9c75c02f72b34ec77278da2340` |
| Phone APK full (bundled in the Mac app) | 3.3.4 (100172), android-debug | sha256 `4cd4b152599f097e80e7d07bee41538ad4f41723cf85131732fea8b10e57f5cf` |
| TV APK | 3.3.4 (100172), android-debug | sha256 `9718db98c9e94c2365a889f586bef9939dfcc73d48b5fdcc9ee11bc041fb4214` |
| iOS IPA delivered | 3.3.4 (172), unsigned | sha256 `2f2885c08c132435b25fdd8c46621a658a44da1c0210d63f20a7065295237809` |

The final record validated against the staged files:
`release matrix OK: 3.3.4 at 85945786…` (exit 0, six rows), fixtures exit 0.
The delivered IPA was verified with `node mac/ios-developer-sign.js --verify
--expect-build 172` (exit 0, app + Share + Broadcast inventoried).

## 3. Device rollout and readbacks

Installed 2026-12-14; the owner confirmed on screen and the operator sent no taps.

| Device | Installed | Readback |
|---|---|---|
| Mac (host) | `mac/dist/TwinDesk Fork.app` 3.3.4 (172) via the arm64 DMG | 3.3.4 (172), running pid **33415**, CDHash `cd4a9ac5…`, bundled full APK `4cd4b152…` |
| Galaxy SM-F976U | `TwinDesk-3.3.4-full.apk`, Android 17 | `versionCode=100172`, `versionName=3.3.4` |
| iPhone Duo (iPhone19,4) | `iossign-host.js --install-developer` | `devicectl device info apps` row: `TwinDesk  io.github.alexfoxtm.twindesk.ios  3.3.4  172` (verified by name) |
| MJ iPad (iPad17,3) | same IPA, installed after the Duo | same row `TwinDesk … 3.3.4  172` (verified by name) |

TwinDesk provisioning profiles are valid to 2026-12-19.

Source: [install runbook, round 3/3 final](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-17/install-runbook-172.md).

## 4. Push gate verdicts (records 1–15)

| # | Candidate head | Verdict | Note |
|---|---|---|---|
| 1 | `af6eaabd` | PUSH-GO | main was `e345b749`, fast-forward |
| 2 | `02f18b07` | PUSH-GO | 451/451 |
| 3 | `962b448f` | PUSH-GO | 451/451 |
| 4 | `d323741d` | PUSH-GO | 451/451 |
| 5 | `e3c237f5` | PUSH-GO | 452/452 |
| 6 | `0b922e45` | PUSH-GO | 459/459 |
| 7 | `d410be30` | PUSH-GO | 460/460 |
| 8 | `8cd90aae` | PUSH-GO | 461/461 |
| 9 | `3e6c4573` | PUSH-GO | 460/460 |
| 10 | `2612912e` | PUSH-GO | 461/461 |
| 11 | `d8c9bebb` | PUSH-GO | 457/457 |
| 12 | `a4b25ba4` | **not recorded** | no gate-push file in the gate 12 worktree (gap) |
| 13 | `8ce203a7` | PUSH-GO | one inherited Node-22 miss |
| 14 | `f9abcb4e` | PUSH-GO | one inherited Node-22 miss |
| 15 | `14c0fb9c` | **PUSH-NO-GO** | not a fast-forward: 8 behind, 4 ahead of `f9abcb4e`; one inherited Node-22 miss |

Sources: gate 1 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate/gate-push.md),
2 [gate-push-2.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-2/gate-push-2.md),
3 [gate-push-3.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-3/gate-push-3.md),
4 [gate-push-4.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-4/gate-push-4.md),
5 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-5/gate-push.md),
6 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-6/gate-push.md),
7 [gate-push-7.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-7/gate-push-7.md),
8 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-8/gate-push.md),
9 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-9/gate-push.md),
10 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-10/gate-push.md),
11 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-11/gate-push.md),
13 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-13/gate-push.md),
14 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-14/gate-push.md),
15 [gate-push.md](/Users/AleksandrSlobodanyuk/orca/tmp/t3-push-gate-15/gate-push.md).
Later gates exist outside this range: 16 NO-GO, 17 PUSH-GO.

## 5. Open owner decisions (listed, not answered)

Product decisions waiting on the owner (bundle-id pin receipt; gate 17 receipt):

1. Android TV bundle id is `com.twindesk.tv`, not under `io.github.alexfoxtm.twindesk.*`.
   Moving it is a product change.
2. `shared/web/webpush.js` VAPID `SUBJECT` is the upstream URL, not a fork origin.
3. `web/app.js`'s licence row links upstream's LICENSE (GPL attribution).

Owner-held release actions:

4. The delivered IPA is unsigned; it must be signed with `86RNYWFF97` and its digest
   re-recorded before release.
5. The x64 DMG is not staged; the record carries the arm64 DMG only.
6. No 168 IPA is on disk for an iOS rollback; one must be rebuilt from the 168 source first.
7. Time-bound: Xcode boundary 2026-12-16; provisioning profiles expire 2026-12-19.
