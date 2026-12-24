# TwinDesk Drive and Shared folders

One folder kept the same on every device that turns it on, like a cloud drive with no cloud. Each
device keeps a full copy, so it works offline. When two devices meet in a session, they swap what
changed since they last met.

It's in **File Sharing › TwinDesk Drive** on the Mac in Direct mode and in
Multi-device. The folder is `~/TwinDesk Drive` unless you choose another one.

## Shared folders, each with its own devices

A separate feature (File Sharing › Shared folders) on the same engine. Up to 10 folders (`settings.drive.folders`, rules in `shared/drive-folders.js`):
`{id, name, path, devices}`, where `devices` is `'all'` or a list of device ids. `path` empty means
`~/TwinDesk Folders/<name>`. The card and the "Share <folder> with…" sheet are `shared/folders-host.js`
(state `folders`) and `shared/ui-drive.js`; the file manager's Share folder opens the sheet.

- Computers: each folder is its own engine unit in `drive-host.js` `createMesh` (one-to-one runs the
  same through `soloMesh`). A computer only links a folder the other side listed for it in
  `drive.folders`; one it doesn't have yet shows as an offer with Add. Messages carry `f` (the
  folder's id) and the HTTPS requests `&f=`; an older app never gets either.
- Phones: `shared/foldershare.js` serves the folders shared with the phone (`forDevice`) as a top
  level of folders by name, beside this computer's own folder while Phone Files shares it. The top
  level can be listed only, nothing made, renamed or removed there. No phone change.
- The engine runs while Drive is on or any shared folder exists; Drive's own folder only while Drive
  is on. A folder for phones only doesn't load the engine.
- Invitations from other computers can be declined (`settings.drive.declined`); the other side isn't told.
- The editor is the browser's own dialog, named by its heading, with no second dialog inside.
  Escape, Cancel, Save and Stop redraw the list, so they return focus to that same folder's rebuilt
  Edit button, and keep it there across the host's next redraw; that happens only when the editor
  had focus. If the person moves to another folder's Edit button before that redraw, focus follows
  them to that folder's rebuilt button; any other control is left alone. Ticking a device keeps its
  checkbox, so Escape still returns focus.
  If the folder is gone, focus goes to nothing else, never another folder's button.
  Cancelling also dismisses the file manager's sheet; Save and Stop send only their own action.

## Off means off

The app loads `shared/drive-host.js` only once the switch is on. That file in turn loads the engine
(`shared/drive.js`) and the session link (`shared/drive-link.js`). With Drive off there's no
watcher, no timer, no index in memory and no messages. The only cost is a falsy check in the
session server's request handler. An app that has Drive off, or an older app without Drive, never
says `drive.hello`, so the other side never starts.

## How it decides

Each file has an entry in the index: `{p, s, m, h, d, v, by}`.

| Field | Meaning |
|---|---|
| `p` | Path in the folder, `/`-separated, in NFC |
| `s` | Size |
| `m` | Modification time (ms) |
| `h` | SHA-256 (`''` when deleted) |
| `d` | Deleted |
| `v` | Version vector, `{deviceId: n}` |
| `by` | The device that last changed it |

`v` is a version vector: each device counts its own changes to the file. To compare two:

- **One is newer** (every count ≥, at least one >): take the newer one.
- **The same:** nothing to do.
- **Neither** (both changed it since they last agreed): a conflict. Every device picks the same
  winner: the later mtime, then the larger device id. The losing side first keeps its own copy as
  `name (conflict from Device YYYY-MM-DD HHMM).ext`, so nothing is lost. A deletion never wins
  against an edit.

Deleted files stay in the index as tombstones, so the deletion reaches devices that were away. They
go to the Trash or Recycle Bin, never straight to deletion, and only when the file on disk is still
the version that was seen. The same applies to the old version of an edited file. A file that can't
be seen isn't a deleted one ([below](#when-the-folder-cant-be-seen)).

Each device sends on every change it adopts, so a change reaches a device that only ever meets a
device in the middle (A meets B, later B meets C).

## Scanning

- Recursive `fs.watch`, debounced 1.5 s, plus a full scan every 60 s.
- A file written in the last 2 s is still being written, so it's looked at again later.
- A file whose size and mtime match the index isn't hashed again.
- Never synced: `.twindesk/`, `.DS_Store`, `._*`, `Thumbs.db`, `desktop.ini`, `Icon\r`, Office and
  LibreOffice lock files (`~$*`, `.~lock.*#`), unfinished downloads (`.crdownload`, `.part`,
  `.partial`, `.download`), and the system folders of removable drives.
- Up to 100,000 files, 32 folders deep, paths up to 1,024 characters. Past either bound the card says
  so, and what wasn't visited keeps its entries: over the file cap, no deletion is recorded at all
  until the folder is back under it; below the depth cap, none under that subfolder.
- Names Windows can't hold (`a:b.txt`, `con.txt`, a trailing dot or space) are skipped on Windows
  and stay on the devices that can hold them. The card counts them. A skip never comes back as a
  deletion.
- On a case-insensitive Mac volume, two names that differ only in case can't both exist, so the second one
  is skipped there the same way.

One queue (`_run`) handles every change, so a scan, a merge and a download never race. A file still
downloading isn't taken for a deletion by a scan meanwhile.

### When the folder can't be seen

- **Missing or unreadable** (renamed, moved, an unplugged disk): Drive pauses and the card says why.
  No deletion is recorded or sent, nothing is downloaded or trashed, and the folder is not made again
  empty, at a restart either. It looks again every minute and resumes when the folder is back.
- **Another folder in its place**, with files in the index (a mountpoint left behind, another disk, a
  folder made again by hand): the same pause, whatever that folder holds. Drive knows its own by
  `.twindesk/root`, a random id the index file keeps too, so a rename, a restart, or a disk that comes
  back under another device number changes nothing. With another id or none, a folder is taken only
  when every file is there with the size and mtime in the index. An index from before these ids needs
  one such file. The card says `Drive folder looks unmounted or replaced (missing, different, or
  unreadable .twindesk/root)`.
- **To use that folder after all:** for the **main Drive folder**, choose a new, empty folder, then
  this one again. Drive starts over there, and nothing counts as deleted. Don't use a folder with
  files in it for the step between: Drive would send those files to the other devices.
- **A held shared folder:** one shared from this computer starts clean when you stop it and share it
  again, under a new id. One added from another computer's offer keeps its id and index
  (`drive-index-<id>.json`), so after Stop and Add it is still held, and nothing is deleted. There is
  no way to choose its folder again; put the original folder back.
- **Replaced during a scan:** the folder's device and inode numbers are read before the listing, and
  again with the id before anything is recorded or `.twindesk/` is made. If they differ, that scan
  counts for nothing. A new id is made only while the files are still as the index has them. A
  download checks the same before it makes folders or replaces a file, and so does another device's
  deletion or winning conflict.
- **A subfolder that can't be listed:** its files keep their entries, changes other devices send for
  it wait, and everything else syncs. It is looked at again within seconds when it first fails, then
  with the usual scans. A deeper-than-the-cap subfolder is treated the same, with its own message.
- **A file that can't be looked at** (no permission, an I/O error) isn't taken for gone when another
  device deleted it, or when both changed it and theirs wins: that waits. A newer version of a file
  that only the other device changed doesn't wait for this.

A folder that never held a synced file is made as before. Emptying a folder that still has its
`.twindesk/root` deletes the files on the other devices, as it always has, while Drive is stopped
too. With `.twindesk/` there but no `root`, or an index from before root ids and every file deleted
while TwinDesk was closed, the folder is held instead.

Two cases are not caught:

- A volume mounted *inside* the Drive folder that drops to an empty directory reads as deletions.
- A folder swapped out and back within a single scan passes the check at its start and end.

## On the session

Messages (`shared/protocol.js`). An app without Drive ignores them:

| Message | Direction | Body |
|---|---|---|
| `drive.hello` | either | `{v: 1, have?, again?}`: Drive is on here. Each side answers once with its own. `have` `{e, n}`: where this side last had all of the other's index. `again`: send the index once more (since `have`). |
| `drive.index` | either | `{entries, last, upto?}`: once both said hello, in parts of 1,000: what changed since the other's `have`, or everything. `upto` `{e, n}` (last part): where this index is |
| `drive.update` | either | `{entries, r?}`: what changed here since. `r` `{e, from, to}` (last part): those changes' numbers |
| `drive.want` | host → guest | `{id, p, h}`: PUT this version of this file to me |
| `drive.gone` | guest → host | `{id}`: I don't have that version any more |

The bytes go over HTTPS on the session's port, the way fast files do (`shared/fastfile.js`).
Only the host serves:

- The guest `GET`s `/twindesk/drive/f?p=…&h=…` for what it downloads.
- The guest `PUT`s `/twindesk/drive/u?id=…` for what the host asked for in `drive.want`.
- The guest pins the host's certificate (the paired fingerprint) before it sends anything,
  including the token.
- Every request carries the session's fast-files token in `x-twindesk-drive`. The host checks the
  token, that the request comes from the session's address, and that the other side said hello.
- The server only serves a path that's in the index, at the hash asked for, and only if that's what
  is on disk now.
- A `PUT` or a `GET` longer than the size the sender's index gave is cut by the side receiving it, and
  its temporary file is deleted. Forget, Disconnect and the end of the session
  cut every transfer the host has running with that device, and a partial upload is deleted.

### When a session comes back

Every change the other devices should hear of gets a number (`shared/drive.js` `cursor()`), within
an epoch that starts again each time Drive starts. Each side keeps, per computer, the last place in
that computer's index where it had everything: every part merged, every download done, and nothing
the engine left for later (a file changed here meanwhile, or here but not scanned yet). Its hello
says that place (`have`), and the other side sends only what changed after it, usually nothing. An
update that follows straight on from that place moves it along. Anything that didn't come (a failed
download, a session that ended halfway) leaves the place where it was, so the next hello asks for
it again. Another epoch (that app restarted), or no `have` (an older TwinDesk): the whole index, as
before. Without this a link that kept dropping sent every device's whole index every time it came
back: 10,000 files are about 2.5 MB, to each computer.

The parts of an index go 100 ms apart, not all at once, and stop when the session ends. A computer
that came back 3 times within a minute waits until its link stayed up 15 s before Drive says hello
again (`[drive] … came back 3 times within a minute` in the log).

### Downloads

Up to 4 files move at once. A download goes to `.twindesk/` inside the Drive folder, is checked
against its hash, and is renamed into place only if the file there didn't change meanwhile. A
failed download is tried again with the next index (a `drive.hello` with `again` after 30 s, which
gets what changed since the last place this side had everything, the failed file included).

Never over Bluetooth. A session on Bluetooth waits, and when it moves to Wi-Fi or a cable, the link
kicks (`again`) and everything that waited goes.

## Folder sync, Galaxy to Mac

One folder on an Android phone copied one way into one folder on the Mac. It is not Drive: the Mac
does not send changes back, and the phone does not keep the Mac's copies. It is in **Files › Folder
sync** on the phone and **File Sharing › Folder sync** on the Mac, in a Direct session only.

- **Picking.** On the phone, Android's folder picker (`ACTION_OPEN_DOCUMENT_TREE`) picks one local
  storage folder. TwinDesk keeps only the read grant to that tree and reads every descendant
  through the content resolver; it never keeps a second copy. If the grant is gone (the folder was
  removed, or the permission was reset), the page asks the person to pick it again. The page shows
  the exact paired Mac by name.
- **Destination.** On the Mac, one folder is chosen or made with the native chooser, then receiving
  is turned on for that Galaxy and the folder it announced. If the Galaxy later picks another
  folder, the Mac's switch reads off and nothing is copied until the Mac turns it on again for that
  folder. A click for an earlier pairing or source selection grants nothing. The phone's contents
  land directly inside the destination at their relative paths. Before it is turned on, the page says that changes on the Galaxy replace the Mac files and
  that deletions on the Galaxy leave the Mac copies.
- **Update rules.** Existing and new readable regular files are copied, zero-byte files included.
  A same-path copy is replaced when its content changes. A rename copies the new path and keeps the
  old copy. Empty folders, virtual or unreadable entries, Drive's usual temporary and system names
  (`shared/drive.js` `IGNORE`), unsafe names, and case or Unicode-normalization collisions are
  skipped. A file that changes while it is read is deferred to the next pass. A file the Mac refuses
  for its own name or size, or whose bytes fail the size or digest check there, is skipped and
  counted, and the next is offered; any other refusal ends the pass.
- **Retry rules.** One file is offered at a time with its relative path, size and SHA-256. The Mac
  stages it beside the destination under its own name, checks the byte count and the digest of the
  staged bytes on every upload route, and publishes with the Save As no-clobber or guarded
  replacement. Each write and publication require the same regular staging file at its original
  path inside the destination. A move, symbolic link or extra hard link stops the upload and
  clears any partial bytes. The phone hears a fixed reason, with no path. If the Mac already has the same
  bytes, it acknowledges without an upload. On a disconnect the partial file is discarded and kept
  files stay. On the next eligible connection the phone rescans: a completed file with a lost
  acknowledgment is recognized, an incomplete one starts again at byte zero with a new id.
- **When a pass starts.** First approval, the window coming to the front, an eligible reconnect
  while it is in front, or **Sync now**. A pass runs only while the phone window is shown. The page
  shows the current folder, waiting or copying state, and the skipped count.
- **Stopping.** Turning it off sends the withdrawal back on the socket that granted it, and the
  file on its way stops before its `file.end`. Cancel on the Files page or the notification aborts
  the sync file by id on that socket, with no batch (the Mac's sync entry has none), and releases
  the pass's waiter; a late acceptance or end for it sends nothing. A pass keeps the generation it
  started with: after a cancel it offers nothing more, an offer that went just before the tap is
  cancelled by id too, and a restart queued before the tap (a resume or Sync now during the pass)
  is retired. Cancel is fenced at the tap even while unrelated incoming file I/O holds the input
  worker: the generation moves and every folder-sync offer is dropped before the slower
  notification work. A file that gets no answer within its wait is retired before a queued pass
  runs, so the same file is never live twice. The wait is measured from the last progress: an
  upload that keeps advancing is never retired however long it takes, while one that stops (or an
  offer with no answer) is retired after 120 seconds, and the acknowledgement after `file.end`
  has its own 120-second bound. A resume or Sync now after it starts a new pass. The
  Mac taking the grant back, picking another folder, or the window leaving also stops it; leaving
  the window keeps the grant, so the window coming back resumes it. A replaced socket's grant is
  never reused.

The Mac side is in `mac/drop.js` with `mac/folder-sync.js`; the phone side is `FolderSync.kt`.
`shared/test/folder-sync.js` drives the real Mac receive handler.

## Multi-device

One engine and one index, and a link (`shared/drive-link.js`) to each connected computer, made when
it comes up and dropped when it goes (`createMesh` in `shared/drive-host.js`, on the hub's bus).
Phones never get one. Each link is the session's: guest or host, its own fast-files token. Our
server's requests under `/twindesk/drive/` go to the link of the host session whose token they
carry; any other token is refused.

A change adopted from one computer is sent on to the others, so two computers that each meet only
this one still end up the same. If two computers send the same new file at once, the second copy
is thrown away when it lands and asked for again later, which finds nothing to do.

## Files

| File | What |
|---|---|
| `shared/drive.js` | The engine: index, scan, merge, adopt, serve |
| `shared/drive-link.js` | One session: messages, GET and PUT, the host's request handler |
| `shared/drive-host.js` | The app's side: the switch, the folder, the adapter to the app's session (`create`), or to every computer in Multi-device (`createMesh`, `hubAdapter`) |
| `shared/ui-drive.js` | The card on File Sharing |
| `shared/test/ui-drive.js` | The shared-folder editor: the native dialog's name, exact Save, Stop and Cancel calls, and focus return |
| `shared/test/drive.js` | 2 and 3 devices: edits, deletes, conflicts, relay, tampering, Windows names |
| `shared/test/drive-link.js` | Over real HTTPS: GET, PUT, a 3 MB file, a bad token, a wrong certificate, a PUT and a GET longer than announced, transfers cut when the session ends, a guest gone before its GET starts |
| `shared/test/drive-mesh.js` | Multi-device: two computers and a phone, a change passed on, requests by token |

The index lives in the app's data folder (`drive-index.json`). Choosing a new folder starts a new
index there. The old folder's files stay where they are.

## Not yet

- **Android:** a full copy in the app's storage or a folder you pick.
- **iPhone and iPad, without an extension:** a folder in the app's Documents (visible in Files).
  It syncs while the app runs, and in the background when iOS allows it.
- **Choices per device:** send only, receive only.
