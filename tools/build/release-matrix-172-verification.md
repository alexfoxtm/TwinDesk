# Release-matrix 172 record: re-verification against pushed main

- Date: 2026-12-14
- Verified against: `8ce203a7bcfbf707cfbe0326aa94cd07e32cad99` (pushed main)
- Record under test: `tools/build/release-matrix-172.record` from branch `t3-record-ipa`
  (head `7ff08613`), the shipped-IPA record
- Validator: `tools/build/release-matrix.sh` at `8ce203a7`

## Version inputs (pushed main, read in this worktree)

| Source | Value |
|---|---|
| `ios/ForkBuild.xcconfig` | `CURRENT_PROJECT_VERSION = 172` |
| `ios/project.yml` | `MARKETING_VERSION: "3.3.4"` |
| `mac/package.json` | `"version": "3.3.4"` |

## Worktree base

The brief named `23350a9f` as the hardened validator head. That commit is release-168
lineage: its `ios/ForkBuild.xcconfig` is 168, so the brief's own precondition (172 /
3.3.4 in the worktree) cannot hold there. Pushed main `8ce203a7` carries the same
hardened `release-matrix.sh` and `release-matrix.test.sh` (the endpoint diff for both is
empty) plus the later merge `532c9146` that hardened the draft gate, so this branch was
based on `8ce203a7` to meet the precondition and to validate the record on the commit it
will name. `23350a9f` is untouched on `t3-matrix-harden`.

## Record pointer

The only edit to the draft record is its commit line:

```
- commit 85945786b93e8fe498da81830fc4fd22c072b0b0
+ commit 8ce203a7bcfbf707cfbe0326aa94cd07e32cad99
```

Every digest and every other field is unchanged. No digest was re-derived or invented.
The updated draft stays out of tree (drafts are not committed) at
`~/orca/tmp/t3-record-revalidate-release-matrix-172.record`.

## Artifacts view

`~/orca/tmp/t3-record-revalidate-artifacts` is the real staged set:

- `mac/dist`, `android/dist`, `android-tv/dist` -> the route dists under
  `~/Projects/mj/bobo-audio/twindesk-build`
- `ios/dist` -> `~/Library/Application Support/io.github.alexfoxtm.twindesk/ios-developer`,
  whose `TwinDesk.ipa` is the delivered copy `2f2885c0`

## Validator (exit 0)

```
$ bash tools/build/release-matrix.sh 8ce203a7bcfbf707cfbe0326aa94cd07e32cad99 \
    ~/orca/tmp/t3-record-revalidate-release-matrix-172.record \
    --artifacts ~/orca/tmp/t3-record-revalidate-artifacts
release matrix OK: 3.3.4 at 8ce203a7bcfbf707cfbe0326aa94cd07e32cad99
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 cdhash:cd4a9ac5bfb15315f210b1b1210adf30559b06d1
  mac        mac        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:ca24e051fff1f42e4ba782e167a160c999e0ef1bc416299038a092471bc2b51e
  ios        ios        build 172    apple-development:86RNYWFF97:5H4D7574Z4 sha256:2f2885c08c132435b25fdd8c46621a658a44da1c0210d63f20a7065295237809
  android    android    build 100172 android-debug                          sha256:6906729be8b1932d65db7736379562af4ad5df9c75c02f72b34ec77278da2340
  android    android    build 100172 android-debug                          sha256:4cd4b152599f097e80e7d07bee41538ad4f41723cf85131732fea8b10e57f5cf
  android-tv android-tv build 100172 android-debug                          sha256:9718db98c9e94c2365a889f586bef9939dfcc73d48b5fdcc9ee11bc041fb4214
```

Log: `~/orca/tmp/t3-record-revalidate-validate.log`

## Fixtures (exit 0)

```
$ bash tools/build/release-matrix.test.sh
...
release matrix fixtures passed
```

Log: `~/orca/tmp/t3-record-revalidate-fixtures.log`

## Result

ALL-GREEN at pushed main: validator exit 0, fixtures exit 0, no mismatched row. The
draft record's commit pointer may move to `8ce203a7`.

Gaps: the delivered IPA is unsigned and the x64 DMG is not staged; both are already
noted in the record and the `t3-record-ipa` receipt.
