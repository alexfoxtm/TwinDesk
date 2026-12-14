# Release-matrix 172 record: verification against pushed main

- Date: 2026-12-14
- Verified against: `eef91d92d961e5243e48e1da868abafb91c79afe` (pushed main)
- Record under test: `tools/build/release-matrix-172.record` from branch
  `t3-record-ipa` (head `7ff08613`), the shipped-IPA record
- Validator: `tools/build/release-matrix.sh` (blob `3df362f4`, identical at
  `23350a9f` and at `eef91d92`)

## Version inputs (pushed main, read from the commit)

| Source | Value |
|---|---|
| `ios/ForkBuild.xcconfig` | `CURRENT_PROJECT_VERSION = 172` |
| `ios/project.yml` | `MARKETING_VERSION: "3.3.4"` |
| `mac/package.json` | `"version": "3.3.4"` |
| `android{,-tv}/app/build.gradle.kts` | `versionName = "3.3.4"` |

## Record pointer

The only edit to the shipped record is its commit line:

```
- commit 85945786b93e8fe498da81830fc4fd22c072b0b0
+ commit eef91d92d961e5243e48e1da868abafb91c79afe
```

Every digest and every other field is unchanged. No digest was re-derived or
invented. The updated draft stays out of tree at
`~/orca/tmp/t3-record-final-2-record.draft`. As shipped, the record refuses on
pushed main, as designed:
`release-matrix: record is for 85945786b93e8fe498da81830fc4fd22c072b0b0, not eef91d92d961e5243e48e1da868abafb91c79afe`.

## Artifacts view

`~/orca/tmp/t3-record-final-2-artifacts` is the real staged set:

- `mac/dist`, `android/dist`, `android-tv/dist` -> the route dists under
  `~/Projects/mj/bobo-audio/twindesk-build`
- `ios/dist` -> `~/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer`,
  whose `TwinDesk.ipa` is the delivered copy `2f2885c0`

## Validator (exit 0)

```
$ bash tools/build/release-matrix.sh eef91d92d961e5243e48e1da868abafb91c79afe \
    ~/orca/tmp/t3-record-final-2-record.draft \
    --artifacts ~/orca/tmp/t3-record-final-2-artifacts
release matrix OK: 3.3.4 at eef91d92d961e5243e48e1da868abafb91c79afe
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 cdhash:cd4a9ac5bfb15315f210b1b1210adf30559b06d1
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:ca24e051fff1f42e4ba782e167a160c999e0ef1bc416299038a092471bc2b51e
  ios        ios        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:2f2885c08c132435b25fdd8c46621a658a44da1c0210d63f20a7065295237809
  android    android    build 100172 android-debug                          sha256:6906729be8b1932d65db7736379562af4ad5df9c75c02f72b34ec77278da2340
  android    android    build 100172 android-debug                          sha256:4cd4b152599f097e80e7d07bee41538ad4f41723cf85131732fea8b10e57f5cf
  android-tv android-tv build 100172 android-debug                          sha256:9718db98c9e94c2365a889f586bef9939dfcc73d48b5fdcc9ee11bc041fb4214
```

Log: `~/orca/tmp/t3-record-final-2-validate.log`

## Fixtures (exit 0)

```
$ bash tools/build/release-matrix.test.sh
...
release matrix fixtures passed
```

Log: `~/orca/tmp/t3-record-final-2-fixtures.log`

## Worktree base

The worktree is `23350a9f`, the hardened validator head, as the brief named. Its
own `ForkBuild` is 168, but the validator reads every version source from the
commit argument (`git show eef91d92:...`), not the worktree, and the validator
and fixture blobs are identical at both commits. The validated commit is pushed
main `eef91d92`, where `ForkBuild` is 172.

## Result

ALL-GREEN at pushed main: validator exit 0, fixtures exit 0, no mismatched row.

Gaps: the delivered IPA is unsigned and the x64 DMG is not staged; both are
already noted in the record and the `t3-record-ipa` receipt. The route
`ios/dist/TwinDesk.ipa` was rebuilt at 13:04 and now hashes to `2f2885c0` too;
the view still takes the IPA from the userData copy, as the brief specifies.
