# Receipt: IPA extension metadata bound to the discovered app

- Branch: `t3/ipa-receipt-binding` (from `local/release-168-integrated` at `c29b69c9`)
- Head: `94eb6cd1bf9a8a92b0bf636eb8883708ee3fecd8`
- Test: `node mac/test/candidate-evidence.js` → **exit 0** (`candidate-evidence: ok`)
- Read-only real artifact check: `node mac/test/candidate-evidence.js --inspect ~/orca/workspaces/twindesk-168/artifacts/TwinDesk-170-ee986136.ipa` → exit 0, app `io.github.alexfoxtm.twindesk.ios` build 170 version `3.3.4`, Share and Broadcast each build 170 version `3.3.4`, no problems, no notes.

## What is bound now

`inspectIosReceipt` discovers the single `Payload/<name>.app` bundle once from the archive listing
(any entry under `Payload/` naming a `.app` directory), refuses zero or more than one, and keeps that
exact path as `app`. The app's `Info.plist` is read at `${app}/Info.plist`, and
`inspectIosExtensions` builds its inside pattern from `escapeRegExp(app)`:

- `^<discovered app>/PlugIns/Share.appex/Info.plist$` and the same for Broadcast are the only
  entries read.
- Any `Payload/<other>.app/PlugIns/<name>.appex/Info.plist` outside the discovered app is refused
  with the extension name and the discovered app named.
- Each extension's `CFBundleShortVersionString` must equal the app's `CFBundleShortVersionString`
  exactly, and its `CFBundleVersion` must equal the app's build (the existing check). A mismatch is
  refused naming both values. The extension receipt now carries `version` alongside `id` and
  `build`.

## Refusal cases exercised by the synthetic fixtures

| Fixture | Refusal |
|---|---|
| `TwinDesk-168-ios-two-apps.ipa` | `is ambiguous: 2 Payload/<app>.app bundles` |
| `TwinDesk-168-ios-broadcast-version.ipa` | `Broadcast.appex marketing version 3.3.3-full is not the app marketing version 3.3.4-full` |
| `TwinDesk-168-ios-broadcast-build.ipa` | `Broadcast.appex build 167 is not the app build 168` |
| `TwinDesk-168-ios-share-id.ipa` | `Share.appex bundle id com.example.share is not io.github.alexfoxtm.twindesk.ios.share` |
| `TwinDesk-168-ios-missing-share.ipa` | `has no Share.appex/Info.plist` |
| `TwinDesk-168-ios.ipa` | accepted (the correct IPA) |

The marketing-version fixture was also run against a copy of the file with the version comparison
disabled, and it failed with `a Broadcast extension with another marketing version should be
refused`, so the fixture covers the new rule rather than passing by another refusal.

The outside-extension refusal is defense in depth: with the one-app rule first, a second app in
Payload is already refused as ambiguous before an extension under it could be reached.

## docs/tests.md row

| Candidate evidence | A record is accepted only for its own source, artifacts and previous build | Refuse a record whose source sha or tree is not HEAD, whose target artifact is missing, another target's file, or not the digest it names, whose package id is another target's, whose build disagrees with the artifact metadata or `ios/ForkBuild.xcconfig`, whose variant the metadata cannot prove, or whose recovery is not a fully specified 40-hex ancestor with a lower build. An IPA is refused with two Payload `.app` bundles, a missing Share or Broadcast extension, or an extension whose bundle id suffix, marketing version or build differs from the app; a correct IPA is accepted | `mac/test/candidate-evidence.js` | unit (synthetic artifacts and a throwaway Git repo, local) | new |

---

# Receipt: who reviews, from 2026-12-16 11:25 AM ET

- Owner's order: every Astra (reviewer) role runs on Opus 5.5 at high effort through Claude-Almatech
  (`providerInstanceId: claudeAgent`, `model: claude-opus-5-5`). Never the OpenCode model
  `openai/gpt-6.3-astra`, and never Claude-3205 (`claudeAgent_almatech`).
- Writers stay SubQ Savant on OpenCode. One reviewer at a time, for major changes; a session never
  reviews code it wrote.
- This replaces the 11:17 AM ET note that allowed SubQ as the reviewer.
- Why: the OpenCode `openai/*` route bills the owner's OpenAI API key.
- Moved: review 668 (Web page and Android TV after Forget). It was stopped on the OpenCode route at
  11:17 AM ET with no verdict; a SubQ session (670) took it over and was stopped at 11:25 AM ET, also
  with no verdict. An Opus 5.5 high session on `claudeAgent` continues it at `5f3c7aba`. The notes,
  probes and both threads are kept.
- The Astra reviews finished earlier on 2026-12-16 (the last one is 667) ran on the OpenCode route.
  Their findings stand.
