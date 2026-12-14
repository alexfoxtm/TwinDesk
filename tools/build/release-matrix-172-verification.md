# Release-matrix 172 record: verification against its recorded commit 85945786

- Date: 2026-12-14
- Verified commit: `85945786b93e8fe498da81830fc4fd22c072b0b0` (`2612912e` plus
  `build: bump fork build counter to 172`), the commit the shipped record names
- Record under test: `tools/build/release-matrix-172.record` from branch
  `t3-record-ipa` (head `7ff08613`), the shipped-IPA record (blob `ec2a849d`)
- Validator: `tools/build/release-matrix.sh`, blob `3df362f4` (the hardened head
  `23350a9f`; the same blob at `7ff08613`, `eef91d92` and `6ca88946`)
- Fixtures: `tools/build/release-matrix.test.sh`, blob `22133663` (same at every
  commit named here)

## M14 candidate check (first)

`git diff --stat eef91d92 6ca88946` changes only documentation:

```
 docs/tests.md |  2 +-
 receipt.md    | 26 ++++++++++++++++++++++++++
 2 files changed, 27 insertions(+), 1 deletion(-)
```

No code, validator, fixture or version source changes between candidate 13 and
candidate 14, so M14 cannot change this round's result.

## Version inputs (read from 85945786)

| Source | Value |
|---|---|
| `ios/ForkBuild.xcconfig` | `CURRENT_PROJECT_VERSION = 172` |
| `ios/project.yml` | `MARKETING_VERSION: "3.3.4"` |
| `mac/package.json` | `"version": "3.3.4"` |
| `android{,-tv}/app/build.gradle.kts` | `versionCode = 100_000 + forkBuild`, `versionName = "3.3.4"` |

## Artifacts view

`~/orca/tmp/t3-record-final-3-verify/artifacts` is the staged set:

- `mac/dist`, `android/dist`, `android-tv/dist` -> the route dists under
  `~/Projects/mj/bobo-audio/twindesk-build`
- `ios/dist` -> `~/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer`,
  whose `TwinDesk.ipa` is the delivered copy `2f2885c0`

The record is kept out of tree at
`~/orca/tmp/t3-record-final-3-verify/release-matrix-172.record`, extracted from
`7ff08613` unchanged.

## Validator (exit 0)

```
$ bash tools/build/release-matrix.sh 85945786b93e8fe498da81830fc4fd22c072b0b0 \
    ~/orca/tmp/t3-record-final-3-verify/release-matrix-172.record \
    --artifacts ~/orca/tmp/t3-record-final-3-verify/artifacts
release matrix OK: 3.3.4 at 85945786b93e8fe498da81830fc4fd22c072b0b0
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 cdhash:cd4a9ac5bfb15315f210b1b1210adf30559b06d1
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:ca24e051fff1f42e4ba782e167a160c999e0ef1bc416299038a092471bc2b51e
  ios        ios        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:2f2885c08c132435b25fdd8c46621a658a44da1c0210d63f20a7065295237809
  android    android    build 100172 android-debug                          sha256:6906729be8b1932d65db7736379562af4ad5df9c75c02f72b34ec77278da2340
  android    android    build 100172 android-debug                          sha256:4cd4b152599f097e80e7d07bee41538ad4f41723cf85131732fea8b10e57f5cf
  android-tv android-tv build 100172 android-debug                          sha256:9718db98c9e94c2365a889f586bef9939dfcc73d48b5fdcc9ee11bc041fb4214
```

Log: `~/orca/tmp/t3-record-final-3-verify/validator.log`

## Fixtures (exit 0)

`bash tools/build/release-matrix.test.sh` passed all 16 cases and printed
`release matrix fixtures passed` (accepts and refusals unchanged from the
hardening round in `receipt.md`).

Log: `~/orca/tmp/t3-record-final-3-verify/fixtures.log`

## Worktree base

The worktree is `23350a9f`, the hardened validator head, as the brief named. Its
own `ForkBuild` is 168, but the validator reads every version source from the
commit argument (`git show 85945786:...`), not the worktree, and the validator
and fixture blobs are identical at both commits.

## Result

ALL-GREEN at `85945786`: validator exit 0, fixtures exit 0, no mismatched row.

Gaps: the delivered IPA is unsigned and the x64 DMG is not staged; both are
already noted in the record and the `t3-record-ipa` receipt. The route
`ios/dist/TwinDesk.ipa` was rebuilt earlier and now hashes to `2f2885c0` too;
the view still takes the IPA from the userData copy, as the brief specifies.
