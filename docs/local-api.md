# Local API

General › Local API lets your own scripts and tools on the same computer use TwinDesk: send files
to the connected device and put text on the clipboard. It's off until you switch it on, on the
Mac. It also exposes Mesh Debug when Multi-device is on.

TwinDesk Fork’s default API profile is `~/Library/Application Support/io.github.alexfoxtm.twindesk`.

## Where it is

While it's on, TwinDesk writes `local-api.json` in its own folder (the path is shown under the
switch), readable only by you:

```json
{ "url": "http://127.0.0.1:52817/v1/", "port": 52817, "key": "…48 hex characters…" }
```

Each start requests a free port and generates a new key. Read the file each time. Switching it off
removes the file and closes the port.

## Calls

Every call needs `Authorization: Bearer <key>`. Bodies are JSON (`Content-Type: application/json`).

| Call | Body | Answer |
|---|---|---|
| `GET /v1/status` | | `{"connected": true, "device": "Pixel"}` |
| `POST /v1/send` | `{"paths": ["/full/path/a.pdf", …]}` | `{"ok": true, "status": "sent"}` or `{"ok": true, "status": "queued"}`. If neither is possible, `{"ok": false, "status": "not sent"}` |
| `POST /v1/clipboard` | `{"text": "…"}` | `{"ok": true}`; it then goes to the other device by Clipboard's own rules |
| `POST /v1/task-alert/start` | `{"title": "Build"}` | `{"ok": true, "id": "…32 hex characters…"}` when a connected phone has Task alerts on |
| `POST /v1/task-alert/finish` | `{"id": "…", "ok": true}` | `{"ok": true}` when the completion was submitted to that same connection |
| `POST /v1/task-alert/cancel` | `{"id": "…"}` | `{"ok": true}`; drops a pending watch without alerting the phone |

### Multi-device layout (live)

With **Multi-device** on and **General › Local API** enabled, scripts on this computer can read and
change the shared screen grid without restarting TwinDesk or dropping active keyboard and mouse
control. Changes go through the same layout sync as the Multi-device tab (a higher `rev` wins on
every device).

| Call | Body | Answer |
|---|---|---|
| `GET /v1/layout` | | `{"rev":2,"by":"…","cells":[{"id":"…","x":0,"y":0},…],"grid":{…},"cursor":{"deviceId":true,…}}` |
| `POST /v1/layout` | `{"cells":[{"id":"…","x":0,"y":0},…],"cursor":{"deviceId":true,…}}` | the new layout (same shape as GET). `cursor` is optional; each boolean turns pointer sharing both ways for that device |

Every `id` in `cells` must already be on the layout (a device the mesh knows). Coordinates must keep
all devices in one connected piece. Unknown ids, overlapping edits from a web page, or a missing key
are refused the same way as other Local API calls.

### Pairs, sound and keyboard (live)

The switches between this computer and each other device, this computer's sound and microphone,
and where the keyboard and mouse are, for scripts that follow a USB switch or a dock. In
Multi-device every device of the mesh has its own `id`; one-to-one, the one other device's is
always `"peer"`:

| Call | Body | Answer |
|---|---|---|
| `GET /v1/pair` | | `{"peer":{"audio":{"out":true,"in":false},"cursor":{…},…}}` the pair's switches (clipboard, notifs, audio, files, cursor, terminal, apps) |
| `POST /v1/pair` | `{"id":"peer","feature":"audio","dir":"out","on":true}` or `{"id":"peer","feature":"audio","out":true,"in":false}` | the pair's switches after the change |
| `GET /v1/audio` | | `{"send":false,"receive":true,"muteLocal":false,"micSend":true,"micReceive":false,"volume":1,"peers":{"peer":{"out":false,"in":true}}}` |
| `POST /v1/audio` | any of `send`, `receive`, `muteLocal`, `micSend`, `micReceive` (booleans), `volume` (0–1), `peers` (`{"peer":{"out"?:bool,"in"?:bool}}`) | the same as GET, after the change |
| `GET /v1/kvm` | | `{"mode":"home","partner":null,"selected":"peer"}`; `mode` is `home`, `driving` (this computer's keyboard and mouse are on `partner`) or `driven` |

A switch changes as it does in the app's own tab: the selected device's through the settings, any
other device's through its own pair, and pair sync tells that computer either way. A sound switch
takes effect at once. What this computer plays its sound or a received microphone on stays Audio's
own choice.

TwinDesk also watches `multi.json` (debounced): if another program writes a **newer** `layout` there,
this app adopts it and publishes to the mesh, ignoring its own writes.

```sh
f="$HOME/Library/Application Support/io.github.alexfoxtm.twindesk/local-api.json"   # the path under the switch
url=$(jq -r .url "$f"); key=$(jq -r .key "$f")
curl -s -H "Authorization: Bearer $key" "${url}status"
curl -s -H "Authorization: Bearer $key" -H 'Content-Type: application/json' \
  -d '{"paths":["/Users/me/Desktop/report.pdf"]}' "${url}send"
```

## Terminal task alerts

On the Mac in Direct or Multi-device mode, turn on **General › Local API**.
On the phone, turn on **Notifications › Task alerts** for that computer and allow TwinDesk to post
notifications. Then put `twindesk-notify` before a command, and the phone tells you when it
finishes or fails:

```sh
twindesk-notify make                          # the label is "Terminal task"
twindesk-notify --title "Build" -- npm run build
```

General › Local API has a Copy button for the terminal command. The launcher is in TwinDesk's own
folder and runs with its bundled runtime. Add its `bin` folder to your `PATH` to type just `twindesk-notify`.
TwinDesk rewrites the launcher each time the API starts. On Mac, the bundled
`mac/scripts/twindesk-notify.js` entry point also works with Node.js.

The label can have up to 80 characters. The wrapper inherits the command’s terminal streams and propagates its exit code or signal.
Only the label and success or failure go to the phone, never the command or
its output. The address and key are read from `local-api.json` on each call.

Each phone that allowed Task alerts when the command started gets the alert if its session and permission are still current. A watch
expires after 24 hours, and the computer holds up to 32 at once. With no phone left, pending watches are
dropped. The command still runs when the API is off or the alert is refused, and the wrapper prints the
reason. Interrupting the wrapper cancels its alert. The phone decides whether to show it (at most 8 a minute).

## What it refuses

- Anything not from this computer: it listens on 127.0.0.1 only, and the `Host` must be
  `127.0.0.1:<port>` or `localhost:<port>`.
- A nonempty `Origin`, `Referer`, `Sec-Fetch-Site` or `Sec-Fetch-Mode` header.
- A missing or wrong key, a POST without a JSON content type, malformed JSON or a body over 256 KiB.
- `/v1/send` ignores relative and nonexistent paths and takes the first 1,000 valid paths. It returns
  400 if none remain. `/v1/clipboard` requires a string of at most 200,000 UTF-16 code units.
