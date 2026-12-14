# CLI entry for the local-only iOS developer install — analysis (lane K, round 1/3)

Recommendation only. No code change.

## Source of truth

- `mac/ios-developer-sign.js` `create()` (line ~248) injects `renewer = null` by default.
- `install(selected, signal, opts)` (line ~510):
  `install(selected, signal, { minExpiry = 0, requireNewer = false, keepNewerInstalled = false,
  renewWithin = 3*86400, force = false, recheckAccount = false, onRenewal } = {})`
  where `selected = { udid, coreId, klass }` (`klass`: `iPhone`|`iPad`).
- Direct CLI in this file today: only `node mac/ios-developer-sign.js --verify FILE.ipa
  [--expect-build BUILD]` (line ~643). No `--install` flag there.
- A full install CLI already exists one layer up and was in scope to notice:
  `shared/iossign-host.js` `installFromCommand(udid, { userData })` behind
  `node iossign-host.js --install-developer UDID [--user-data /absolute/dir]`.
  It builds `developerFor(userData)` = `dev.create({ ipas: [STORED(userData), IPA],
  renewer: ios-provision-profiles.create() })`, then `sign.set({on:true}); sign.look();
  sign.installDeveloper(udid)`. A `--install --device UDID --ipa PATH` flag on the
  signer file itself does not exist yet; the analysis below is what it would need.

## How the UI obtains install() arguments today

Via `shared/iossign.js` `_installDeveloper(job)` (~line 1401), not by hand:

- `selected`: from `this.devices`, which comes from `developer.list()` →
  `devicectl list devices` → `pairedDevices()` filter: UDID regex, CORE_ID regex,
  `pairingState === 'paired'`, `deviceType` iPhone/iPad, simulators excluded,
  ambiguous UDID↔coreId mappings dropped. `selected` carries the live `coreId`.
- `signal`: per-install `AbortController`; scan aborted pre-install; abort maps to
  `kind: 'stopped'`.
- `options`: manual Refresh now = `{ force: true, renewWithin: cfg.days (default 3d),
  minExpiry: previous receipt expires, requireNewer: false, keepNewerInstalled: false }`;
  automatic refresh = `{ requireNewer: true, keepNewerInstalled: true, force: false,
  minExpiry: receipt floor }`, plus `recheckAccount` when an account warning is outstanding,
  plus `onRenewal` writing `this.renewals` + `[ios-developer]` log lines.
- IPA: `source()` picks the first existing of `ipas` — stored
  `<userData>/ios-developer/TwinDesk.ipa` first, bundled `mac/ios-developer/TwinDesk.ipa`
  legacy fallback. Inventory (`inventory()`) enforces Payload/TwinDesk.app, both `.appex`,
  bundle IDs `APP` + 2 extensions, UIDeviceFamily 1+2, numeric version.
- Identity: `security find-identity` must contain pinned `80F731EE…` /
  `Apple Development (86RNYWFF97)` or install throws before touching the device.

## What renewer=null vs renewer object changes

- `renewer = null` (direct `create()` default): the renewal block
  (`if (renewer && (force || !selectedProfiles || …))`, ~line 538) is skipped entirely.
  Purely local path: pinned-cert check → `profiles()` scan of cached
  `.mobileprovision` (team, bundle IDs, device UDID listed, cert SHA-1 == IDENTITY,
  cert + profile unexpired, keychain groups) → codesign per bundle
  (`--force --sign IDENTITY --timestamp=none --generate-entitlement-der`) →
  `codesign --verify --deep --strict -R <pinned requirement>` → re-`verifyTarget` →
  `devicectl device install app --device coreId`. Missing profiles throw
  `Xcode needs to prepare TwinDesk…`; all-expired sets `.expired` and downstream maps
  to `EXPIRED_NOT_RENEWED`. Nothing contacts Apple; nothing runs xcodebuild.
- `renewer = ios-provision-profiles.create()` (UI + `installFromCommand`): before signing,
  when `force` or profiles missing/expiring within `renewWithin`, calls
  `renewer.renew(signal, { udid })` → guarded `xcrun xcodebuild … -allowProvisioningUpdates`
  on a private project copy, destination `id=<udid>`, team pinned, no
  `-allowProvisioningDeviceRegistration`, no account endpoint, pinned-identity pre/post
  guards, profile backup/restore, single-machine file lock
  (`.twindesk-profile-renew.lock`). Still local in the lane-B sense: TwinDesk never
  signs in to Apple itself; it reuses whatever account Xcode already has, and reports
  `Sign in to Xcode › Settings › Accounts` instead of signing in. This is the excluded
  `ios-signer` (explicit Apple ID sign-in) kept out.
- Net: `null` = install-with-valid-cache-or-fail; object = try-Xcode-renewal-first,
  fall back to cache, install, or throw the renewal message (`kind: 'xcode'`).

## What a `--install --device UDID --ipa PATH` flag would need to wire

1. **Arg parsing**: `--device UDID` validated against the existing `UDID` regex
   (8-hex–16-hex or 40-hex), uppercased; `--ipa PATH` resolved absolute, must exist;
   reject extra args with usage + exit 2 (same convention as `--verify`). Keep
   `--verify` untouched. Decide: `--ipa` overrides or precedes the stored/bundled order —
   say so in help; default should stay stored-first to match the UI.
2. **Target resolution, not blind UDID**: `list()` first, match UDID exactly, take that
   row's live `coreId`; refuse when 0 or >1 usable rows, when offline/unknown
   connection, locked (passcodeRequired), or Developer Mode off/unknown
   (`verifyTarget()` already does all four — reuse it, do not reimplement).
3. **Approvals/permissions** (`docs/permissions.md`): device install is a
   person-at-this-Mac action on an already Xcode-paired device; no tenant roles exist.
   Screen state must never gate or drive the install (no taps/input; §1.2). The Mac side
   needs only the pinned codesigning identity + local profiles + `devicectl` reachability;
   no OS prompt is requested by this path. If ever exposed beyond localhost, it must sit
   behind the Local API rules (127.0.0.1 only, bearer, 0600 key) — out of scope for v1;
   keep it a same-Mac CLI.
4. **Mode choice**: expose the two UI modes explicitly, e.g. `--mode manual|auto` or at
   minimum document which is implemented: manual (`force: true`, downgrade allowed,
   mirrors Refresh now) vs automatic (`requireNewer + keepNewerInstalled`, refuses
   downgrade/stale receipt, mirrors refresh). Do not silently pick manual-with-renewer:
   that combination can both renew profiles AND install an older build over a newer one.
5. **renewer selection**: `--no-renew` (or default?) must map to `renewer: null`
   (cache-or-fail, fully offline); otherwise construct the provision-profiles renewer
   with the same lock. Log which was used in the receipt.
6. **Logging**: reuse `commandFailure`/`completeCause` (250-char cap, no paths, headers,
   credentials, or structured records in output) and the `[ios-developer]` start/installed/
   failed lines; return machine-readable receipt JSON on stdout
   (`{ udid, device, team, identity, bundleId, version, build, expires, components, ipa,
   renewal? }`), diagnostics on stderr, nonzero exit on any throw (device vs xcode vs
   version kinds preserved).

## Risks

- **Wrong-device install**: UDID alone is not enough — `devicectl install` addresses
  `coreId`, and UDIDs can reappear/alias across records (`pairedDevices` ambiguity filter).
  A flag that passes UDID straight to install without the list→exact-match→coreId step
  can sign for device A and push to device B's record. Mitigation: reuse `verifyTarget`
  immediately before install AND re-verify after signing (install() already does both —
  keep both).
- **Expired-profile behavior**: with `renewer: null`, expired cache throws instead of
  healing; with a renewer, Xcode may return `account`/`managed`/`failed` and the install
  must surface `EXPIRED_NOT_RENEWED` / `NONE_NOT_RENEWED`, not a bare xcodebuild dump.
  A CLI that swallows `onRenewal` loses the before/after expiry audit.
- **Concurrent UI use**: renewal takes a machine lock, but installs do not serialize
  against each other — two parallel `codesign → devicectl install` runs (UI Refresh now
  + CLI) can interleave temp-dir signing, profile-backup restore, and double-install to
  the same phone, with confusing receipts. Mitigation: refuse while `devJob` runs, or
  document single-operator use + reuse the same lock for install, not just renewal.
- **IPA confusion**: explicit `--ipa` vs stored vs bundled. An operator can sign a stale
  local IPA the UI would never pick. Mitigation: print resolved `{ kind, version, build,
  file, valid }` (same as `stored()`) before signing; in auto mode keep the
  `checkVersion` downgrade refusal.
- **Identity drift**: a renewed Mac cert that is not the pinned `80F731EE…` fails closed
  (`NEW_CERT`, nothing revoked). The CLI must report, never `--force-sign` past it.
- **Scope creep into ios-signer**: any flag that takes an Apple ID, password, 2FA, or
  account endpoint re-enters the excluded lane. Veto it.

## Minimal safe contract (recommended)

- `node mac/ios-developer-sign.js --install --device UDID [--ipa PATH] [--no-renew]`
  on the Mac only; `--device` required; `--ipa` optional (default: stored-first order);
  `--no-renew` selects `renewer: null`, otherwise the provision-profiles renewer with the
  existing lock; manual semantics (`force: true`) only in v1 — no silent downgrade-safe
  auto mode until the UI queue owns concurrency.
- Preconditions, in order: UDID regex → `list()` exact single match → `verifyTarget`
  (paired, reachable, unlocked, Developer Mode on) → pinned identity present → IPA
  inventory valid → profiles valid-or-renewed → sign → verify → re-verify target →
  `devicectl install` → confirm `installedApplications` contains `APP`.
- Output: receipt JSON on stdout; sanitized diagnostics on stderr; exit 0 only when the
  device confirms the install. No Apple ID flags, no network listeners, no screen input.
