# Mac identity startup, without an entitlement

TwinDesk on a Mac keeps one device identity: `macId` in `settings.json`, a derived `macName`, and a self-signed TLS certificate with its private key and SHA-256 fingerprint. The key is sealed with Electron's `safeStorage` in `identity/tls.json` as `{ encryptedKey, certPem }`. A paired device remembers the fingerprint, so a silently changed identity is a lost pairing.

This page is the design for starting that identity with **no Keychain entitlement**: no `keychain-access-groups`, no provisioning profile, no privileged helper, no direct Keychain API, and no `security` command. The only Keychain use is `safeStorage` under the app's own code signature.

This page and its synthetic fixture, [mac/test/identity-startup.test.js](../mac/test/identity-startup.test.js), are docs and tests. `mac/identity.js` now carries the verified publish and rollback below; the one in-flight readiness gate, `mac/main.js` and `mac/mesh/main.js` are unchanged. Each rule below is marked **now** (in the code) or **design** (not yet in the runtime).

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

## Publish and rollback (now)

Migration writes the sealed copy and the certificate together, then verifies before deleting the legacy key:

```
assert tls.json is still absent        // migration runs only when it was
create tls.json exclusively with { encryptedKey, certPem }
                                      // a file that appeared meanwhile is never overwritten
if not (read back, decrypt, key matches cert, fingerprint equal):
    if tls.json is still exactly what this process wrote: remove it
    else: leave the other copy untouched
    throw                            // key.pem is untouched
if tls.json is still exactly what this process wrote:
    remove key.pem
    return the verified identity
else:
    throw                            // key.pem is kept; the other copy stays
```

- Verification is a real read-back and decrypt, not just a file-exists check.
- The migration is reached only when `tls.json` was absent, so one on disk at publish time belongs to another copy. It is never overwritten, and it is never deleted or restored over if it replaces ours during the decrypt.
- The file is read again after the decrypt. Only the bytes this process wrote may be rolled back, and only they may retire `key.pem`; a successful decrypt of a file the disk no longer holds returns nothing.
- `key.pem` is removed only after verification.
- If rollback itself fails, the legacy key is still kept and the failure is reported as its own recovery error (`IDENTITY_ROLLBACK`), not as a Keychain denial. Its message names no path and no inner error. No path leaves the legacy key deleted with an unverified sealed copy.
- A publish that throws before the rename leaves the legacy key in place (the fixture checks this against the real `identity.js`).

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
| Verified publish: an appeared `tls.json` is never overwritten, a replacement during the decrypt is never deleted, restored over or returned, and the legacy key is retired only for the bytes this process verified | real `identity.js`, synthetic `safeStorage` |
| A failed rollback is a distinct, path-free recovery dialog, not the Keychain one | real `identity.js` and `loadForStartup`, synthetic `safeStorage` |

## Limits

- **No-prompt is not claimed, and is unverified.** macOS may ask for Keychain access when the app's signature differs from the one that created the item, when the item's ACL does not include this app, when the login Keychain is locked, or when another copy of the app owns the item. This round did not run a real signed app against the real Keychain, so nothing here proves whether a prompt appears, how often, or which macOS versions do it.
- The fixture stubs `safeStorage` as a reversible byte transform. It proves control flow, byte preservation, gating and the design models, not OS behavior.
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
