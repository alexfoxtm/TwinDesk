# Releases

GitHub milestones and issues on [alexfoxtm/TwinDesk](https://github.com/alexfoxtm/TwinDesk) are the source of truth. This file is a summary. The milestone description is the goal. Each issue has the acceptance criteria, the owner lane, and the status label.

Marketing version stays 3.3.4. The version number is the fork build in `ios/ForkBuild.xcconfig`. A version ships when its issues are done and the shared suite on that commit is green (`fail=0` and `check_bad=0`). Then tag `v3.3.4-<build>`, publish the prerelease, and close the milestone with the release linked. A critical fix may ship as the next build with only that fix. Writers take items only from the current milestone. A landing commit on fork main includes `Fixes #N`.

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

[#2](https://github.com/alexfoxtm/TwinDesk/issues/2) through [#6](https://github.com/alexfoxtm/TwinDesk/issues/6) are closed. They landed on this branch and are not on fork main yet. The milestone stays open until [#7](https://github.com/alexfoxtm/TwinDesk/issues/7) ships.

## [3.3.4 (178)](https://github.com/alexfoxtm/TwinDesk/milestone/2)

The replaced-socket listeners that missed 177 ignore a carried socket that is not the live one. This becomes current only after 177 is published.

| Issue | Lane | Status |
| --- | --- | --- |
| [#8](https://github.com/alexfoxtm/TwinDesk/issues/8) | td-836 layout sync | in review, `409b6cd2` |
| [#9](https://github.com/alexfoxtm/TwinDesk/issues/9) | td-837 terminal nicknames | in review, `b6ba1792` |
| [#10](https://github.com/alexfoxtm/TwinDesk/issues/10) | td-839 silence | in review, `9b068a92` |
| [#11](https://github.com/alexfoxtm/TwinDesk/issues/11) | td-840 iOS signing messages | in review, `cbca5c2c` |
| [#12](https://github.com/alexfoxtm/TwinDesk/issues/12) | td-841 chat pictures | in review, `0ae68437` |
| [#13](https://github.com/alexfoxtm/TwinDesk/issues/13) | td-842 per-phone dispatch | in review, `9ad6ff7f` |
| [#14](https://github.com/alexfoxtm/TwinDesk/issues/14) | td-843 ReZume link | in review, `31054197` |
| [#15](https://github.com/alexfoxtm/TwinDesk/issues/15) | td-844 mesh input | in progress |
| [#16](https://github.com/alexfoxtm/TwinDesk/issues/16) | td-845 mesh terminal keys | in progress |
| [#17](https://github.com/alexfoxtm/TwinDesk/issues/17) | td-846 mesh wake info | in progress |
| [#18](https://github.com/alexfoxtm/TwinDesk/issues/18) | td-847 unlock link | in progress |
| [#19](https://github.com/alexfoxtm/TwinDesk/issues/19) | td-848 mesh clipboard request | in progress |
| [#20](https://github.com/alexfoxtm/TwinDesk/issues/20) | td-849 mesh desktop list | in progress |
| [#21](https://github.com/alexfoxtm/TwinDesk/issues/21) | td-850 Android phone bridge | in progress |
| [#22](https://github.com/alexfoxtm/TwinDesk/issues/22) | td-851 microphone sync | in progress |

Lanes 844–851 were already writing when these issues were opened. Their landing commits include `Fixes` and the issue number. No other 178 lane is started.

## Not opened

Build 179, the mesh listeners still registered in `mac/mesh/main.js`, has no milestone yet. The photo hub, Keychain, the updater, and the other held items have no issues yet.
