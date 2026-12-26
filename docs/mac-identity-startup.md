# Mac identity startup, without an entitlement

TwinDesk on a Mac keeps one device identity: `macId` in `settings.json`, a derived `macName`, and a self-signed TLS certificate with its private key and SHA-256 fingerprint. The key is sealed with Electron's `safeStorage` in `identity/tls.json` as `{ encryptedKey, certPem }`. A paired device remembers the fingerprint, so a silently changed identity is a lost pairing.

This page is the design for starting that identity with **no Keychain entitlement**: no `keychain-access-groups`, no provisioning profile, no privileged helper, no direct Keychain API, and no `security` command. The only Keychain use is `safeStorage` under the app's own code signature.

This page and its synthetic fixture, [mac/test/identity-startup.test.js](../mac/test/identity-startup.test.js), are docs and tests. `mac/identity.js` carries the verified publish and the one in-flight readiness gate below. Each rule below is marked **now** (in the code) or **design** (not yet in the runtime).

## What the identity is

- `identity/tls.json`: `encryptedKey` is `safeStorage` ciphertext, base64; `certPem` is the certificate that goes with it.
- Legacy `identity/key.pem` and `identity/cert.pem`: a plaintext key from older installs. It is migrated once and removed.
- `settings.json` `macId`: a random UUID, saved on first start.
- `fp`: the certificate's normalized SHA-256 fingerprint (`P.normFingerprint` in `shared/protocol.js`). It is what a paired device checks.

The private key never leaves the profile except as `safeStorage` ciphertext. No copy of this design writes a new plaintext key.

## Startup order

1. **No Keychain work first (now).** `store.init`, `store.loadSettings`, the language and the module filter run before any identity read. Nothing else may call `safeStorage` before step 3 settles.
2. **One readiness (now).** The first consumer starts the single identity load; every other consumer gets the same flight. Direct and Mesh both go through it, as do the UI and any later request. It runs `load(settings)` once and keeps the full identity: `macId`, `macName`, the TLS material and `fp`.
3. **Load (now, with the rules below).** The sealed key is decrypted at most once per process.
4. **Success, then listeners (now).** Only after the identity resolves does `mac/main.js` construct its `Server` and then its `Discovery`, and `mac/mesh/main.js` its `Server`, `Discovery`, `Mesh` and `Hub`, in that order. On failure, one dialog and `app.quit()`, and no listener is constructed.

Both mains call `identity.loadForStartup(settings)` exactly once and return on a null identity before any listener. The fixture reads that order from the real sources and fails on a missing gate, on a `macId` or `macName` read from anything but the loaded identity, and on a Mesh `selfId` that is not the loaded `macId`.

## One in-flight readiness (now)

```js
function singleFlight(loader) {
  let flight = null;
  return (...args) => {
    if (flight) return flight;
    flight = { settled: false };
    try { flight.value = loader(...args); } catch (err) { flight.error = err; }
    flight.settled = true;
    return flight;
  };
}
const ready = singleFlight(load);
```

- It runs `load(settings)`, the whole identity, not only the TLS part: `{ macId, macName, keyPem, certPem, fp }`. Direct and Mesh therefore share one Mac identity, and Mesh's `selfId` is `id.macId`. A second source for either field could disagree: on a first run `settings.macId` is empty until this load saves it, and `macName` is derived, not stored.
- The flight is published before the loader runs. A loader that asks again synchronously, directly or through a listener it constructs, gets the same flight instead of starting a second decrypt. The fixture asserts that reentry.
- The first caller starts the load; later callers share it, before or after it settles.
- A rejection is kept. The gate never retries a failed load or regenerates the identity after a denial. `loadForStartup` reports the first failure with one dialog and one quit, and a later call returns null without either.
- A settled success is reused; a second caller never decrypts again.

## Load rules (now)

`safeStorage.isEncryptionAvailable()` is asked once per load.

| Profile state | Encryption | Result |
|---|---|---|
| `tls.json` present, decrypted key matches the certificate | available | Remove any leftover legacy key and return with the saved fingerprint. |
| `tls.json` present, decryption unavailable, denied or returns an invalid or mismatched key | any | If a legacy key exists **and matches the saved certificate**, use it with that certificate so the fingerprint is unchanged. Otherwise throw; `tls.json` stays byte for byte, and the legacy file is kept. |
| no `tls.json`, legacy key and cert | unavailable | Use the legacy pair as is; write nothing. |
| no `tls.json`, legacy key and matching cert | available | Seal the legacy key, publish, then remove it. |
| no `tls.json`, legacy key, no cert | available | Make a certificate for that key, seal, publish, remove. |
| no `tls.json`, no legacy key | available | Generate a key and certificate, seal, publish. |
| no `tls.json`, no legacy key | unavailable | Throw. Never generate a plaintext key. |

A legacy key that does not match the saved certificate is **not** a fallback. Pairing it with that certificate would advertise a fingerprint the key does not back, so `checkedIdentity` refuses it and startup is fatal: one dialog, one quit. The mismatched file is kept, not deleted, so it can be inspected.

An existing `encryptedKey` is never re-sealed. Unparsable JSON or an invalid saved certificate stops startup. Neither triggers regeneration.

## Denial, unavailable, missing

| What happened | What it means | What the design does |
|---|---|---|
| Keychain locked, or the person denies | The ciphertext cannot be read now | Keep `tls.json`. With a legacy key that matches the saved certificate, use it on that certificate: recoverable, startup continues with the same fingerprint. Without one, or if it does not match, show one dialog and quit: fatal. No retry. |
| `safeStorage` encryption unavailable | No Keychain-backed seal on this system | Use a legacy key only with a matching certificate (the saved certificate if `tls.json` exists). Otherwise quit without writing a key. |
| The `safeStorage` item is missing | Electron would make a new key, and the old ciphertext would not open | The decrypt fails; treat it as a denial. Do not regenerate. |
| `tls.json` unparsable | Unknown state | Refuse, keep the file, do not overwrite. |

## Publish (now)

Migration writes the sealed copy and the certificate under a pending name that no start loads, reads that file back, decrypts it and compares it with the originals. Only then does it rename the file to `tls.json` and delete the legacy key:

```
write(tls.pending.json, { encryptedKey, certPem })
saved = read(tls.pending.json); key = decrypt(saved.encryptedKey)
    check key matches saved.certPem and equals the sealed key, certificate and fingerprint
    fails: remove the pending copy (best effort); keep key.pem
           matching legacy pair: start on it
           fresh identity: throw     // never keep a seal nothing can open
rename(tls.pending.json, tls.json)
remove key.pem
```

- Verification is a real read-back and decrypt, not a file-exists check, and the result must be the identity that was sealed, not just a key and certificate that agree with each other.
- `key.pem` is removed only after verification and the rename.
- Migration never gives an unverified copy the name `tls.json`. If it stops after the write, or cannot remove a pending copy that failed the check, the next start ignores that copy, still uses `key.pem`, and overwrites the pending file when it tries again. A `tls.json` that an older app version wrote was not verified this way; it is loaded as before. A denied decrypt of an existing `tls.json` keeps both files.
- One copy migrates at a time. Both mains take `app.requestSingleInstanceLock()` before the identity load, and the lock is per data folder, so a second copy cannot publish into the same folder. A crash between the rename and the removal is finished by the next load, which opens the sealed copy and then removes the key.

The design model in `identity-startup.test.js` still covers restoring a previous `tls.json`. The runtime never overwrites one: it migrates only when the file is absent, with one copy running.

## Invariants and where they are checked

| Invariant | Check |
|---|---|
| One in-flight load, published before the loader runs; a denial is never retried | real `identity.js` gate, synthetic `safeStorage` |
| A denial writes nothing and leaves `tls.json` unchanged | real `identity.js`, synthetic `safeStorage` |
| A denial with a matching legacy key is a recoverable fallback on the saved certificate; without one, or with a mismatched key, it is fatal (one dialog, one quit); both files are kept in every denial | real `identity.js` and `loadForStartup`, synthetic `safeStorage` |
| A mismatched legacy key is refused and kept, and `tls.json` is unchanged | real `identity.js`, synthetic `safeStorage` |
| One load resolves the full identity: `macId`, `macName`, TLS material, `fp` | real `load(settings)`, synthetic `safeStorage` |
| No new plaintext key when the provider is unavailable | real `identity.js` |
| An existing `encryptedKey` and certificate are reused | real `identity.js` |
| A failed publish keeps the legacy key | real `identity.js` |
| Both mains gate every listener on the one load, consume `macId`/`macName` from it, and Mesh's `selfId` is the loaded `macId` | source scan of both mains, with mutants |
| A sealed copy is read back, decrypted and compared with the original key, certificate and fingerprint before the legacy key goes; an unverifiable one never becomes `tls.json`, also after a restart, and the legacy pair is kept | real `identity.js`, synthetic `safeStorage` |
| One copy migrates a data folder: the single-instance lock is taken before the identity load, and a refused lock quits | the guard run from both mains in a sandbox |
| Restore of a previous `tls.json` on a failed publish | design model in `identity-startup.test.js` (the runtime never overwrites one) |

## Limits

- **No-prompt is not claimed, and is unverified.** macOS may ask for Keychain access when the app's signature differs from the one that created the item, when the item's ACL does not include this app, when the login Keychain is locked, or when another copy of the app owns the item. This round did not run a real signed app against the real Keychain, so nothing here proves whether a prompt appears, how often, or which macOS versions do it.
- The fixture stubs `safeStorage` as a reversible byte transform. It proves control flow, byte preservation, gating and the design models, not OS behavior.
- Without an entitlement or a helper there is no way to bypass a denial. The design's answer is to stop cleanly, not to find another way in.
- A build whose signature changes between runs can prompt or be denied on each run. Ad-hoc signing changes the identity every build; fork builds use the pinned Apple Development identity instead (see `mac/scripts/local-signing-identity.js`).
- `safeStorage` is per login user. Another user or a copied profile cannot read it.
- The readiness gate is in `mac/identity.js` and covered with the synthetic `safeStorage`; no real Keychain prompt has been observed. `identity-storage.test.js` and `identity-startup.test.js` cover the current code.
- The read-back proves what the filesystem returns, not what survives a power loss: no file or directory is fsynced here, so an OS-level ordering failure is outside what the tests can show.

## Verification still to do

Needs the owner's go, a real signed build, and a real Keychain: launch twice with the same signature (expect no prompt), change the signature (expect one prompt), deny it (expect one dialog, a quit, an unchanged `tls.json`, no `key.pem`), unlock or lock the login Keychain, and try a second copy signed differently. Record the observed prompt before claiming anything about it.

## Related documents

- [architecture.md](architecture.md): where identity sits in a session.
- [permissions.md](permissions.md): the resource matrix and what a paired device may do.
- [tests.md](tests.md): the coverage row for the fixture.
- [protocol.md](protocol.md): the TLS session and the fingerprint.
- [SECURITY.md](../SECURITY.md): the pairing-token limit, stated the same way.
