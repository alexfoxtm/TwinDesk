# Releases

GitHub milestones and issues on [alexfoxtm/TwinDesk](https://github.com/alexfoxtm/TwinDesk) are the source of truth. This file is a summary. The milestone description is the goal. Each issue has the acceptance criteria, the owner lane, and the status label.

Marketing version stays 3.3.4. The version number is the fork build in `ios/ForkBuild.xcconfig`. A version ships when its issues are done and the shared suite on that commit is green (`fail=0` and `check_bad=0`). Then tag `v3.3.4-<build>`, publish the prerelease, and close the milestone with the release linked. A critical fix may ship as the next build with only that fix. Writers take items only from the current milestone. A landing commit on fork main includes `Fixes #N`.

A prerelease is published only with its files: upload the Mac archive and its checksum with `tools/build/publish-mac-release.sh <tag> <archive>`, which refuses a missing or unsigned archive, fails on a failed upload, and marks a draft published only after the upload is read back. An empty release is never marked published.

From fork build 189 on (Aleksandr, 2026-12-17 9:05 AM ET), the prerelease notes name each feature and fix with its issue number, plus known issues and install notes. Landed issues are closed with `status:done`. Leftovers move to the next milestone before this milestone closes. `CHANGELOG.md` is updated in the same cut. Aleksandr mirrors the release to Notion after it.

From 2026-12-17, after the 189 cut, Aleksandr limited TwinDesk to bug fixes and stability releases. No new feature development. [3.3.4 (190)](https://github.com/alexfoxtm/TwinDesk/milestone/14) shipped with [#53](https://github.com/alexfoxtm/TwinDesk/issues/53): an interrupted file on iPhone now resumes instead of starting over at byte 0. [3.3.4 (191)](https://github.com/alexfoxtm/TwinDesk/milestone/15) shipped [#82](https://github.com/alexfoxtm/TwinDesk/issues/82), [#83](https://github.com/alexfoxtm/TwinDesk/issues/83), [#84](https://github.com/alexfoxtm/TwinDesk/issues/84), [#90](https://github.com/alexfoxtm/TwinDesk/issues/90), and [#91](https://github.com/alexfoxtm/TwinDesk/issues/91). [3.3.4 (192)](https://github.com/alexfoxtm/TwinDesk/milestone/16) shipped [#95](https://github.com/alexfoxtm/TwinDesk/issues/95) through [#100](https://github.com/alexfoxtm/TwinDesk/issues/100). [3.3.4 (193)](https://github.com/alexfoxtm/TwinDesk/milestone/17) (milestone 17) shipped [#108](https://github.com/alexfoxtm/TwinDesk/issues/108) and [#109](https://github.com/alexfoxtm/TwinDesk/issues/109). [3.3.4 (194)](https://github.com/alexfoxtm/TwinDesk/milestone/18) (milestone 18) shipped [#113](https://github.com/alexfoxtm/TwinDesk/issues/113) and [#114](https://github.com/alexfoxtm/TwinDesk/issues/114). [3.3.4 (195)](https://github.com/alexfoxtm/TwinDesk/milestone/19) (milestone 19) shipped [#118](https://github.com/alexfoxtm/TwinDesk/issues/118), [#119](https://github.com/alexfoxtm/TwinDesk/issues/119), [#120](https://github.com/alexfoxtm/TwinDesk/issues/120), [#121](https://github.com/alexfoxtm/TwinDesk/issues/121), and [#124](https://github.com/alexfoxtm/TwinDesk/issues/124). [3.3.4 (196)](https://github.com/alexfoxtm/TwinDesk/milestone/20) (milestone 20) shipped [#129](https://github.com/alexfoxtm/TwinDesk/issues/129), [#130](https://github.com/alexfoxtm/TwinDesk/issues/130), and [#131](https://github.com/alexfoxtm/TwinDesk/issues/131). [3.3.4 (197)](https://github.com/alexfoxtm/TwinDesk/milestone/21) (milestone 21) shipped [#136](https://github.com/alexfoxtm/TwinDesk/issues/136), [#137](https://github.com/alexfoxtm/TwinDesk/issues/137), and [#138](https://github.com/alexfoxtm/TwinDesk/issues/138). [3.3.4 (198)](https://github.com/alexfoxtm/TwinDesk/milestone/22) (milestone 22) shipped [#143](https://github.com/alexfoxtm/TwinDesk/issues/143). [3.3.4 (199)](https://github.com/alexfoxtm/TwinDesk/milestone/23) (milestone 23) shipped [#146](https://github.com/alexfoxtm/TwinDesk/issues/146) and [#147](https://github.com/alexfoxtm/TwinDesk/issues/147). [3.3.4 (200)](https://github.com/alexfoxtm/TwinDesk/milestone/24) (milestone 24) shipped [#151](https://github.com/alexfoxtm/TwinDesk/issues/151) and [#152](https://github.com/alexfoxtm/TwinDesk/issues/152). [3.3.4 (201)](https://github.com/alexfoxtm/TwinDesk/milestone/25) (milestone 25) shipped [#156](https://github.com/alexfoxtm/TwinDesk/issues/156), [#157](https://github.com/alexfoxtm/TwinDesk/issues/157), and [#158](https://github.com/alexfoxtm/TwinDesk/issues/158). [3.3.4 (202)](https://github.com/alexfoxtm/TwinDesk/milestone/26) (milestone 26) shipped [#163](https://github.com/alexfoxtm/TwinDesk/issues/163), [#164](https://github.com/alexfoxtm/TwinDesk/issues/164), [#165](https://github.com/alexfoxtm/TwinDesk/issues/165), and [#166](https://github.com/alexfoxtm/TwinDesk/issues/166). [3.3.4 (203)](https://github.com/alexfoxtm/TwinDesk/milestone/27) (milestone 27) ships [#172](https://github.com/alexfoxtm/TwinDesk/issues/172), [#174](https://github.com/alexfoxtm/TwinDesk/issues/174) through [#181](https://github.com/alexfoxtm/TwinDesk/issues/181), [#183](https://github.com/alexfoxtm/TwinDesk/issues/183), and [#185](https://github.com/alexfoxtm/TwinDesk/issues/185) through [#189](https://github.com/alexfoxtm/TwinDesk/issues/189). #173 and #184 are the milestone's open tracker epics; their children are the shipped fixes, and the epics stay open. [3.3.4 (212)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-212) was published on 2026-12-18 at 5:25 PM ET from `929877e9` with the Mac disk image, its checksum, and `TwinDesk-3.3.4-full.apk` (versionCode 100212). It contains [#220](https://github.com/alexfoxtm/TwinDesk/issues/220), [#227](https://github.com/alexfoxtm/TwinDesk/issues/227), [#228](https://github.com/alexfoxtm/TwinDesk/issues/228), [#229](https://github.com/alexfoxtm/TwinDesk/issues/229), [#232](https://github.com/alexfoxtm/TwinDesk/issues/232), [#236](https://github.com/alexfoxtm/TwinDesk/issues/236) through [#240](https://github.com/alexfoxtm/TwinDesk/issues/240), and [#242](https://github.com/alexfoxtm/TwinDesk/issues/242). Those issues stay open for a screenshot from an installed 212. [#241](https://github.com/alexfoxtm/TwinDesk/issues/241), [#230](https://github.com/alexfoxtm/TwinDesk/issues/230), [#233](https://github.com/alexfoxtm/TwinDesk/issues/233), and [#234](https://github.com/alexfoxtm/TwinDesk/issues/234) were not in the build. The Mac and the Galaxy were not installed because their locks were held.

From 2026-12-17, an unblocked release is cut, built, and installed without a separate approval. That begins once the current milestone's fixes have a review accept and have landed, and the product suite is green. Then tag `v3.3.4-<build>`, publish the prerelease, build, install, read the installed build back, and notify the GitHub to Notion release sync. 190 shipped this way with [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) as `v3.3.4-190`.

## [3.3.4 (177)](https://github.com/alexfoxtm/TwinDesk/milestone/1)

The shared suite on the fork tip is green, and the local lanes that had already passed ship as one prerelease.

| Issue | What | Status |
| --- | --- | --- |
| [#2](https://github.com/alexfoxtm/TwinDesk/issues/2) | Shared suite is green without weakening a live-socket guard | P0, done |
| [#3](https://github.com/alexfoxtm/TwinDesk/issues/3) | A replaced socket cannot drive actions already on this tip | done |
| [#4](https://github.com/alexfoxtm/TwinDesk/issues/4) | Deck delete wins, and a spare page stays under the cap | done |
| [#5](https://github.com/alexfoxtm/TwinDesk/issues/5) | A received Drop name cannot read as another device | done |
| [#6](https://github.com/alexfoxtm/TwinDesk/issues/6) | Changelog for fork build 177 | done |
| [#7](https://github.com/alexfoxtm/TwinDesk/issues/7) | Publish fork build 177 and install it | in progress |

[#2](https://github.com/alexfoxtm/TwinDesk/issues/2) through [#6](https://github.com/alexfoxtm/TwinDesk/issues/6) are closed on fork main. The milestone stays open until [#7](https://github.com/alexfoxtm/TwinDesk/issues/7) ships. The iPhone and iPad install is still waiting for an unlock.

## [3.3.4 (178)](https://github.com/alexfoxtm/TwinDesk/milestone/2)

The replaced-socket listeners that missed 177 ignore a carried socket that is not the live one. The shared suite on `e7d461a0` is green (`pass=452`, `fail=0`, `check_bad=0`). [#8](https://github.com/alexfoxtm/TwinDesk/issues/8) through [#22](https://github.com/alexfoxtm/TwinDesk/issues/22) are closed on fork main.

## [3.3.4 (179)](https://github.com/alexfoxtm/TwinDesk/milestone/3)

The mesh listeners still registered in `mac/mesh/main.js` ignore a carried socket that is not the live one. The shared suite on `aced6b75` is green (`pass=452`, `fail=0`, `check_bad=0`). [#23](https://github.com/alexfoxtm/TwinDesk/issues/23) through [#26](https://github.com/alexfoxtm/TwinDesk/issues/26) are closed on fork main.

| Issue | What | Status |
| --- | --- | --- |
| [#23](https://github.com/alexfoxtm/TwinDesk/issues/23) | Drive wake | done |
| [#24](https://github.com/alexfoxtm/TwinDesk/issues/24) | Controller share | done |
| [#25](https://github.com/alexfoxtm/TwinDesk/issues/25) | ReZume policy | done |
| [#26](https://github.com/alexfoxtm/TwinDesk/issues/26) | Network caps | done |

## [3.3.4 (180)](https://github.com/alexfoxtm/TwinDesk/milestone/4)

Screen control, clipboard policy, direct screen policy, phone mirror and awake, the phone hub, and the mesh phone bridge ignore a carried socket that is not the live one. A message with no socket still runs. A closing phone link still clears the message read role. The shared suite on `0065f587` is green (`pass=453`, `fail=0`, `check_bad=0`). [#27](https://github.com/alexfoxtm/TwinDesk/issues/27) through [#32](https://github.com/alexfoxtm/TwinDesk/issues/32) land on fork main with this build.

| Issue | What | Status |
| --- | --- | --- |
| [#27](https://github.com/alexfoxtm/TwinDesk/issues/27) | Screen control | done |
| [#28](https://github.com/alexfoxtm/TwinDesk/issues/28) | Clipboard policy | done |
| [#29](https://github.com/alexfoxtm/TwinDesk/issues/29) | Direct screen policy | done |
| [#30](https://github.com/alexfoxtm/TwinDesk/issues/30) | Phone mirror and awake | done |
| [#31](https://github.com/alexfoxtm/TwinDesk/issues/31) | Phone hub | done |
| [#32](https://github.com/alexfoxtm/TwinDesk/issues/32) | Mesh phone bridge | done |

## [3.3.4 (181)](https://github.com/alexfoxtm/TwinDesk/milestone/5)

A carried socket that is not the live primary changes nothing. A message with no socket still runs. This build is four listeners. The shared suite on `40eedf01` is green (`pass=456`, `fail=0`, `check_bad=0`). [#33](https://github.com/alexfoxtm/TwinDesk/issues/33) through [#36](https://github.com/alexfoxtm/TwinDesk/issues/36) land on fork main with this build.

| Issue | What | Status |
| --- | --- | --- |
| [#33](https://github.com/alexfoxtm/TwinDesk/issues/33) | Developer disk image cancel | done |
| [#34](https://github.com/alexfoxtm/TwinDesk/issues/34) | Mesh chat conversations | done |
| [#35](https://github.com/alexfoxtm/TwinDesk/issues/35) | Direct desktop switch and refresh | done |
| [#36](https://github.com/alexfoxtm/TwinDesk/issues/36) | Relayed phone screen state | done |

## [3.3.4 (182)](https://github.com/alexfoxtm/TwinDesk/milestone/6)

A mesh screen.space ask from a replaced socket changes no desktop. A message with no socket still runs. The shared suite on `e00b5bd0` is green (`pass=457`, `fail=0`, `check_bad=0`). [#37](https://github.com/alexfoxtm/TwinDesk/issues/37) lands on fork main with this build.

| Issue | What | Status |
| --- | --- | --- |
| [#37](https://github.com/alexfoxtm/TwinDesk/issues/37) | Mesh desktop switch | done |

The photo hub, Keychain, the updater, and the other held items still have no issues.

## [3.3.4 (183)](https://github.com/alexfoxtm/TwinDesk/milestone/7)

A mesh guest does not save a host id that is not a device id. A null `multi.json` does not throw. A replaced web pairing does not keep the old push subscription or download the old files. A relayed notification clears on the peers it was forwarded to. Removing a virtual display ends the additional screen stream that was mirroring it. The shared suite on `fad3bc1a` is green (`pass=461`, `fail=0`, `check_bad=0`). [#38](https://github.com/alexfoxtm/TwinDesk/issues/38) through [#42](https://github.com/alexfoxtm/TwinDesk/issues/42) land on fork main with this build. Upstream `3f167159` and DuoDesk `50125ca0` are unchanged since build 182 was scoped.

| Issue | What | Status |
| --- | --- | --- |
| [#38](https://github.com/alexfoxtm/TwinDesk/issues/38) | Mesh guest host id | done |
| [#39](https://github.com/alexfoxtm/TwinDesk/issues/39) | Null multi.json | done |
| [#40](https://github.com/alexfoxtm/TwinDesk/issues/40) | Replaced web pairing | done |
| [#41](https://github.com/alexfoxtm/TwinDesk/issues/41) | Relayed notification dismiss | done |
| [#42](https://github.com/alexfoxtm/TwinDesk/issues/42) | Virtual display extra stream | done |

## [3.3.4 (184)](https://github.com/alexfoxtm/TwinDesk/milestone/8)

A Direct guest does not save a host id that is not a device id. A host does not store a pairing id that is not a device id. Copying notification text invalidates a quiet one-time-code copy. A live web screen passes its session into viewer input, so a pointer move injects, and a move with no session still does nothing. The mesh stream tests call the real socket guards. The shared suite on `aaccf2fb` is green (`pass=465`, `fail=0`, `check_bad=0`). [#43](https://github.com/alexfoxtm/TwinDesk/issues/43) through [#46](https://github.com/alexfoxtm/TwinDesk/issues/46) land on fork main with this build. Upstream `3f167159` and DuoDesk `50125ca0` are unchanged since build 183.

| Issue | What | Status |
| --- | --- | --- |
| [#43](https://github.com/alexfoxtm/TwinDesk/issues/43) | Direct guest host id | done |
| [#44](https://github.com/alexfoxtm/TwinDesk/issues/44) | Pairing id shape | done |
| [#45](https://github.com/alexfoxtm/TwinDesk/issues/45) | Quiet code after a copy | done |
| [#46](https://github.com/alexfoxtm/TwinDesk/issues/46) | Mesh stream test bindings | done |

## [3.3.4 (185)](https://github.com/alexfoxtm/TwinDesk/milestone/9)

A Direct activity copy invalidates a quiet one-time code before it writes the clipboard. The mesh path already does this. [#47](https://github.com/alexfoxtm/TwinDesk/issues/47) is on fork main. The shared suite on `d1fad9c1` is green (`pass=466`, `fail=0`, `check_bad=0`). Upstream `3f167159` and DuoDesk `50125ca0` are unchanged since build 184.

| Issue | What | Status |
| --- | --- | --- |
| [#47](https://github.com/alexfoxtm/TwinDesk/issues/47) | Direct quiet code after a copy | done |

## [3.3.4 (186)](https://github.com/alexfoxtm/TwinDesk/milestone/10)

A sealed Mac identity that does not decrypt still starts from the legacy key when that key matches. The Mac update check can see a newer fork prerelease. Multi-device Local API send files the way Direct already does. The Mac signer can install to a paired iPhone or iPad from cached profiles only. An interrupted file continues on Android, iPhone, and Android TV, and a Mac partial survives a restart. [#48](https://github.com/alexfoxtm/TwinDesk/issues/48) through [#55](https://github.com/alexfoxtm/TwinDesk/issues/55) are the scope. Writers take only these items.

| Issue | What | Status |
| --- | --- | --- |
| [#48](https://github.com/alexfoxtm/TwinDesk/issues/48) | Keychain decrypt falls back to the legacy identity key | done |
| [#49](https://github.com/alexfoxtm/TwinDesk/issues/49) | Mac update check sees a newer prerelease | done |
| [#50](https://github.com/alexfoxtm/TwinDesk/issues/50) | Multi-device Local API can send files | done |
| [#51](https://github.com/alexfoxtm/TwinDesk/issues/51) | Developer install command on the Mac signer | done |
| [#52](https://github.com/alexfoxtm/TwinDesk/issues/52) | Android phone resumes an interrupted file | done |
| [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) | iPhone resumes an interrupted file | parked, moved to 188 |
| [#54](https://github.com/alexfoxtm/TwinDesk/issues/54) | Mac keeps a partial file across a restart | done |
| [#55](https://github.com/alexfoxtm/TwinDesk/issues/55) | Android TV resumes an interrupted file | done |

Build 186 was not published. The shared suite on `c8b9dfb6` is green (`pass=470`, `fail=0`, `check_bad=0`). [#48](https://github.com/alexfoxtm/TwinDesk/issues/48) through [#52](https://github.com/alexfoxtm/TwinDesk/issues/52), [#54](https://github.com/alexfoxtm/TwinDesk/issues/54), and [#55](https://github.com/alexfoxtm/TwinDesk/issues/55) are on fork main and ship in 187. [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) moves to [3.3.4 (188)](https://github.com/alexfoxtm/TwinDesk/milestone/12). This milestone closes as superseded by 187.

## [3.3.4 (187)](https://github.com/alexfoxtm/TwinDesk/milestone/11)

A sound switch for a Mac mesh device that is not the selected one starts or stops that device's audio when the switch changes. One Mac identity load is shared in the process: a second ask does not decrypt again, and a denial is not retried. [#56](https://github.com/alexfoxtm/TwinDesk/issues/56) and [#57](https://github.com/alexfoxtm/TwinDesk/issues/57) are the scope. The shared suite on `06e48c01` is green (`pass=472`, `fail=0`, `check_bad=0`). This cut is fork build 187. [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) is parked on [3.3.4 (188)](https://github.com/alexfoxtm/TwinDesk/milestone/12). Milestone 10 closes as superseded by 187. Upstream `3f167159` and DuoDesk `50125ca0` are unchanged.

| Issue | What | Status |
| --- | --- | --- |
| [#56](https://github.com/alexfoxtm/TwinDesk/issues/56) | Mac mesh sound for an unselected device follows its switch | done |
| [#57](https://github.com/alexfoxtm/TwinDesk/issues/57) | One in-flight Mac identity load | done |

## [3.3.4 (188)](https://github.com/alexfoxtm/TwinDesk/milestone/12)

A computer's monitors stay where they were placed when one of its displays appears or goes. A later drag keeps that stored origin. A pointer that crosses a middle computer is not held on every edge for a quarter of a second. A live microphone can follow the computer in use, off unless that is turned on. Punjabi joins the languages on Mac, iPhone, Android, and web. The new microphone strings stay English in Punjabi until they have a translation. [#58](https://github.com/alexfoxtm/TwinDesk/issues/58) through [#61](https://github.com/alexfoxtm/TwinDesk/issues/61) are the work. The shared suite on `ac49e708` is green (`pass=473`, `fail=0`, `check_bad=0`). This cut is fork build 188. [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) moves to [3.3.4 (189)](https://github.com/alexfoxtm/TwinDesk/milestone/13). The marketing version stays 3.3.4. Upstream `3f167159` and DuoDesk `50125ca0` are unchanged.

| Issue | What | Status |
| --- | --- | --- |
| [#58](https://github.com/alexfoxtm/TwinDesk/issues/58) | Multi-device map keeps a computer's monitors put when a display comes or goes | done |
| [#59](https://github.com/alexfoxtm/TwinDesk/issues/59) | A pointer crossing a middle computer does not wait on every edge | done |
| [#60](https://github.com/alexfoxtm/TwinDesk/issues/60) | A live microphone can follow the computer in use | done |
| [#61](https://github.com/alexfoxtm/TwinDesk/issues/61) | Punjabi on Mac, iPhone, Android, and web | done |

## [3.3.4 (189)](https://github.com/alexfoxtm/TwinDesk/milestone/13)

Keyboard presets for one-to-one sharing on the Mac. A preset can send another key, a shortcut, or an action. With no preset selected, modifier settings and Ctrl/Command swap stay as they are. Command-K still closes search. An iOS network port above 65535 is refused. Setting the volume with no helper does not throw. Outside the Mac app, a file transfer does not hold the computer awake. The shared suite on `31844015` is green (`pass=493`, `fail=0`, `check_bad=0`). This cut is fork build 189. [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) moves to [3.3.4 (190)](https://github.com/alexfoxtm/TwinDesk/milestone/14) and stays parked. The marketing version stays 3.3.4. Upstream `3f167159` and DuoDesk `50125ca0` are unchanged.

| Issue | What | Status |
| --- | --- | --- |
| [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) | iPhone resumes an interrupted file | parked |
| [#62](https://github.com/alexfoxtm/TwinDesk/issues/62) | Keyboard presets for one-to-one sharing | done |
| [#63](https://github.com/alexfoxtm/TwinDesk/issues/63) | Contract test for `shared/adbmdns.js` | done |
| [#64](https://github.com/alexfoxtm/TwinDesk/issues/64) | Contract test for `shared/adbqr.js` | done |
| [#65](https://github.com/alexfoxtm/TwinDesk/issues/65) | Contract test for `shared/blelan.js` | done |
| [#66](https://github.com/alexfoxtm/TwinDesk/issues/66) | Contract test for `shared/ios-cable.js` | done |
| [#67](https://github.com/alexfoxtm/TwinDesk/issues/67) | Contract test for `shared/iosnet.js` | done |
| [#68](https://github.com/alexfoxtm/TwinDesk/issues/68) | Contract test for `shared/local-net.js` | done |
| [#69](https://github.com/alexfoxtm/TwinDesk/issues/69) | Contract test for `shared/mesh-files-relay.js` | done |
| [#70](https://github.com/alexfoxtm/TwinDesk/issues/70) | Contract test for `shared/otp-type.js` | done |
| [#71](https://github.com/alexfoxtm/TwinDesk/issues/71) | Contract test for `shared/phone-debug.js` | done |
| [#72](https://github.com/alexfoxtm/TwinDesk/issues/72) | Contract test for `shared/reclaim.js` | done |
| [#73](https://github.com/alexfoxtm/TwinDesk/issues/73) | Contract test for `shared/sound-local.js` | done |
| [#74](https://github.com/alexfoxtm/TwinDesk/issues/74) | Contract test for `shared/staged-file.js` | done |
| [#75](https://github.com/alexfoxtm/TwinDesk/issues/75) | Contract test for `shared/turn.js` | done |
| [#76](https://github.com/alexfoxtm/TwinDesk/issues/76) | Contract test for `shared/awake.js` | done |
| [#77](https://github.com/alexfoxtm/TwinDesk/issues/77) | Contract test for `shared/laser.js` | done |
| [#78](https://github.com/alexfoxtm/TwinDesk/issues/78) | Contract test for `shared/blepolicy.js` | done |
| [#79](https://github.com/alexfoxtm/TwinDesk/issues/79) | Contract test for `shared/look-early.js` | done |
| [#80](https://github.com/alexfoxtm/TwinDesk/issues/80) | Contract test for `shared/player-i18n.js` | done |
| [#81](https://github.com/alexfoxtm/TwinDesk/issues/81) | Contract test for `shared/ui-relay.js` | done |

## [3.3.4 (190)](https://github.com/alexfoxtm/TwinDesk/milestone/14)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 190. The product suite on `29b37953` passed with pass=493, fail=0, check_bad=0. [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) landed: an interrupted file on iPhone resumes instead of starting over at byte 0.

| Issue | What | Status |
| --- | --- | --- |
| [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) | iPhone resumes an interrupted file | done |

## [3.3.4 (191)](https://github.com/alexfoxtm/TwinDesk/milestone/15)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 191. The shared suite on `fda9f5f1` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#82](https://github.com/alexfoxtm/TwinDesk/issues/82) corrects the docs that still called [#53](https://github.com/alexfoxtm/TwinDesk/issues/53) the open bug. [#83](https://github.com/alexfoxtm/TwinDesk/issues/83) removes an iPhone partial that is not continued within 24 hours, and a partial left by an earlier run. [#84](https://github.com/alexfoxtm/TwinDesk/issues/84) stops a late `file.resume` from stalling a file the Mac has already restarted. [#90](https://github.com/alexfoxtm/TwinDesk/issues/90) lets Forget drop the phone without a 30 second hold against paired computers. [#91](https://github.com/alexfoxtm/TwinDesk/issues/91) clears the phone's Disconnect alert on Forget. The hosted test workflow runs only when someone starts it.

| Issue | What | Status |
| --- | --- | --- |
| [#82](https://github.com/alexfoxtm/TwinDesk/issues/82) | Release docs stop calling #53 the open bug | done |
| [#83](https://github.com/alexfoxtm/TwinDesk/issues/83) | iPhone removes a cut-off received file that is never continued | done |
| [#84](https://github.com/alexfoxtm/TwinDesk/issues/84) | Mac restarts and then stalls a large resumed file when the phone answers late | done |
| [#90](https://github.com/alexfoxtm/TwinDesk/issues/90) | Forgetting a phone holds the Mac 30 s against paired computers | done |
| [#91](https://github.com/alexfoxtm/TwinDesk/issues/91) | Forget leaves a phone's Disconnect alert on the Mac | done |

## [3.3.4 (192)](https://github.com/alexfoxtm/TwinDesk/milestone/16)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 192. The shared suite on `10391de0` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#95](https://github.com/alexfoxtm/TwinDesk/issues/95) accepts an Android phone's authenticated Mesh ingress when the Mac's link is the outbound socket, and a stale delivery still changes nothing. [#96](https://github.com/alexfoxtm/TwinDesk/issues/96) through [#100](https://github.com/alexfoxtm/TwinDesk/issues/100) update Mac tests that still expected the old socket behavior. No device was installed from this commit.

| Issue | What | Status |
| --- | --- | --- |
| [#95](https://github.com/alexfoxtm/TwinDesk/issues/95) | Multi-device drops an Android phone's messages on its Mesh ingress when the Mac's link is outbound | done |
| [#96](https://github.com/alexfoxtm/TwinDesk/issues/96) | camshare-replaced-socket test slices the Drive callback | done |
| [#97](https://github.com/alexfoxtm/TwinDesk/issues/97) | build-app-stale fixture has no Punjabi locale | done |
| [#98](https://github.com/alexfoxtm/TwinDesk/issues/98) | iPhone mirror test predates the live-socket guard | done |
| [#99](https://github.com/alexfoxtm/TwinDesk/issues/99) | Mesh deck-apps test expects a fallback socket to clear the primary grant | done |
| [#100](https://github.com/alexfoxtm/TwinDesk/issues/100) | kvm-portal-return phone stub has no live socket | done |

## [3.3.4 (193)](https://github.com/alexfoxtm/TwinDesk/milestone/17)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 193. The shared suite on `b97ce5b7` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#108](https://github.com/alexfoxtm/TwinDesk/issues/108) compiles and runs the iPhone interrupted-file fixture. [#109](https://github.com/alexfoxtm/TwinDesk/issues/109) updates the area audit note so the next hunt does not repeat pairing, reconnect, and notifications. No device was installed from this commit.

| Issue | What | Status |
| --- | --- | --- |
| [#108](https://github.com/alexfoxtm/TwinDesk/issues/108) | iPhone files-resume.swift is never compiled | done |
| [#109](https://github.com/alexfoxtm/TwinDesk/issues/109) | AREAS.md still calls pairing the stalest area | done |

## [3.3.4 (194)](https://github.com/alexfoxtm/TwinDesk/milestone/18)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 194. The shared suite on `9779df6f` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#113](https://github.com/alexfoxtm/TwinDesk/issues/113) names the suites the hosted workflow leaves out. [#114](https://github.com/alexfoxtm/TwinDesk/issues/114) files covered rows under Existing coverage. No device was installed from this commit.

| Issue | What | Status |
| --- | --- | --- |
| [#113](https://github.com/alexfoxtm/TwinDesk/issues/113) | docs/tests.md says only two suites stay out of test.yml | done |
| [#114](https://github.com/alexfoxtm/TwinDesk/issues/114) | docs/tests.md files covered rows under Proposed tests | done |

## [3.3.4 (195)](https://github.com/alexfoxtm/TwinDesk/milestone/19)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 195. The shared suite on `685d3f35` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#118](https://github.com/alexfoxtm/TwinDesk/issues/118) stops counting a missing native peer as a pass. [#119](https://github.com/alexfoxtm/TwinDesk/issues/119) stops counting the five Electron window skips as passes. [#120](https://github.com/alexfoxtm/TwinDesk/issues/120) removes Mesh temp folders on exit. [#121](https://github.com/alexfoxtm/TwinDesk/issues/121) runs the three iOS fixtures. [#124](https://github.com/alexfoxtm/TwinDesk/issues/124) stops counting the two missing-Chrome skips as passes. No device was installed from this commit.

| Issue | What | Status |
| --- | --- | --- |
| [#118](https://github.com/alexfoxtm/TwinDesk/issues/118) | Interop tests exit 0 when the Rust peer is missing | done |
| [#119](https://github.com/alexfoxtm/TwinDesk/issues/119) | Five Electron window suites pass under node without asserting | done |
| [#120](https://github.com/alexfoxtm/TwinDesk/issues/120) | Mesh tests leave temp folders behind | done |
| [#121](https://github.com/alexfoxtm/TwinDesk/issues/121) | Three iOS Swift tests have no runner | done |
| [#124](https://github.com/alexfoxtm/TwinDesk/issues/124) | Chrome window suites exit 0 and still run in the shared loop | done |

## [3.3.4 (196)](https://github.com/alexfoxtm/TwinDesk/milestone/20)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 196. The shared suite on `1eef6bc9` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#129](https://github.com/alexfoxtm/TwinDesk/issues/129) skips `shared/test/localsend-android.js` in the shared loop and Gate section; a direct run still exits 0, and `shared/test/localsend.js` still runs. [#130](https://github.com/alexfoxtm/TwinDesk/issues/130) gives the seven Mac helper Swift tests a `// Run:` header that names the sources each test calls. [#131](https://github.com/alexfoxtm/TwinDesk/issues/131) points the three Mesh test headers at `node mac/mesh/test/<file>.js` and `NODE_PATH=mac/node_modules`. No device was installed from this commit.

| Issue | What | Status |
| --- | --- | --- |
| [#129](https://github.com/alexfoxtm/TwinDesk/issues/129) | Hosted CI counts localsend-android.js when it skips | done |
| [#130](https://github.com/alexfoxtm/TwinDesk/issues/130) | Seven Mac helper Swift tests have no Run header | done |
| [#131](https://github.com/alexfoxtm/TwinDesk/issues/131) | Three Mesh tests name a Run path that does not exist | done |

## [3.3.4 (197)](https://github.com/alexfoxtm/TwinDesk/milestone/21)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 197. The shared suite on `4dfed888` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#136](https://github.com/alexfoxtm/TwinDesk/issues/136) makes the extra-key allowlist equal each catalog's extras (zh-TW 4, pt-BR 78, he 67, pa 6), and `shared/test/i18n.js` fails both an unlisted extra and a stale allowlist entry; no language-catalog keys were deleted. [#137](https://github.com/alexfoxtm/TwinDesk/issues/137) gives `portal-edge` and `crossing-modifier` `// Run:` headers and makes `key-flags` run `/tmp/key-flags`. [#138](https://github.com/alexfoxtm/TwinDesk/issues/138) adds `ios/test/run-share-session.py`, which compiles `ShareSession.swift` and the fixture with `swiftc -swift-version 5` and runs it outside hosted CI. No device was installed from this commit.

| Issue | What | Status |
| --- | --- | --- |
| [#136](https://github.com/alexfoxtm/TwinDesk/issues/136) | Sourceless extra-key row claims a cleanup that is not in the tree | done |
| [#137](https://github.com/alexfoxtm/TwinDesk/issues/137) | Two helper tests have no Run header, and key-flags does not run | done |
| [#138](https://github.com/alexfoxtm/TwinDesk/issues/138) | iOS share-session fixture has no runner | done |

## [3.3.4 (198)](https://github.com/alexfoxtm/TwinDesk/milestone/22)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 198. The shared suite on `3eb918d8` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#143](https://github.com/alexfoxtm/TwinDesk/issues/143) names AboutVersionTest, FileResumeTest, and ViewerInputTest in the Android TV test list in `docs/tests.md`; the coverage row was already correct, and there was no Gradle run or workflow edit. No device was installed from this commit.

| Issue | What | Status |
| --- | --- | --- |
| [#143](https://github.com/alexfoxtm/TwinDesk/issues/143) | Android TV test list omits FileResumeTest | done |

## [3.3.4 (199)](https://github.com/alexfoxtm/TwinDesk/milestone/23)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 199. The shared suite on `ccaf0765` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. [#146](https://github.com/alexfoxtm/TwinDesk/issues/146) passes the picture and status line as children of the Camera page's container, and both Mac windows load that page. [#147](https://github.com/alexfoxtm/TwinDesk/issues/147) keeps the `electron` stub for the whole process, so `node mac/test/wake-watch.js` exits 0 without Electron and without `NODE_PATH`; `mirror-toolbar-electron.js` still needs Electron, and the macOS job still skips `wake-watch.js` with no workflow run list change. No device was installed from this commit.

| Issue | What | Status |
| --- | --- | --- |
| [#146](https://github.com/alexfoxtm/TwinDesk/issues/146) | Mac Camera page drops its picture and status line | done |
| [#147](https://github.com/alexfoxtm/TwinDesk/issues/147) | wake-watch fails under the command its header names | done |

## [3.3.4 (200)](https://github.com/alexfoxtm/TwinDesk/milestone/24)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 200. The shared suite on `68ef2205` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`). That count includes direct runs of files the hosted loop skips, because those files still exit 0. It does not include an Electron run of kinds-mac-window.js. `shared/test/mic-socket.test.js` resolves `electron` from a stub outside the checkout and replaces that module before load. #151 refuses an unreadable phone answer before install. #152 names node --test for the seven headers and leaves the headers and the workflow skip list unchanged. No device was installed from this commit.

## [3.3.4 (201)](https://github.com/alexfoxtm/TwinDesk/milestone/25)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 201. The shared suite on `d1802223` passed on Node 22.24.0 (`pass=477`, `fail=0`, `check_bad=0`) with no `NODE_PATH`. That count includes direct runs of files the hosted loop skips, because those files still exit 0. It does not include an Electron run of kinds-mac-window.js. mic-socket no longer resolves electron from a stub outside the checkout. #156 ends a Mesh hello forgotten during the fast-files wait. #157 makes mic-socket pass under plain node. #158 names the two ui-multi.js files that exist. No device was installed from this commit.

## [3.3.4 (202)](https://github.com/alexfoxtm/TwinDesk/milestone/26)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 202. The shared suite on `34a90a7b` passed on Node 22.24.0 (`pass=479`, `fail=0`, `check_bad=0`) with no `NODE_PATH`. That count includes direct runs of files the hosted loop skips, because those files still exit 0. It does not include an Electron run of kinds-mac-window.js. The two files added since 477 are `shared/test/i18n-duplicate-keys.js` and `shared/test/call-audio-respawn.js`. #163 points twindesk-mcp at the fork Local API profile. #164 names the fork privacy folders. #165 keeps the translated Show fewer strings. #166 restarts macshare-calls after an unexpected exit. No device was installed from this commit.

## [3.3.4 (203)](https://github.com/alexfoxtm/TwinDesk/milestone/27)

Bug fixes and stability only. No new features. The marketing version stays 3.3.4. Fork build 203. The shared suite (`shared/test/*.js` except `movebench.js`) on `a75a7ec2` passed on Node 22.24.0 with `NODE_PATH` set to the checkout's `mac/node_modules` (`pass=479`, `fail=0`, `check_bad=0`). That count includes direct runs of files the hosted loop skips, because those files still exit 0. It does not include an Electron run of kinds-mac-window.js. The Duo and Galaxy checks are outside that loop, so 479 is the same count as build 202. #172 survives a missing passwd entry in the Terminal view and in ssh.info. #174 chooses the iOS layout by size class, not idiom. #175 lets the system place the tab bar. #176 reads one orientation mask from the window size. #177 measures the window instead of `UIScreen.main`. #178 clears the fold by its reserved frame instead of manual padding. #179 fits or fills media from the shape, on a designed backdrop. #180 insets each safe-area side on its own. #181 sizes the Mirror guide from the window. #183 lets sheets place themselves instead of framing them into one hinge pane. #185 names the Android window size class and uses it for the shell. #186 applies orientation holds only on the cover screen. #187 settles a fold pose without moving the streams. #188 shows the app's backdrop in the letterbox bands. #189 pads every inset side on full-screen pictures.

Known issues: the iPhone Duo unfolded vertical pose and one pushed page were not confirmed. The Galaxy poses were not run: unfolding with the Deck, the gamepad, and a non-Mac viewer, then folding back; a person's rotation lock on the inner screen; the taskbar leaving no gap under the viewer or the Dock; the fold settle over the stream. No device was installed from commit `a75a7ec2`. After the prerelease, the same build is installed on iPhone Duo, iPad, and Galaxy.

## [3.3.4 (204)](https://github.com/alexfoxtm/TwinDesk/milestone/28)

Stability. Bug fixes only. No new features. The marketing version stays 3.3.4. The redesign trackers [#225](https://github.com/alexfoxtm/TwinDesk/issues/225) and [#226](https://github.com/alexfoxtm/TwinDesk/issues/226), and the device-guidance tracker [#184](https://github.com/alexfoxtm/TwinDesk/issues/184), stay open. On 2026-12-24 Aleksandr approved closing 18 issues without the device proof their label asks for, among them the tracker [#173](https://github.com/alexfoxtm/TwinDesk/issues/173). The latest published build is [`v3.3.4-212`](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-212).

| Issue | What | Status |
| --- | --- | --- |
| [#173](https://github.com/alexfoxtm/TwinDesk/issues/173) | iPhone Duo and iPad Apple guidance | closed, no device proof |
| [#184](https://github.com/alexfoxtm/TwinDesk/issues/184) | Galaxy Z Fold Android/Samsung guidance | open tracker |
| [#194](https://github.com/alexfoxtm/TwinDesk/issues/194) | Android update check offered no build after 172 | done |
| [#195](https://github.com/alexfoxtm/TwinDesk/issues/195) | iOS update check offered no build after 172 | done |
| [#196](https://github.com/alexfoxtm/TwinDesk/issues/196) | A bad update tag from a paired computer could crash iOS 16 | done |
| [#197](https://github.com/alexfoxtm/TwinDesk/issues/197) | Android saved a peer port outside 1...65535 | done |
| [#198](https://github.com/alexfoxtm/TwinDesk/issues/198) | A failed Android receive left a hidden Downloads row | done |
| [#199](https://github.com/alexfoxtm/TwinDesk/issues/199) | twindesk-mcp quit on a null stdin line | done |
| [#200](https://github.com/alexfoxtm/TwinDesk/issues/200) | web-usbc passed when the web hub failed to load | done |
| [#207](https://github.com/alexfoxtm/TwinDesk/issues/207) | iPad Remote gamepad description lines were truncated | done |
| [#209](https://github.com/alexfoxtm/TwinDesk/issues/209) | iOS AirPlay button was white on a light card | done |
| [#210](https://github.com/alexfoxtm/TwinDesk/issues/210) | iOS Activity switch card padding and switch inset | done |
| [#211](https://github.com/alexfoxtm/TwinDesk/issues/211) | Web download card pointed Android at releases/latest | done |
| [#216](https://github.com/alexfoxtm/TwinDesk/issues/216) | iOS Connect with phones switch disagreed with its detail | done |
| [#218](https://github.com/alexfoxtm/TwinDesk/issues/218) | iPad Clipboard never went two columns | done |
| [#220](https://github.com/alexfoxtm/TwinDesk/issues/220) | Mac updater Download and Install did nothing | needs device proof |
| [#222](https://github.com/alexfoxtm/TwinDesk/issues/222) | iPad Clipboard History overlapped Send on a wide window | done |
| [#225](https://github.com/alexfoxtm/TwinDesk/issues/225) | Mac redesign to the Human Interface Guidelines | open tracker |
| [#226](https://github.com/alexfoxtm/TwinDesk/issues/226) | Android redesign to Material 3 and One UI | open tracker |
| [#227](https://github.com/alexfoxtm/TwinDesk/issues/227) | Android Material 3 theme and type tokens | needs device proof |
| [#228](https://github.com/alexfoxtm/TwinDesk/issues/228) | Android Material 3 cards and switches | done |
| [#229](https://github.com/alexfoxtm/TwinDesk/issues/229) | Android Material 3 navigation shell | closed, no device proof |
| [#230](https://github.com/alexfoxtm/TwinDesk/issues/230) | Android Overview Material 3 slider and actions | done |
| [#231](https://github.com/alexfoxtm/TwinDesk/issues/231) | Android Connection Material 3 rows and rationale | done |
| [#232](https://github.com/alexfoxtm/TwinDesk/issues/232) | Android Screen, Mouse, Keyboard and Remote | done |
| [#233](https://github.com/alexfoxtm/TwinDesk/issues/233) | Android share pages | done |
| [#234](https://github.com/alexfoxtm/TwinDesk/issues/234) | Android About and settings search | closed, no device proof |
| [#235](https://github.com/alexfoxtm/TwinDesk/issues/235) | Android viewer fold postures stay on the hinge | closed, no device proof |
| [#236](https://github.com/alexfoxtm/TwinDesk/issues/236) | Mac window and sidebar follow the HIG | needs device proof |
| [#237](https://github.com/alexfoxtm/TwinDesk/issues/237) | Mac app menus and keyboard shortcuts | done |
| [#238](https://github.com/alexfoxtm/TwinDesk/issues/238) | Mac Settings opens with Command-comma | needs device proof |
| [#239](https://github.com/alexfoxtm/TwinDesk/issues/239) | Mac devices and Connection | closed, no device proof |
| [#240](https://github.com/alexfoxtm/TwinDesk/issues/240) | Mac Clipboard and history | closed, no device proof |
| [#241](https://github.com/alexfoxtm/TwinDesk/issues/241) | Mac Files pages | closed, no device proof |
| [#242](https://github.com/alexfoxtm/TwinDesk/issues/242) | Mac alerts and inline errors | closed, no device proof |
| [#243](https://github.com/alexfoxtm/TwinDesk/issues/243) | Mac About and the updater, after the updater fix | closed, not done; what is left is in #225 |
| [#259](https://github.com/alexfoxtm/TwinDesk/issues/259) | Android #232 string translation (android-i18n) | done |
| [#260](https://github.com/alexfoxtm/TwinDesk/issues/260) | Mac empty Size cell has no name (mac-window-a11y) | done |
| [#261](https://github.com/alexfoxtm/TwinDesk/issues/261) | android-relay-routes read only 900 chars of setupIpc | done |
| [#262](https://github.com/alexfoxtm/TwinDesk/issues/262) | Android search generator and About test (search.js, about-fork-link) | done |
| [#263](https://github.com/alexfoxtm/TwinDesk/issues/263) | Mac sidebar has no New pills | closed, no device proof |
| [#264](https://github.com/alexfoxtm/TwinDesk/issues/264) | Mac feature pages master switch and layout | closed, no device proof |
| [#265](https://github.com/alexfoxtm/TwinDesk/issues/265) | Mac one accent, no hard-coded blue | needs device proof |
| [#266](https://github.com/alexfoxtm/TwinDesk/issues/266) | Mac File Shelf utility panel | closed, no device proof |
| [#267](https://github.com/alexfoxtm/TwinDesk/issues/267) | Mac view window toolbar names the device | done, needs device proof |
| [#268](https://github.com/alexfoxtm/TwinDesk/issues/268) | Android General 48 dp and labels | closed, no device proof |
| [#269](https://github.com/alexfoxtm/TwinDesk/issues/269) | Android Deck 48 dp, M3 chips and labels | closed, no device proof |
| [#270](https://github.com/alexfoxtm/TwinDesk/issues/270) | Android mic rationale and share/voice-note dialogs | needs device proof |
| [#271](https://github.com/alexfoxtm/TwinDesk/issues/271) | Android phone and media pages in Material 3 | closed, no device proof |
| [#272](https://github.com/alexfoxtm/TwinDesk/issues/272) | Android Snackbars instead of Toasts | needs device proof |
| [#273](https://github.com/alexfoxtm/TwinDesk/issues/273) | Android fold keeps typed text and open sections | closed, no device proof |
| [#276](https://github.com/alexfoxtm/TwinDesk/issues/276) | Android system light still showed the dark palette | done, needs device proof |
| [#288](https://github.com/alexfoxtm/TwinDesk/issues/288) | a11y-transport-labels misses the Deck TapTarget label | done |
| [#289](https://github.com/alexfoxtm/TwinDesk/issues/289) | Docs: the 204 section and the measured suite status | done |
| [#290](https://github.com/alexfoxtm/TwinDesk/issues/290) | Android page and group titles as TalkBack headings | closed, no device proof |
| [#291](https://github.com/alexfoxtm/TwinDesk/issues/291) | Android predictive back in search and clipboard history | closed, no device proof |
| [#292](https://github.com/alexfoxtm/TwinDesk/issues/292) | Mac one visible focus ring | needs device proof |
| [#293](https://github.com/alexfoxtm/TwinDesk/issues/293) | Redesign owner decisions: Glass, swatches, font, intro cards | needs-human |
| [#304](https://github.com/alexfoxtm/TwinDesk/issues/304) | Allow cancelling an active TwinDesk Web upload | done (no milestone) |
| [#305](https://github.com/alexfoxtm/TwinDesk/issues/305) | Show where call audio is playing in TwinDesk for Mac | done (no milestone) |

`v3.3.4-212` shipped [#220](https://github.com/alexfoxtm/TwinDesk/issues/220), [#227](https://github.com/alexfoxtm/TwinDesk/issues/227) through [#229](https://github.com/alexfoxtm/TwinDesk/issues/229), [#232](https://github.com/alexfoxtm/TwinDesk/issues/232), [#236](https://github.com/alexfoxtm/TwinDesk/issues/236) through [#240](https://github.com/alexfoxtm/TwinDesk/issues/240), and [#242](https://github.com/alexfoxtm/TwinDesk/issues/242). [#230](https://github.com/alexfoxtm/TwinDesk/issues/230), [#233](https://github.com/alexfoxtm/TwinDesk/issues/233), [#234](https://github.com/alexfoxtm/TwinDesk/issues/234), and [#241](https://github.com/alexfoxtm/TwinDesk/issues/241) were not in it; #230 and #233 landed after that cut, and #234 waits for device proof.

The shared suite on `8eab91c3` passes on Node 22.24.0 with `NODE_PATH` set to a checkout's `mac/node_modules`: `pass=489`, `fail=0` over `shared/test/*.js` except `movebench.js`. `shared/test/a11y-transport-labels.js` ([#288](https://github.com/alexfoxtm/TwinDesk/issues/288)) passes.

## [3.3.4 (225)](https://github.com/alexfoxtm/TwinDesk/milestone/29)

Stability. The marketing version stays 3.3.4. Fork build 225, Android versionCode 100225. Cut from the commit after `7a9c7141`, which is `main` with [PR #330](https://github.com/alexfoxtm/TwinDesk/pull/330) and the #325 fix. It is the first published build since [`v3.3.4-212`](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-212).

| Issue | What | Status |
| --- | --- | --- |
| [#320](https://github.com/alexfoxtm/TwinDesk/issues/320) | Drive read a missing or partly seen folder as deletions | done |
| [#321](https://github.com/alexfoxtm/TwinDesk/issues/321) | Android folder upload overwrote and deleted nested files | needs device proof |
| [#325](https://github.com/alexfoxtm/TwinDesk/issues/325) | Android upload cleanup could delete another file at its path | done |
| [#326](https://github.com/alexfoxtm/TwinDesk/issues/326) | Android clipboard offer could leave the clipboard cache | needs a live clipboard check |
| [#220](https://github.com/alexfoxtm/TwinDesk/issues/220) | Mac updater Download and Install now | needs device proof; this release makes it possible |
| [#230](https://github.com/alexfoxtm/TwinDesk/issues/230), [#231](https://github.com/alexfoxtm/TwinDesk/issues/231), [#233](https://github.com/alexfoxtm/TwinDesk/issues/233) | Android Overview, Connection with permission explanation, share pages | done |
| [#234](https://github.com/alexfoxtm/TwinDesk/issues/234), [#268](https://github.com/alexfoxtm/TwinDesk/issues/268), [#269](https://github.com/alexfoxtm/TwinDesk/issues/269), [#271](https://github.com/alexfoxtm/TwinDesk/issues/271), [#273](https://github.com/alexfoxtm/TwinDesk/issues/273), [#276](https://github.com/alexfoxtm/TwinDesk/issues/276), [#290](https://github.com/alexfoxtm/TwinDesk/issues/290), [#291](https://github.com/alexfoxtm/TwinDesk/issues/291) | Android About, General, Deck, phone and media pages, fold, window bars, headings, back preview | closed, no device proof |
| [#241](https://github.com/alexfoxtm/TwinDesk/issues/241), [#263](https://github.com/alexfoxtm/TwinDesk/issues/263), [#264](https://github.com/alexfoxtm/TwinDesk/issues/264), [#266](https://github.com/alexfoxtm/TwinDesk/issues/266), [#267](https://github.com/alexfoxtm/TwinDesk/issues/267) | Mac Files, sidebar, feature pages, File Shelf, view windows | closed, no device proof |
| [#259](https://github.com/alexfoxtm/TwinDesk/issues/259), [#260](https://github.com/alexfoxtm/TwinDesk/issues/260), [#304](https://github.com/alexfoxtm/TwinDesk/issues/304), [#305](https://github.com/alexfoxtm/TwinDesk/issues/305) | Android translation, Mac Size cell, web upload cancel, call sound location | done |
| [#236](https://github.com/alexfoxtm/TwinDesk/issues/236), [#238](https://github.com/alexfoxtm/TwinDesk/issues/238), [#265](https://github.com/alexfoxtm/TwinDesk/issues/265), [#292](https://github.com/alexfoxtm/TwinDesk/issues/292) | Mac window and sidebar, Settings, accent, focus ring | needs device proof |
| [#227](https://github.com/alexfoxtm/TwinDesk/issues/227) | Android Material 3 theme and type, shipped in 212 | needs device proof |
| [#270](https://github.com/alexfoxtm/TwinDesk/issues/270), [#272](https://github.com/alexfoxtm/TwinDesk/issues/272) | Android microphone explanation, Snackbars | needs device proof |

Without an issue: PR #330 fixes Forget, Connect and Take over, Multi-device switches, app windows, sound, the phone's mounted storage, folder sync, phone-to-phone and Android TV. [PR #309](https://github.com/alexfoxtm/TwinDesk/pull/309) and `70d26805` stop TwinDesk Network from registering another Tailscale node. `ios/` has no change except the build number.

Tests: the local check in release mode ran on the release commit. Its result and counts are in the [release notes](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-225). [#327](https://github.com/alexfoxtm/TwinDesk/issues/327) skips one Android test by default.

Known issues: Connect and Take over between two Macs, Forget during a transfer, and Android sound and file transfers were not checked on a device. A disk mounted inside the Drive folder that drops to an empty folder still reads as deletions. An offline sign-out leaves the node in the Tailscale account. The signature is Apple Development, not Developer ID. Internal build 224, the same code, was installed on the Mac and the Galaxy on 2026-12-24 and both started and reconnected.

The trackers [#184](https://github.com/alexfoxtm/TwinDesk/issues/184), [#225](https://github.com/alexfoxtm/TwinDesk/issues/225) and [#226](https://github.com/alexfoxtm/TwinDesk/issues/226), and the owner decision [#293](https://github.com/alexfoxtm/TwinDesk/issues/293), stay open.

## [3.3.4 (228)](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-228)

Security hardening, concurrency fixes, HIG/Material 3 polish, cross-platform performance (`10WH`) wins, dead-code hygiene, and build/CI speedups. Marketing version stays 3.3.4; fork build 228; Android `versionCode` 100228. First published prerelease since [`v3.3.4-225`](https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-225) (internal builds 226 and 227 were local-only).

Includes PRs #333 through #413:
- **Updater & HIG/Material 3 polish:** [#220](https://github.com/alexfoxtm/TwinDesk/issues/220) (#340, #368), [#227](https://github.com/alexfoxtm/TwinDesk/issues/227) / [#226](https://github.com/alexfoxtm/TwinDesk/issues/226) (#336, #342, #361, #367), [#265](https://github.com/alexfoxtm/TwinDesk/issues/265) (#337, #372), [#292](https://github.com/alexfoxtm/TwinDesk/issues/292) (#341, #371), [#335](https://github.com/alexfoxtm/TwinDesk/issues/335) (#338, #361), and [#327](https://github.com/alexfoxtm/TwinDesk/issues/327) (#339).
- **Cross-platform security & concurrency hardening:** iOS deep-link confirmation & `pair.ok` identity (#354), iOS USB loopback guard (#344), iOS `Files.adopt`/`FileHandle` (#345), iOS `Peer.swift` (#347), iOS `Hub.swift`/`Drop.swift` (#366), Android `Peer.kt` (#348, #364, #400), Android embedded QR confirmation (#349), Android `Dav.kt` (#357), Android `FsBrowse.kt` (#369), Android `Drop.kt` (#370), Android TV `Files.kt` (#353) & `Phones.kt` (#355), Shared `WebHub` (#350, #360), `rezume.js`/`rzlive.js` (#356, #360), `foldershare.js` (#363), `drive-link.js`/`ios-ddi.js` (#362), `tetherrelay.js` (#352), Mesh IPv6 & file-resume (#346, #358), `mac-helper` `Deck`/`iosusb` (#343, #359), and Google Messages attachments (#351).
- **Cross-platform `10WH` performance wins:** Mac/Shared/Native (#375, #376, #377, #379, #382, #383, #390, #391, #392, #396, #397, #401, #403, #406), TwinDesk Web (#407), iOS (#408, #412), and Android/Android TV (#402, #404, #405, #409, #411, #413).
- **Hygiene, CI & tooling:** dead-code and duplicate-test cleanups (#365, #380, #385, #386, #387, #393, #394, #410), headless Chrome `--use-mock-keychain` (#388), and `local-check.py`/build/CI speedups (#373, #374, #378, #381, #384, #389, #395, #398, #399).

Known issues: owner aesthetic decisions ([#293](https://github.com/alexfoxtm/TwinDesk/issues/293)) remain open; Mac signing uses Apple Development rather than Developer ID. Trackers [#184](https://github.com/alexfoxtm/TwinDesk/issues/184), [#225](https://github.com/alexfoxtm/TwinDesk/issues/225), and [#226](https://github.com/alexfoxtm/TwinDesk/issues/226) stay open until child device proofs complete.
