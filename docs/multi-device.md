# Multi-device

TwinDesk is a one-to-one app: one computer with another computer, or with a phone. Multi-device is an
option on top of it, built on the mesh from pull request #29 by Erdoğan Yeşil (@erdodo): many computers
and phones connected at once, one clipboard and one notification pool for all of them, each screen edge
leading to a different device, a phone and a computer connected at the same time.

It is off by default, and while it is off TwinDesk runs exactly the code it runs today.

## Rules

1. **Off means today's app.** With Multi-device off nothing of the mesh is loaded: no module, no
   listener, no extra field on the wire. The one-to-one connection code (`server.js`, `link.js`,
   `peer.js`, `hostpair.js`/`pairing.js`, `kvm.js`, `clip.js`/`clipboard.js`, `notifs.js`, `phone*.js`,
   `wired.js`, …) is not changed for it. The one-to-one app only gains the switch: one line in
   `main.js`, `multi.js`, and the Multi-device tab.
2. **One switch, read at start.** Multi-device tab › *Use several devices at once* › Turn on / Turn off.
   It is `on` in `multi.json`; `main.js` reads it once, right after it sets the user data folder, and with
   it on hands over to `mesh/main.js`. Changing it restarts TwinDesk (as Quit, then start again), so the
   two never run side by side; the window comes back on the Multi-device tab.
3. **Everything for several devices is in the Multi-device tab**: the layout of the screens (which device
   each edge leads to) and *Join every device automatically*. The device list is the sidebar's. The
   other tabs stay as they are.
4. **Storage of its own.** The one-to-one app's files are read by the mesh, never written:

   | | one-to-one app | mesh |
   | --- | --- | --- |
   | hosts this computer dials | `hosts.json` | `hosts-mesh.json` |
   | devices that dial this computer | `paired.json` | `paired-mesh.json` |
   | settings only the mesh has | – | `multi.json` (`layout`, `mesh`) |

   A pairing of the one-to-one app joins the mesh's list once (`multi.json` › `imported`): one forgotten
   in the mesh stays forgotten, one paired again in the one-to-one app joins again. Settings both have
   (speed, clipboard, …) stay in `settings.json`, the same choices in both; `kvm.pcSide` is kept.
   Switching off gives back exactly what was there.
5. **Older devices and devices with it off** are plain one-to-one peers to a multi-device one: no
   roster, no relayed items. Their `kvm.layout` places them where they say, as the one-to-one app does;
   between mesh devices the shared layout is the one map.
6. **Native helper builds.** Mac Multi-device uses the helper built with `MULTI` in `Capture.swift`
   and `main.swift`. It watches several edges. The Direct-mode fallback watches the first edge.
7. **Phone sessions.** A phone can connect alongside other devices.

8. **Join every device automatically** is on by default, so every computer the mouse goes through ends up
   connected to the others (a chain needs the computer whose mouse is used to be connected to each device
   of it). With it on, a paired device can add another device to this one without a pairing code; off,
   each pair of devices is paired by hand, and the layout shows in red a device the pointer stops before
   (in the mesh, not connected here) and greys the ones past it. Switched off, multi.json keeps
   `mesh: { autoJoin: false, chosen: true }`; a `false` without `chosen` was written by a build before
   2.2.0, where off was the default and every save wrote it, so it reads as on.

## Where things are

- `shared/mesh.js`, `intro.js`, `layout.js`, `kvm-edges.js`, `screen-mesh.js`, `sidebar-model.js`,
  `notif-guard.js`: the mesh core, plain JS for every platform. Tests in `shared/test/`.
- `mac/multi.js` reads the mode switch. `shared/ui-multi.js` provides its tab.
- `mac/mesh/` contains the Mac mesh app, its IPC and links, pairing, clipboard, displays and renderers.
- A file in `mesh/` named like one a folder up is its mesh version: when a fix there applies to both,
  make it in both.
- Send files waiting is one outbox for every device (`shared/filedrop-mesh.js` `MeshOutbox`), each
  entry bound to its device and the lifetime of the credential that queued it; both sides of one
  credential derive the same value from its token. A grant makes a new one on the host, and the
  receiver's first hello with the new credential may prove continuity and move it back
  (docs/protocol.md). Forget drops that direction's entries, named by its lifetime in the
  `forgotten`/`remove` event (`mac/mesh/sendset.js`, `mac/mesh/ipc.js`). The Direct and Multi-device
  modes share `outbox.json`, so an entry for the other mode's pairing waits for that mode instead of
  going to a look-alike id. A proved renewal keeps that pair's two-way switches and the selection;
  an unproved grant and a new manual or QR pairing start with the guarded switches off, for every
  device, shown or not.
- The design: [mesh.md](mesh.md) and [screen-mesh.md](screen-mesh.md).

See [the test commands](tests.md) for shared and Mac Mesh tests. `switch.test.js` checks mode handover and
`storage.test.js` checks the separate stores. Mac packaging excludes test folders.

## Not part of this

- The clipboard rework in the mesh fork (images, files, the latest copy wins, a Recent list) changes
  today's clipboard: a pull request of its own.
- Pull request #28 (a phone and a computer at once, several edges) is what Multi-device does; here it
  lives behind the switch.
- The mesh fork's log file (`shared/logfile.js`).

## Credit

The mesh is Erdoğan Yeşil's work (@erdodo, pull request #29). Files he wrote or changed carry both
names; commits built on it carry `Co-authored-by: Erdoğan Yeşil <erdoganyesil3@gmail.com>`.
