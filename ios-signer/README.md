# TwinDesk iOS signing helper

`twindesk-ios-signer` signs TwinDesk for iPhone and iPad with the person's own Apple ID and installs
it on a cabled, trusted device. One run does one thing: it reads one JSON request line on stdin and
answers with JSON lines on stdout. `shared/iossign.js` (the Mac app) is the other end, and
`ios/TwinDesk/Core/Signer.swift` is the phone's.

## Requests

| `op` | What it does |
| --- | --- |
| `info` | The fork's bundle id, whether this build signs any IPA (`anyIpa`), pinned-update support (`updatePin`), the default anisette server |
| `devices` | The iPhones and iPads usbmuxd sees |
| `apps` | The sideloaded apps on a device and when each expires |
| `appids` | The Apple ID's app IDs, read with a kept developer session (no password) |
| `install` | Signs and installs one app. See the request line at the top of `src/main.rs` for its fields |

`install` signs in to Apple (GrandSlam, as Xcode does), makes or reuses a development certificate
named "TwinDesk", registers the device and the app's ids, signs the app and installs it. It may ask
while it runs: `{"ev":"need2fa",…}` wants a code (or an SMS choice, the trusted devices, a resend, or
an abort), and `{"ev":"needcert",…}` wants which certificates to revoke when there is no free slot, or
an abort.

## Pinned updates

A managed update the phone confirmed names its exact release tag in `update_tag`, for example
`3.3.5-169` or `v3.3.5-169`. The helper then downloads only

```
https://github.com/alexfoxtm/TwinDesk/releases/download/<tag>/TwinDesk.ipa
```

with no fallback to the latest release. It accepts the IPA only when it has one unambiguous main app,
this fork's bundle id, the tag's marketing version and, when the tag carries a build number, that
build. A genuine marketing-only tag (`3.3.5`) checks the version alone. The check runs before a kept
copy is used or saved, before `TDInstalledBy` is added and before signing. Without `update_tag` the
helper keeps its old behavior and downloads the latest release.

## What it keeps and sends

Nothing is kept on the computer: no keychain, no file, no log. What has to last between runs (the
certificate's private key and the anisette identity) is handed back in an `{"ev":"state"}` line for
the phone to keep in its Keychain. The Apple ID and the password's proof go to Apple
(`gsa.apple.com`) and nowhere else; the anisette server gets only the state's random identifier and
Apple's provisioning blob for it, never the Apple ID, the password, a code or a token.

## Build and test

`./build.sh <x64|arm64>` writes `bin/<arch>/twindesk-ios-signer`; `TWINDESK_SIGNER_ANY_IPA=1` also
builds the one that installs an IPA the person picks on the Mac. Offline unit tests:
`cargo test --offline --features any-ipa`.
