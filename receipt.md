# Release-verification receipt

- Worktree: `~/orca/tmp/t3-release-verify`
- Branch: `t3-release-verify`
- Base: `1932e425` (`Add the release-matrix receipt`; that receipt stays in this branch's history)
- Read-only: no build, sign, stage, install, tag, push, publish or device. No published feed edited.

## Draft matrix gate vs package verification

| Half | What it checks | What it does not check |
|---|---|---|
| `tools/build/release-matrix.sh` — **draft matrix gate** | The record's **DECLARED** values (version, native build, signing identity) against the commit's sources, and the sha256 of the **SUPPLIED** artifact bytes | It opens no package: no embedded metadata, no **ACTUAL** signer |
| `tools/build/release-verify.sh` — **package verification** | The version and build **EMBEDDED** in the artifact (`Info.plist` via `plutil`, APK via `aapt dump badging`) and the **ACTUAL** signer read from the artifact (`codesign -dvv`, `apksigner verify --print-certs`) | It does not build, sign, stage or decide distribution |

The distinction is in both script headers and in this receipt. The matrix gate's signer refusal now says `declared signing identity`.

## Contract

`tools/build/release-verify.sh ipa|app|apk <artifact> --version V --build N [--signer CLAIM]`

Denies when:

1. The embedded version metadata is missing (no `CFBundleShortVersionString`, no `versionName`).
2. The embedded version or build differs from the declared one.
3. A claimed signer has no actual signer readable from the artifact, or the actual signer differs.

Verifiable claims: `apple-development:<CERTID>:<TEAMID>`, `developer-id:<CERTID>:<TEAMID>`, `android-sha256:<64 hex>`. `android-debug` names a keystore, not an identity the artifact carries, so it is refused.

## AltStore coverage decision

- `altstore.json` is a source description with upstream `InukaAsith/TwinDesk` download URLs, icons and screenshots; its newest entry is 3.3.4 build 126. `docs/tests.md:350` already records that it deliberately describes the upstream IPA, not the fork release.
- Nothing in packaging or CI reads or publishes it. `.github/workflows/build-ios.yml` builds an unsigned IPA for sideloading; AltStore and SideStore are install paths the docs recommend, not feeds the fork ships.
- Verdict: AltStore is **not shipped by the fork**. Release coverage stays with the IPA row in the matrix plus `release-verify.sh ipa` on the artifact. `altstore.json` is not gated and was not edited; whether it moves is the owner's call.

## Cases and exits

`bash tools/build/release-verify.test.sh` (synthetic packages; stub `codesign`, `aapt`, `apksigner`; temp root abbreviated as `$WORK`):

```
accepted (exit 0): consistent synthetic IPA: 3.3.4 (168), actual signer matches the claim
refused (exit 1): IPA without CFBundleShortVersionString -- $WORK/artifacts/nometa.ipa: missing version metadata
refused (exit 1): IPA embeds 3.3.5 beside the declared 3.3.4 -- $WORK/artifacts/mismatch.ipa: embedded version 3.3.5 does not match declared 3.3.4
accepted (exit 0): consistent synthetic app: 3.3.4 (168), actual signer matches the claim
refused (exit 1): app claims a signer but codesign reads none -- $WORK/artifacts/TwinDesk.app: claimed signer apple-development:86RNYWFF97:5H4D7574Z4 but no actual signer could be read from the artifact
refused (exit 1): app claims another team than the artifact carries -- $WORK/artifacts/TwinDesk.app: claimed signer apple-development:86RNYWFF97:AAAAAAAAAA does not match actual apple-development:86RNYWFF97:5H4D7574Z4
accepted (exit 0): consistent synthetic APK: 3.3.4 (100168), certificate digest matches the claim
refused (exit 1): APK without versionName -- $WORK/artifacts/TwinDesk.apk: missing version metadata
refused (exit 1): APK claims a keystore name, not an identity read from the artifact -- $WORK/artifacts/TwinDesk.apk: claimed signer android-debug does not match actual android-sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
accepted (exit 0): the draft matrix gate still passes its own fixtures
release verification fixtures passed
```

Exit: `0`.

`bash tools/build/release-matrix.test.sh` still passes its own record (exit `0`), ending `release matrix fixtures passed`.

`docs/tests.md` gains a Release verification row beside Release matrix.
