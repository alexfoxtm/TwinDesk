# Multi-device Local API control routes

2026-12-13 · Branch `t3/b9cb2b65` · Follow-up to `a062297e` (lane local-api)

## What changed

`mac/mesh/main.js` now gives the Local API a `control` adapter when Multi-device is on:

- `createMeshControlApi` from `shared/mesh-control-api.js`, wired where the mesh already wires
  `meshLayoutApi`, with the real names in this tree: `hub`, `consent: () => consent`,
  `features: CONTROL_FEATURES`, `syncAction` over `SYNC_ACTIONS`, `settings: () => settings`,
  `setAudio: (partial) => actions.setAudio(partial)`, `kvm: () => svc.kvm`,
  `knownIds: () => [id.macId, ...hub.peers().map((p) => p.id)]`, `selfId: id.macId`.
- `CONTROL_FEATURES` is the existing `PAIR_FEATURES` filtered to the features with a
  `SYNC_ACTIONS` entry (clipboard, notifs, apps, audio, cursor, terminal, files). The pair-sync
  block now reuses it instead of repeating the filter.
- `reapplyAudio` is not wired: there is no such function in this tree. The selected device's
  sound goes through `actions.setAudio`, which already calls `ctx.audio.applySettings()`, and
  another device's pair is applied by that device when it receives `pair.sync`; the tab's
  `setConsent` does nothing more.
- The bearer-key, loopback and browser gate in `shared/localapi.js` is untouched.

`docs/local-api.md` no longer says the pair routes are one-to-one only: Multi-device uses each
device's id, and a switch changes as the Multi-device tab's matrix does.

## Tests

New `shared/test/mesh-control-api.js` (unit, plus the real loopback LocalApi server):

- `GET /v1/pair` lists every device except this Mac, only the matrix features, with `files` in
  one direction.
- `POST /v1/pair` for the selected device calls `syncAction` and changes the settings; for another
  device it calls `consent.set`, which saves the pair and sends `pair.sync`.
- `GET/POST /v1/audio` for this computer's switches and each device's pair; `volume` outside 0–1
  and an unknown device are 400.
- `GET /v1/kvm` reports the mode and partner.
- Over HTTP: no key is 401 on each of the three GET routes, an unknown device is 400, and POST
  changes a switch both ways.

Results (exit code read from the log):

| Command | Result |
| --- | --- |
| `node shared/test/mesh-control-api.js` | `mesh-control-api: ok`, exit 0 |
| `node shared/test/localapi.js` | `localapi: ok`, exit 0 |
| `node shared/test/pairsync-mesh.test.js` | `pairsync-mesh: ok`, exit 0 |
| `node shared/test/consent.test.js` | `consent: ok`, exit 0 |
| `node shared/test/pair-control-api.js` | `pair-control-api: ok`, exit 0 |
| `node --check mac/mesh/main.js` | ok |

## docs/tests.md row (not edited there, per the task)

| Local API mesh controls | The selected device's switch uses the Multi-device tab's action; any other device's uses its own consent pair | `GET /v1/pair`, `/v1/audio` and `/v1/kvm` per device; `POST /v1/pair` changes A through `syncAction` and C through `consent` (saved, `pair.sync` told); no key is 401 on every route; an unknown device is 400; `files` has only its in direction; `volume` outside 0–1 is 400 | [local-api.md](local-api.md) · `shared/mesh-control-api.js` · `shared/test/mesh-control-api.js` | unit (node, real loopback server) | existing |

## Unresolved

Nothing. No push, merge, version bump, signing or device input was done.
