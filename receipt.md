# Receipt: candidate-evidence passport fixture

- Branch: `t3/c18b2304`
- Base: `77b8ac40` (coordinator)
- Command: `node mac/test/candidate-evidence.js`
- Exit: `0` (`candidate-evidence: ok`), log at `~/orca/tmp/candidate-evidence.log`
- No version bump: `ios/ForkBuild.xcconfig` stays at 168; the fixture derives the build from HEAD.

## Docs row

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Candidate evidence passport | A passport names one candidate: source SHA and tree, per-target build, variant, one artifact's SHA-256, and the Git ref the artifact is recovered from | The good record is accepted. A passport artifact from another candidate, a build that disagrees with the source's ForkBuild, a missing artifact, an unknown variant, a recovery ref that does not resolve, and a local-copy recovery are refused | `mac/test/candidate-evidence.js` | unit (synthetic artifacts, temp files) | existing |

## What changed

`mac/test/candidate-evidence.js` gains an optional `passport` object on the evidence record and
`verifyPassport()`. A passport holds `source {sha, tree}`, `builds {mac, ios, android, tv}`,
`variant` (standard/full/debug/release), `artifact {path, sha256}` and `recovery` (a Git ref).
It is checked against HEAD, `HEAD^{tree}`, `ios/ForkBuild.xcconfig`, the evidence record, the
candidate artifact files, and `git rev-parse --verify <ref>^{commit}`. A recovery value that is
an absolute path or an existing file is refused as a local copy.

## Refusal cases added

- Passport artifact from another candidate (sha256 of the kept rollback artifact).
- Passport build that disagrees with the source's ForkBuild.
- Passport artifact that is missing.
- Passport recovery ref that does not resolve in the repository.
- Passport recovery that is a local copy.
- Passport variant that is unknown.

The CLI run in the fixture also refuses a passport record end to end (exit 1, stderr names
`passport.recovery`).

## Not repeated

The four preflights, the TV ViewerInputTest, and the 171 audit were not rerun.
