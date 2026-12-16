# Capabilities: what a pair of devices can do

Two TwinDesk devices can differ in what they can do: a different version, a different kind of device
(a computer, an Android phone, an iPhone, a browser), a different OS, or a setting or permission that
one side doesn't have. This page lists every capability the apps tell each other today, where each
one is sent, and what it switches on.

**The rule:** a page, a switch or a button is offered only when both devices can do it. When one
side can't, the app says which side and what would enable it (update it, grant a permission, turn on
wireless debugging), instead of offering something that won't work.

This page goes with the wire protocol in [protocol.md](protocol.md). New capabilities are added here
in the same change that adds them to the code.

Mac Direct recognizes `apps.profiles` in `phone.info` for a separate, pairing-scoped Android
inventory. Android keeps the capability off until [profile windows](profile-windows.md) pass
native acceptance. Mac profile launches are also disabled. The existing Apps grid uses the personal inventory.

## Versions

| What | Where | Value now |
|---|---|---|
| Protocol version | `PROTOCOL_VERSION` in `shared/protocol.js`, sent as `v` in `hello`, `welcome` and beacons | `1` |
| App version | `app.v` in `dev.state` (`shared/appinfo.js`), and `app` in `phone.info` | the app's version, e.g. `3.1.0` |

The protocol version changes only for a change an older app can't ignore. Everything else is
added as a new field or a new message, which an app that doesn't know it ignores. So new features
are found by capability, not by comparing version numbers. The app version is for people:
Overview shows the other side's version, in red when it's older.

## Session capabilities (hello and welcome)

The device that dials sends `hello`, and the one that answers sends `welcome`. Each new
capability is a field in one or both. A missing field means "can't", so an older app gets the
old behaviour.

| Field | Sent in | Meaning | Falls back to |
|---|---|---|---|
| `es: 1` | Embedded iOS hello and Mac welcome | Receive Mac screen video in Direct or Mesh. The current paired iOS identity and witnessed socket are required. Android keeps its separate `em` capability | No embedded iOS viewer. Update the Mac to enable it |
| `esi: 1` | Embedded iOS hello and Mac welcome with `es: 1` | The viewer can use the Mac's existing live screen input grant and offered displays | View-only video if either peer omits the field |
| `fx: 1` / `fx: token` | hello / welcome | Fast files: file bytes over HTTPS on the session's port | `file.chunk` on the session |
| `fx2: 1` | hello and welcome | fx2: the file engine in its own process, parallel ranges | fx, then `file.chunk` |
| `fxPlain: 1` | hello and welcome | Unencrypted file bytes allowed on the local network (Files › Encrypt file transfers off on both) | encrypted fx2 |
| `il: {…}` | hello and welcome | tdv2: the encrypted UDP input lane, with its port | tdv1 (input on the session) |
| `rc: 1` | hello / welcome (and the beacon) | A paired phone may return to its session without taking it over | plain hello (takes the session) |
| `resume: key` | welcome, then hello | The session may move to another path (Bluetooth to Wi-Fi, the cable) without ending | a new session |
| `tail: [addresses]` | welcome | This computer's Tailscale addresses, for reaching it away from home (#161) | local discovery only |
| `takeover: true` | hello | Take the session from the device that holds it | refused while busy |
| `pb: 1` | Android hello, Mac welcome | This build can back up new camera photos from a paired Android phone into a folder on that Mac | no photo backup |
| `folderSync: 1` | Android hello, Direct Mac welcome | This build can copy one chosen phone folder into one folder on that Mac | no folder sync |

`folderSync: 1` is negotiated between Android and the direct Mac app; a missing field leaves
ordinary transfers exactly as they are. It is not a permission by itself. The Mac must also have a
destination folder and must have turned receiving on for that exact pairing and the selection the
phone announced (another folder there asks the Mac again), and the person on the phone picks one
readable folder. The Galaxy announces `folder.sync {sel, on}` with an opaque
selection id, and the Mac answers `folder.sync {sel, on, grant}` only on the socket that announced
it. A route change, Stop, Forget, grant loss, folder change or a late message from the replaced
socket grants nothing. Files then come as `file.offer drop: 'folder-sync'` with that grant, the
relative path, the size and the source SHA-256. Identical bytes already at the destination are
answered `file.done ok` with no upload. See [drive.md](drive.md).

`pb: 1` is negotiated between Android and the direct Mac app. A missing flag leaves backup off.
The Android phone must be running Android 11 or later. Both sides must turn backup on for that
pair. Backup starts at the first full second after the later opt-in, since Android reports the
time a photo was added in whole seconds. Android also requires access to all photos and photo locations, because the copy retains
the original metadata. Bluetooth, a replaced socket, or withdrawn permission stops work.
Backup does not use the regular Send allowance or outbox.

The Mac requests an inventory with `backup.sync`, then asks for a single matching item with
`backup.take`. `backup.accept`, `backup.chunk`, and `backup.end` echo the request, item revision,
and batch. Chunks carry at most 32 KiB of file bytes. The Mac returns `backup.done` after it
verifies the size and SHA-256, saves the file without replacing another file, and records the
receipt. `backup.have` reports a revision already archived. A transfer failure returns
`backup.refuse`; cancellation uses `backup.stop`. Neither receipt reveals the Mac folder.
An incomplete file is discarded on restart; a verified file that was already saved is kept.
See `shared/test/photobackup.js` for the local storage and connection tests.

Older paired Windows and Linux computers keep their peer OS values and negotiate the capabilities
they advertise. On Android, General and search offer Biometric unlock when the connected computer
advertises it or the phone has a saved opt-in. On iPhone and iPad, the same condition makes Unlock
available in General's module list and in Arrange. Search opens the Unlock page when its module is
on. A saved opt-in keeps the setting available offline and in phone-to-phone mode so the owner can
turn it off. While a phone holds the session, the bar's saved slots go to pages it can do: Unlock
takes no slot there and stays under More. Search opens Unlock whether the phone bar draws it as a
tab or pushes it over the open tab.

## Clipboard policy

`clip.policy` says what a device wants from the other side's clipboard: `accept`, `images`, and
`queue: true` when it understands `clip.queue {items: [{text, at}]}`, the copies made while it was
away (shared/clipqueue.js). Without `queue` nothing is queued for it.

On the Mac, Clipboard › Skip these apps (`settings.clipboard.skipApps`, bundle ids) drops a local
copy before it is kept in Recent or sent, in Direct and Multi-device mode. The list starts empty.
Password-manager items marked concealed stay dropped by Skip passwords as before.

## Features in dev.state

Each side lists the features that need TwinDesk on both sides in `dev.state` as `app.f`
(`shared/appinfo.js`). When the other side lacks one this side has, the app says so once per
session, naming the feature.

| Id | Feature |
|---|---|
| `lane` | Faster mouse and keyboard (tdv2) |
| `fastFiles` | Faster file transfers (fx2) |
| `h265` | H.265 screen sharing |
| `chats` | Chat apps in Messages |

A device that sends no `app` at all is older than 2.5, and the app can't tell which features it
lacks, so it shows only that it's older.

## Lighter Overview controls (dev.state)

| Field | Sent in | Meaning | An app without it |
|---|---|---|---|
| `battery`, `charging` | `dev.state` (a computer's) | A laptop's battery on the other device's Overview | no battery shown |
| `asks: 1` | `dev.state` | The sender supports requesting fresh controls. A Mac with a window visibility callback advertises this even while hidden. | The receiver keeps its minute polling as before |
| `ask: true` | `dev.state` | Request a fresh report now. For Overview, the Mac asks while its window is visible and not minimized, only for the selected device in Mesh. | No refresh requested by this report |

On Android, the computer card and visible Ring, Bluetooth and Do not disturb shortcuts share
one request when they come into view or regain focus, then one per minute. This requires a
resumed, focused Overview and a computer that advertised `asks: 1` with a nonempty `can` list
and at least one changing value (ring, volume, Bluetooth, Do not disturb or battery).
The request repeats the complete phone report last sent on that authenticated route. After a Bluetooth or Wi-Fi handoff
the phone publishes on the new socket first. A new session waits for its own computer report.

Hiding the controls stops new Overview requests. Startup retries and media volume requests are
independent. The Mac still polls once a minute for up to 150 seconds after the last request
on that route. A replacement session inherits neither that demand nor a cached or pending reply.
Direct accepts reports and commands on the current primary or its live fallback, even while
the primary is closing. During that gap, the Mac waits for the same fallback to become primary
before reading and sending a fresh reply. A different resume or Stop cancels the reply.
Mesh checks the arrival against the device's session, so a host socket can receive while the guest link sends.
A change of outbound socket retires cached replies and pending work even without a new welcome.

## Low laptop battery (ping and pong)

A receiving device opts in per paired Mac in Notifications; the decision and the notification are
the receiving device's. The Mac only samples and attaches the sample.

| Field | Sent in | Meaning | An app without it |
|---|---|---|---|
| `laptopPowerV: 1` | numeric `ping` (Mac) | This Mac has an internal battery and can report it | Nothing is offered, and the ping is unchanged |
| `laptopWatch {v: 1, on, epoch}` | matching numeric `pong` (phone) | Opt in (`on: true`, a fresh UUID `epoch`) or withdraw (`on: false`, or the field missing) | An older Mac ignores it, and the ping is unchanged |
| `laptopPower {v, epoch, seq, atMs, level, source, charging, discharging}` | numeric `ping` (Mac) | One fresh, unambiguous internal-battery sample, on a ping that was due anyway | An older phone ignores it |

The alert fires once at 20% or below on battery while discharging, and re-arms only at 25% or above,
including on AC. It needs a fresh, strict sample: one internal battery line and a consistent source,
never a UPS or a peripheral. A stale, contradictory or pre-watch reading is dropped, and each
watching route is judged on its own watch. A phone that is suspended, or a quiet link, can delay it;
the Mac never promises delivery.

In Mesh only the selected device's route carries the Mac's primary heartbeat, so an unselected
phone may get no offer at all while another device is selected or the link is busy. It can still
withdraw or revoke its own consent, and the Mac adds no ping, timer or wakeup to reach it.

## Features that say hello on their own

Some features don't wait for hello and welcome. They send their own first message once switched on,
and start only when the other side answers.

| Message | Feature | An app without it |
|---|---|---|
| `drive.hello {v: 1}` | TwinDesk Drive or Shared folders ([drive.md](drive.md)), both sides switched on | ignores it, so Drive never starts |
| `drive.folders {list}` (after `drive.hello`) | Shared folders, each with its own devices ([drive.md](drive.md)) | an older app never sends it and is never sent a folder's `f` messages; only the main folder syncs with it |
| `audio.outs {outs, route, lat}` (receiver to sender, while the sender's sound plays there) | Audio › the mixer: the receiver's speakers, the route it keeps for that sender and the delay heard (`shared/sound-route.js`) | an older receiver never sends it: the sender's mixer shows that computer with no speakers to pick, and its sound plays on its default speaker, as before |
| `audio.route {outs?, sync?}` (sender to receiver) | Audio › the mixer: the sender's pick of the receiver's speakers, and Keep speakers in sync (ms) | an older receiver ignores it |
| `mesh.ask` (phone to computer) | The mesh's computers, read only, on the phone's Overview › Computers (`shared/mesh-view.js`, `MeshMgr.kt`, `MeshMgr.swift`): `mesh.view {me, devices}` back | an older computer ignores it, so the phone shows no Computers card; an older phone's `mesh.do` gets `mesh.done {ok: false, why: off}` |
| `unlock.hi {key}` (phone or computer to a Full KVM computer, at every welcome) | Biometric unlock of a compatible older peer: the key it holds there. The computer answers `unlock.state {on, set, locked, name, key?, off?}`; then `unlock.want` / `unlock.ask` / `unlock.sign` / `unlock.no` / `unlock.done` / `unlock.end`, and Add device's `unlock.enroll` / `unlock.key` / `unlock.saved`, `unlock.forget` | an older computer ignores it: no Unlock on the device; an older device never sends it, so the Full KVM tab can't add it |
| `mesh.dev {…, batt: {level, charging}}` (pool, computer to computer) | A laptop's battery on the phone's Overview › Computers (`mesh.view`'s devices get `battery`, `charging`); read at most every two minutes on the Mac, never again on a computer without one | an older computer never sends it: no battery shown for it; an older phone ignores the fields |
| `mgr.dev {mgr, pro, can, grants, asks, locked, wakes}` (pool), `mgr.offer {perm, on}`, `mgr.cmd {rid, do}` / `mgr.res` (direct, manager to computer) | Mesh managers (`shared/mesh-mgr.js`): a TwinDesk Professional computer or a Mac picks computers, each accepts Power and, on TwinDesk Professional, Biometric unlock on its own screen; commands only on the manager's own session | an older computer ignores them: it can't be added, and the manager shows it as not available |
| `pad.state {n, b, lx, ly, rx, ry, lt, rt}`, `pad.off` (computer to the computer picked) | Controller sharing (Camera and controllers, `shared/pad-share.js`); also on the input lane as `PAD` (type 5) when it's up, the newest `n` wins | an older computer ignores them, so it's never picked as playing; an older lane drops type 5 and the session's copy still comes |
| `pad.offer {pads}` (sharer to the computers it picked) | Controller sharing: the controllers shared with this computer, so the receiver picks the one that plays (only one at a time) | an older receiver ignores it and takes the first that plays, as before |
| `task.alert.policy {on}` (phone to computer), `task.alert {id, title, ok}` (computer to phone) | Task alerts (`shared/task-alerts.js`, #378): a command run through `twindesk-notify` ended | an older phone never sends the policy, so it's never sent an alert |
| `phone.info caps: ['capture']` (iPhone) | Take a photo and Scan document from an iPhone (`shared/phonephoto.js`, `Capture.swift`, #382) | an older iPhone app isn't offered either; an Android phone always is |
| `phone.info display` (phone to its computer), `layout.displays` phones (computer to computer) | A phone or tablet at its real size and way round on the monitor map (#375) | an older phone keeps the default phone shape |
| layout `whole: [ids]` | Use the whole edge (Multi-device › Layout, #376), followed by every computer | an older computer keeps one-to-one crossing |
| `tether.state {can: true}` (phone to computer, as its session starts) | Internet over USB (`shared/tether.js`, `Tether.kt`) | an older phone never sends it, so the computer shows no Internet over USB card and never sends `tether`; an older computer ignores it |
| `phonenet.state {can: true}` (phone to computer, as its session starts) | The phone's internet on the computer (`shared/phonenet.js`, `PhoneNet.kt`, #361) | an older phone never sends it, so the computer shows no Phone's internet card and never sends `phonenet`; an older computer ignores it. |
| `drop.hi {ids, gone, since?}` (either way, as a link comes up) | Drop (`shared/drop.js`, `Drop.kt`, `Drop.swift`): each side lists the messages it has; the other sends what's missing (`drop.msgs`), then new ones as `drop.msg` and deletions as `drop.del` | an older app ignores it, so no Drop messages go to or come from it |
| `drop.who` (phone to computer; the computer answers `{members}`) | Drop's To picker on a phone: the devices in the conversation, the computer first | an older computer never answers: the phone offers Everyone only |
| `phone.screens {phones: [{id, name}]}` (pool, computer to computer) | An Android phone's screen from any computer of the mesh (`shared/android-relay.js`, #363): the computer the phone is connected to lists the phones it serves; the others open them through `ios.screen.want` and `ios.input` (`shared/phone-relay.js`) as for an iPhone on a cable. In this fork only on the local network or the phone's cable: a phone on the Mac's embedded route, Tailscale or Bluetooth isn't listed, and a computer on Tailscale or Bluetooth is neither told nor served | an older computer never sends it, so its phones show only on it; an older computer ignores the list |
| `phone.dbg.grant`, `phone.dbg` / `phone.dbg.res` (paired computer and phone), `dbg.phone.req` / `dbg.phone.res` (mesh) | Android app diagnostic log listing and bounded reads through its current paired computer (`shared/phone-debug.js`, #363) | The current paired macOS owner needs verified on-link Wi-Fi or Ethernet. A relayed read also requires a macOS requester and a verified LAN link to the owner. Older clients keep their other session features |
| `kvm.take {portal: {target, offset}}` (with `side` and `offset` too) | Cursor portals (`shared/cursor-portals.js`): the Mac places the pointer on the portal's range and arms the way back there (`portalCapabilities` 3 in its helper) | an app without portals places the pointer by `side` and `offset`, as an ordinary crossing |

## Screen sharing to a phone (offer and screen.state fields)

Each is switched on by a field the computer sends; the messages themselves are described in
`shared/protocol.js`.

| Field | Sent in | Meaning | An app without it |
|---|---|---|---|
| `detail {baseline, fps, sizes}` | `rtc2.offer` (Mac) | The sizes this screen share can be sent at. The phone pinches to zoom and asks for one with `rtc.detail {session, height}`, which counts only from the socket the share was offered on (#286) | no `detail`: the phone keeps one size and has no pinch or three-finger pan; an older phone never sends `rtc.detail` |
| `input: true\|false` | `screen.state` | Whether this computer applies the share's input now; the phone shows its touchpad ring only while true (#288) | no ring |
| `extendFill: true` | `screen.state` (Mac only) | Extend's display takes the viewer's pane shape and a new shape is applied to the same display in place ([screen-mesh.md](screen-mesh.md#extend-on-a-phone-or-tablet-mac-slot-0)). The viewer may send its pane while sharing in Extend (rotation, fold, Split View) | the viewer holds its size during a fold while sharing |
| `spaces`, `desktops`, `spaceHold` | `screen.state` (Mac only) | Previous/next desktop on the display being shown, the catalog of its displays and desktops, and why remote control is paused (Mission Control open, accessibility unreadable). In Multi-device each device's message is for the display it is shown (#264) | no Dock; the bar keeps Mirror, Extend and the display list. The Dock shows no pictures: `screen.preview.want` and `screen.preview` are gone, so an older phone's sheet says Not previewed yet |
| `multi: true` | `screen.policy` (viewer to sharer) | This viewer takes extra streams: a second screen of the same computer comes as stream `ch` 1 to 3 (`shared/screen-ch.js`), its messages tagged `ch`; stream 0 never carries `ch` | a second screen replaces the first, as before |
| `place` | `screen.state` | The viewer's display id the picture fills (Share screen map); several on one monitor share it in a grid (`shared/screen-place.js`) | the window opens where it always did |
| `pointer: {x, y}` | `screen.state` (Mac only) | The Mac's pointer over the picture, normalized to the display this viewer is shown (0..1 inside it); `null` hides it, and a message with only `pointer` changes no state. The viewer draws it at that place in the drawn picture (`shared/viewer-pointer.js`). Sent 20 times a second at most, and only when it moved | no overlay |
| `full: true` | `screen.policy` (viewer to sharer) | This viewer's picture fills the screen, so the Mac sends it the pointer overlay | no pointer is sent |
| `dockApps: 1` | `screen.policy` (viewer to sharer), `screen.state` (Mac) | This Galaxy viewer has an Apps row, so the Mac may list real apps from that viewer's Deck and switch one (`screen.apps`, `screen.app.activate`; [protocol.md](protocol.md#the-viewers-apps-row)). The Mac echoes it on `screen.state` only for that Android viewer, and only while the same facts that admit a request still hold: the selected authenticated Android viewer on the primary socket of the current transport tenure with its pairing lifetime, an opt-in accepted on that socket, the Deck surface bound, sharing and remote on (Remote off refuses even while the global share runs), input with its mapping, no hold or lock, the helper and its permissions, embedded media ready, and the live capture and view generation. A transport move needs a fresh opt-in. A same-tenure refresh keeps a held snapshot; a withdrawal, or a reoffer after one, retires it, and a later opt-in does not revive it. An iPhone's embedded screen accepts no Apps exchange | no Apps row, and the Mac sends nothing for it |

## Phone capabilities

| Message | Field | Values | Used for |
|---|---|---|---|
| `phone.info` (phone to computer) | `caps` | `mirror.native`: the phone can share its own screen without wireless debugging | the Screen page offers mirroring in Limited mode |
| `phone.info` (Android phone to computer) | `plugged?` | `true` or `false`: on a charger, even when Android reports NOT_CHARGING. An iPhone does not send it | The charging limit alert (`shared/battery-alerts.js`). A missing or non-boolean value uses `charging === true`, as does a computer that already alerts on the limit and does not know this field. A computer from before the limit alert does not alert |
| `phone.info` (Android phone to computer) | `chargeLimit?` | The saved charging limit, `1`–`100`; `0` is off. An iPhone does not send it | The charging limit alert. A missing or `0` limit, or any value outside `1`–`100`, never alerts. A computer from before the limit alert does not alert |
| `phone.info` (TV to computer) | `caps` | `tv`: TwinDesk TV (`android-tv/`), a phone on the wire that takes only the screen, the sound, files and the cursor and keyboard | the computer shows it as a TV, with only those pages (below) |
| `beacon` (TV) | `tv: 1` | the same, before it connects | a TV icon in the computers' lists |
| `beacon` (TV) | `ap: 1`, `phost` | the TV hosts phones (Connect with Android, `android-tv/.../Phones.kt`) | phones list it, as a TV |
| `peer.info` (TV to phone) | `caps: ['tv', 'trackpad']` | a TV: no clipboard, notifications, screen or files yet | the phone shows only Overview, Connection and Remote (its trackpad) |
| `tv.move {dx, dy}`, `tv.click {long}`, `tv.scroll {dx, dy}`, `tv.key {k}` (phone to TV) | | the trackpad, in dp on the phone; `k` is back, home, recents, up, down, left, right or ok | the TV moves its pointer and taps where it is (InputService) |
| `tv.state {input}` (TV to phone) | | whether TwinDesk TV is on in the TV's Accessibility | the phone says how to switch it on |
| `peer.info` (phone to phone) | `caps` | `clip`, `notifs`, `files`, `screen`, `photos`, `sound`, and `messages` and `fs` only while that permission is granted | the pages a phone shows for the other phone |

Richer notifications and messages (3.2.1). Each is a field an older app ignores:

| Message | Field | Meaning | An app without it |
|---|---|---|---|
| `notif.policy` (computer to phone) | `rich: true` | This computer shows pictures and live progress (Pop-ups: TwinDesk, one-to-one and Multi-device), so the phone may send them. Pop-ups: System sends `rich: false` | the phone sends neither, and skips ongoing progress notifications as before |
| `notif` (phone to computer) | `live: {v, max, ind?, done?}` | A progress bar or timer, updated in place (at most once a second, always when done) | shown once as plain text |
| `notif` (phone to computer) | `user: 'own' \| 'other'` | Who on the phone posted it: its own Android user, or another user, such as a work profile, a clone or a second full user. No switch: it only says an already forwarded notification is not from the phone's own user | the computer has no proof of the launch user and refuses the click, so nothing opens and one sentence says to open it on the phone. An own click is launched with `am start --user N`, the user the key names and the computer just read; a window is reused only for the same phone and user. The key alone never authorizes: an old computer ignores the field and still opens the personal copy (the legacy effect) |
| `notif` | `pic`, `avatar` | A notification's picture (a JPEG data URL up to 480 px) and the person's or chat's picture (72 px) | not shown |
| `notif` | `sounded: true` | It made a sound the person could hear on the phone (a channel with a sound, a fresh alert, ringer on and the notification stream not muted), so while Calls › Pause is on the computer pauses what plays here for the sound (1.5 seconds after the last one), and the Mac also holds it quiet while it is shown: a system toast until it closes or its 60 second cleanup fires, whichever is first, and a TwinDesk pop-up until that window closes, with a pop-up left open (including Reply) holding with no time limit (`shared/callpause.js`) | media is not paused, as before |
| `chat.conv` | `avatar` | The chat's picture in Messages | a letter |
| `sms.threads` | `photo` per thread | The contact's photo, for a thread with one other person | a letter |
| `media.albums` (ask and answer) | `albums: [{id, name, n, cover}]` | Photos' album sidebar | no sidebar, the whole library as before |
| `media.list` | `album` | Only one album's items | the whole library |
| `hub.policy` (Mac Direct to Android) | `photoMove: true` | A staged Mac Direct hub can offer Photo Move. The Mac app omits the field while Android lacks Trash consent tied to a verified original version | ordinary Photos actions only |
| `hub.state` (Android to Mac Direct) | `media.move: true` | Reserved for the staged Move flow. Android omits the field and ignores the Mac's `photoMove` request while Move is disabled | no Move control |
| `hub.state` (phone to computer) | `media.backup: true` | The phone answers `media.index`, `media.has` and `media.backup` (Photo backup, `shared/photo-backup.js`) | Photos › settings says to update the phone app; nothing is asked |
| `hub.policy` (computer to phone) | `backup: true` | Photo backup is on with albums picked: the phone watches its library and sends `media.changed` (once things settle, 10 s) | the phone watches nothing |
| `hub.state` (Android phone to computer) | `messages.readState: true` | The phone holds Android's default texting-app role and grants the read-messages permission, so it may write its message store: the computer offers Archive, Mark read, Mark unread and Mark all read, which ask with `sms.readstate` | no field, not `true`, or no read permission: the page hides those actions and the computer sends no `sms.readstate`. The phone checks the role again at the write |
| `media.index` (ask and answer) | `{album, before, n, videos}` / `{items: [{key, id, name, at, size, video}], more, next}` | One album's items, light; `key` stays the same across sessions | not sent: the phone didn't say `media.backup` |
| `media.has` (ask and answer) | `keys` | Which backed-up items are still in the library (Remove here what's removed on the phone) | nothing is removed here |
| `media.backup` | `{id, batch}`; answer `{batch, ok: false, gone}` when it can't be read | One file as `file.offer` drop `backup` of that batch: accepted only for a batch the computer asked for, into the album's folder, without a window, Recent or notifications | not sent |
| `media.saveAs` (computer to phone) | `{id, batch}`; answer `{batch, ok: false}` when it can't be read | One original photo as `file.offer` drop `photo-save-as` of that batch, saved where the computer's Save As dialog points. Only for a photo the requesting route listed, only on the route and session it was asked on, and only while Photos stays on and the photo stays in the library. The phone ends it 130 s after the request, just after the Mac's 120 s | not sent: the viewer's Save As… stays hidden |

### Taking a notification back

`notif.gone {id}` says that notification left where it was posted: swiped, opened, answered, or
taken back by its app. It carries no content. An older app ignores it and keeps the row.

- A phone sends it to every computer that was sent that id and is still connected in the same
  saved pairing, and to no other. The record is bounded (80 ids, 8 computers each); a Forget, a
  re-pair and a disconnect clear it, and nothing goes to a computer whose notifications are off.
- A computer sends it to the devices that accepted that id, once the Mac's helper reports that
  the record is no longer in Notification Center. The helper reports only a record it already
  reported and that is now absent: an unread record is always newer than the last id it read, so
  it is never mistaken for a removed one, and a record removed before it was read was never sent,
  so there is nothing to take back. If macOS keeps a cleared record in the database, nothing is
  reported. Its ledger is bounded at 200 ids and reset when the watch stops.

A phone that sends no `caps` is older. For phone to phone, an older Android phone is taken to have
all of them, and an older iPhone has no `messages`, `fs` or `sound`.

Local only, no capability needed (the other side never knows): Notifications › Look (Card or
Capsule, both count as Pop-ups: TwinDesk for `rich`, #355); Keyboard › Modifier keys (`keys.modMap`,
applied by the computer that receives the keys, just before injection, `shared/modmap.js`).

## Link capabilities

| Message | Fields | Used for |
|---|---|---|
| `net.caps` | `host`, `join`, `hotspot`, `band5` | Which side can host a Wi-Fi Direct group or a hotspot, and whether it joins 5 GHz, when a Bluetooth session needs more bandwidth (`shared/netlink.js`) |
| `net.need` | `why: 'fallback'` | Network fallback (General, off by default): the network dropped, keep a link up for the session until released. Any `why` is a reason to host, so an older phone hosts it too |
| `net.lan` (phone to computer) | none | The phone's own Wi-Fi is back while it hosts a fallback link: the computer releases it and the session moves onto the network again. An older phone never sends it: the link stays until the session ends or Back to Bluetooth |
| `deck.state` (ask) | `obs: true` | An OBS tile's editor wants OBS Studio's scenes and sources; the answer's `state.obs` is `{on, record, paused, stream, vcam, scene, scenes, inputs}` or `{on: false, why}`. Sent without the ask only when a tile uses OBS. A computer without OBS tiles ignores it |
| `deck.layout` | `can`, `caps` | Which Deck actions this computer can run, so the phone's tile editor offers only those |

## Per-device pages

Pages are chosen by the kind of device in session (`shared/ui-kinds.js`): `computer`, `android`,
`ios` or `tv`, plus TwinDesk Web's own pages. A TV (`caps: ['tv']` in `phone.info`) gets its own
Overview, and of the pages without a `for` only `TV_PAGES`: Share screen, Audio, File Sharing,
Cursor, Keyboard and this computer's own settings. A page lists the kinds it's for: Calls, Messages and Mount are
`for: ['android']`, because iOS gives no app its calls or texts and Mount goes through adb. On top of that, each page can hide itself when its
feature can't run (a permission, the OS, wireless debugging).

## Two-way switches

`pair.sync` keeps the switches that belong to the pair (Clipboard, Notifications, Sound and the
rest, each way on its own) the same on both devices. A switch for a feature the other side can't do
should show dimmed with the reason, not as on (see What's still to do).

## Adding a capability

1. Add the field or the id to the right table here, with what it means and what it falls back to.
2. Send it from every app that has the feature: Mac (`mac/`, `shared/`), Android
   (Kotlin) and iPhone (Swift), and TwinDesk Web where it applies.
3. Gate the page, switch or button on both sides having it, and say what's missing when one doesn't.
4. Keep the old path working for an app that doesn't send it.
5. Add a test with an older peer (no field) and a newer one.

## What's still to do

The pieces above grew one feature at a time, so they're in several places. The next step is one
capability list per device, sent once in `welcome` and `hello` (`caps: [...]`), from which every page,
switch and button decides whether to show. The fields above stay for older apps.
