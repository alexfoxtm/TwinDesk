# Mac identity startup, without an entitlement

TwinDesk on a Mac keeps one device identity: `macId` in `settings.json`, a derived `macName`, and a self-signed TLS certificate with its private key and SHA-256 fingerprint. The key is sealed with Electron's `safeStorage` in `identity/tls.json` as `{ encryptedKey, certPem }`. A paired device remembers the fingerprint, so a silently changed identity is a lost pairing.

This page is the design for starting that identity with **no Keychain entitlement**: no `keychain-access-groups`, no provisioning profile, no privileged helper, no direct Keychain API, and no `security` command. The only Keychain use is `safeStorage` under the app's own code signature.

This page and its synthetic fixture, [mac/test/identity-startup.test.js](../mac/test/identity-startup.test.js), are docs and tests. `mac/identity.js` now carries the verified exclusive publish below; the one in-flight readiness gate, `mac/main.js` and `mac/mesh/main.js` are unchanged. Each rule below is marked **now** (in the code) or **design** (not yet in the runtime).

## What the identity is

- `identity/tls.json`: `encryptedKey` is `safeStorage` ciphertext, base64; `certPem` is the certificate that goes with it.
- Legacy `identity/key.pem` and `identity/cert.pem`: a plaintext key from older installs. It is migrated once and removed.
- `settings.json` `macId`: a random UUID, saved on first start.
- `fp`: the certificate's normalized SHA-256 fingerprint (`P.normFingerprint` in `shared/protocol.js`). It is what a paired device checks.

The private key never leaves the profile except as `safeStorage` ciphertext. No copy of this design writes a new plaintext key.

## Startup order

1. **No Keychain work first (now).** `store.init`, `store.loadSettings`, the language and the module filter run before any identity read. Nothing else may call `safeStorage` before step 3 settles.
2. **One readiness (design).** The first consumer starts the single identity load; every other consumer gets the same promise. Direct and Mesh both await it, as do the UI and any later request. It resolves the full identity from `load(settings)`: `macId`, `macName`, the TLS material and `fp`.
3. **Load (now, with the rules below).** The sealed key is decrypted at most once per process.
4. **Success, then listeners (now by order; design to keep it).** Only after the identity resolves does `mac/main.js` construct its `Server` and then its `Discovery`, and `mac/mesh/main.js` its `Server`, `Discovery`, `Mesh` and `Hub`, in that order. On failure, one dialog and `app.quit()`, and no listener is constructed.

Both mains call `identity.loadForStartup(settings)` exactly once and return on a null identity before any listener. The fixture reads that order from the real sources and fails on a missing gate, on a `macId` or `macName` read from anything but the loaded identity, and on a Mesh `selfId` that is not the loaded `macId`.

## One in-flight readiness (design)

```js
let flight = null;
function ready(settings) {
  if (flight) return flight;
  let resolve, reject;
  flight = new Promise((res, rej) => { resolve = res; reject = rej; });
  try { resolve(load(settings)); } catch (err) { reject(err); }
  return flight;
}
```

- It resolves `load(settings)`, the whole identity, not only the TLS part: `{ macId, macName, keyPem, certPem, fp }`. Direct and Mesh therefore share one Mac identity, and Mesh's `selfId` is `id.macId`. A second source for either field could disagree: on a first run `settings.macId` is empty until this load saves it, and `macName` is derived, not stored.
- The promise is published before the loader runs. A loader that asks again synchronously, directly or through a listener it constructs, gets the same flight instead of starting a second decrypt. The fixture asserts that reentry.
- The first caller starts the load; later callers share it, before or after it settles.
- A rejection is kept. A denial is never retried in the same process: no second decrypt, no "try again with plaintext", no regeneration.
- A settled success is reused; a second caller never decrypts again.

## Load rules (now)

`safeStorage.isEncryptionAvailable()` is asked once per load.

| Profile state | Encryption | Result |
|---|---|---|
| `tls.json` present, decrypt works | any | Verify the certificate matches the key, remove any leftover legacy key, return with the saved fingerprint. |
| `tls.json` present, decrypt denied | any | If a legacy key exists **and matches the saved certificate**, use it with that certificate so the fingerprint is unchanged. Otherwise throw; `tls.json` stays byte for byte, and the legacy file is kept. |
| no `tls.json`, legacy key and cert | unavailable | Use the legacy pair as is; write nothing. |
| no `tls.json`, legacy key | available | Seal the legacy key, publish, then remove it. |
| no `tls.json`, legacy key, no cert | available | Make a certificate for that key, seal, publish, remove. |
| no `tls.json`, no legacy key | available | Generate a key and certificate, seal, publish. |
| no `tls.json`, no legacy key | unavailable | Throw. Never generate a plaintext key. |

A legacy key that does not match the saved certificate is **not** a fallback. Pairing it with that certificate would advertise a fingerprint the key does not back, so `checkedIdentity` refuses it and startup is fatal: one dialog, one quit. The mismatched file is kept, not deleted, so it can be inspected.

An existing `encryptedKey` is never re-sealed and an existing certificate is never replaced while its key reads. A corrupt `tls.json` is a refusal, not a reason to regenerate: regeneration would change the fingerprint.

## Denial, unavailable, missing

| What happened | What it means | What the design does |
|---|---|---|
| Keychain locked, or the person denies | The ciphertext cannot be read now | Keep `tls.json`. With a legacy key that matches the saved certificate, use it on that certificate: recoverable, startup continues with the same fingerprint. Without one, or if it does not match, show one dialog and quit: fatal. No retry. |
| `safeStorage` encryption unavailable | No Keychain-backed seal on this system | Start a legacy identity if one exists; otherwise quit without writing a key. |
| The `safeStorage` item is missing | Electron would make a new key, and the old ciphertext would not open | The decrypt fails; treat it as a denial. Do not regenerate. |
| `tls.json` unparsable | Unknown state | Refuse, keep the file, do not overwrite. |

## Publish (now)

Migration writes the sealed copy and the certificate to an exclusive random temp, verifies that temp, and only then publishes it with one exclusive hard link:

```
assert tls.json is still absent         // migration runs only when it was
open <tls.json>.<pid>.<random>.publish.tmp with O_CREAT|O_EXCL   // wx+, read and write
write { encryptedKey, certPem }; fsync
read the temp through its open descriptor
decrypt, key matches cert, fingerprint equal?
    no: close and unlink the temp, throw     // nothing published; key.pem untouched
link temp -> tls.json                  // the only publish; EEXIST = another copy won
    unsupported link (EPERM/ENOTSUP/EOPNOTSUPP/EXDEV/EMLINK):
        matching legacy pair: keep it and return it
        fresh identity: throw           // never write a plaintext key
fstat(temp) vs stat(tls.json): same dev and ino?
    no: throw IDENTITY_CHANGED          // a rename replaced it; the file stays
remove key.pem
return the verified identity
```

- The publish is a hard link, never a rename. `tls.json` is never renamed over and never removed: if another copy owns it, its bytes stay exactly as they are.
- Verification is a real read-back through the still-open descriptor and a decrypt, not a file-exists check. A temp that does not verify is unlinked and nothing is published.
- The temp is created exclusively under a random name, so it never writes into another process's temp, and `wx+` allows the read-back from the same descriptor.
- The inode check ties the published name to the temp this process still holds open. A replacement after the link is refused, and the legacy key is not retired.
- `key.pem` is removed only after the verified publish and the inode check.
- A filesystem without hard links cannot publish exclusively. It keeps the matching legacy pair (the same fallback as an unavailable encryption provider) and writes no plaintext key; a fresh identity with no legacy pair fails instead.
- Errors are tagged by source: a filesystem error is storage, a `safeStorage` error is the Keychain, anything else is generic. Startup shows one dialog chosen by that tag.
- A publish that throws before the link leaves the legacy key in place (the fixture checks this against the real `identity.js`).

## Invariants and where they are checked

| Invariant | Check |
|---|---|
| One in-flight load, published before the loader runs; a denial is never retried | design model in `identity-startup.test.js` |
| A denial writes nothing and leaves `tls.json` unchanged | real `identity.js`, synthetic `safeStorage` |
| A denial with a matching legacy key is a recoverable fallback on the saved certificate; without one, or with a mismatched key, it is fatal (one dialog, one quit) | real `identity.js` and `loadForStartup`, synthetic `safeStorage` |
| A mismatched legacy key is refused and kept, and `tls.json` is unchanged | real `identity.js`, synthetic `safeStorage` |
| One load resolves the full identity: `macId`, `macName`, TLS material, `fp` | real `load(settings)`, synthetic `safeStorage` |
| No new plaintext key when the provider is unavailable | real `identity.js` |
| An existing `encryptedKey` and certificate are reused | real `identity.js` |
| A failed publish keeps the legacy key | real `identity.js` |
| Both mains gate every listener on the one load, consume `macId`/`macName` from it, and Mesh's `selfId` is the loaded `macId` | source scan of both mains, with mutants |
| Exclusive publish: an existing `tls.json` is never overwritten, renamed over or removed; the temp verifies before the link; a replacement after the link is caught by dev/ino and retires no legacy key; a filesystem without hard links keeps the legacy pair or fails without a key | real `identity.js`, synthetic `safeStorage` |
| Errors are tagged by source: a filesystem error shows the storage dialog, a `safeStorage` error the Keychain one, anything else the generic one, each path-free | real `identity.js` and `loadForStartup`, synthetic `safeStorage` |

## Limits

- **No-prompt is not claimed, and is unverified.** macOS may ask for Keychain access when the app's signature differs from the one that created the item, when the item's ACL does not include this app, when the login Keychain is locked, or when another copy of the app owns the item. This round did not run a real signed app against the real Keychain, so nothing here proves whether a prompt appears, how often, or which macOS versions do it.
- The fixture stubs `safeStorage` as a reversible byte transform. It proves control flow, byte preservation, gating and the design models, not OS behavior.
- **Single-writer assumption.** Publishing assumes one copy of TwinDesk migrates at a time. The hard link and the inode check are each atomic, but there is no portable compare-and-swap between them: a rename that lands after the inode check but before `key.pem` is removed cannot be detected. A replacement before the check is refused. No promise is made beyond what those two atomic steps can see.
- Without an entitlement or a helper there is no way to bypass a denial. The design's answer is to stop cleanly, not to find another way in.
- A build whose signature changes between runs can prompt or be denied on each run. Ad-hoc signing changes the identity every build; fork builds use the pinned Apple Development identity instead (see `AGENTS.md`).
- `safeStorage` is per login user. Another user or a copied profile cannot read it.
- The one in-flight readiness gate is design only in this round. `identity-storage.test.js` and `identity-startup.test.js` cover the current code.

## Verification still to do

Needs the owner's go, a real signed build, and a real Keychain: launch twice with the same signature (expect no prompt), change the signature (expect one prompt), deny it (expect one dialog, a quit, an unchanged `tls.json`, no `key.pem`), unlock or lock the login Keychain, and try a second copy signed differently. Record the observed prompt before claiming anything about it.

## Related documents

- [architecture.md](architecture.md): where identity sits in a session.
- [permissions.md](permissions.md): the resource matrix and what a paired device may do.
- [tests.md](tests.md): the coverage row for the fixture.
- [protocol.md](protocol.md): the TLS session and the fingerprint.
- [SECURITY.md](../SECURITY.md): the pairing-token limit, stated the same way.
