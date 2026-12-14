# Receipt — lane R round 1/3: DMG build-trust gap evidence

- Worktree: `~/orca/tmp/t3-dmg-gap-test`
- Branch: `t3-dmg-gap-test`, base `local/release-168-integrated` (`c29b69c9`)
- New files only: `mac/test/candidate-evidence-dmg-gap.js`, this receipt. No existing file changed.
- Background: lane L analysis (`t3-evidence-about-fixture-analysis.md`, branch `t3-evidence-analysis` head `79955127`) found that a `.dmg` is accepted on trust: `inspectMacImage` runs only `hdiutil imageinfo` and pushes `build and variant not verified`, so `verifyTarget` never compares the claimed build with the image's embedded metadata.

## What the test proves

Two synthetic DMG fixtures, each in a throwaway Git checkout whose HEAD is at `CURRENT_PROJECT_VERSION = 168`:

1. The `.dmg` embeds `TwinDesk.app/Contents/Info.plist` with `CFBundleVersion = 167` while the evidence record claims `168`. The verifier exits 0 and prints `accepted` plus `not verified: targets.mac`.
2. The `.dmg` embeds no app `Info.plist` at all, and a record claiming `168` is still accepted.

Each test asserts the current acceptance (the evidence), then fails with a message naming the assertion to tighten: `verifyTarget`'s `if (inspected && inspected.build !== null)` skip in `mac/test/candidate-evidence.js`. The test documents the gap; it does not fix the fixture.

## Run

```
node --test mac/test/candidate-evidence-dmg-gap.js
```

Exit: `1` (gap proven). Counts: tests 2, pass 0, fail 2, skipped 0. Both failures are the deliberate `assert.fail` after the acceptance assertion passed.
