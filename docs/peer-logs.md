# The other devices' logs

In Multi-device, every computer keeps a copy of each connected device's log in its own log folder, so
what went wrong on one computer can be read at any of them (and a report can carry them all).
`shared/peerlogs.js`, on the Mac.

## Where

Choose **Open log folder** under About or Multi-device › Logs. On this Mac, the fork keeps
each device's copy in `~/Library/Logs/AlexfoxtmTwinDesk/peers/<name>-<first 8 of its id>/`.

```
peers/Ryzen9-62896d96/TwinDesk.log   its log, as it grows (rotated to .1.log past 10 MB)
peers/Ryzen9-62896d96/crash.log      up to the first 128 KiB, requested every tenth poll
```

Polling runs every 30 seconds. The first copy of `TwinDesk.log` contains up to its last 1 MiB.
Later requests resume at the saved offset. If the reply starts at a different offset, the copy
marks the log as rotated or restarted.

## Switches

Multi-device tab › Logs, both on by default (a device you paired with already uses this computer's
mouse and keyboard):

- **Let the other devices read this computer's log** (`mesh.shareLogs`): off, a device that asks is told
  so, and its copy says "Its log isn't shared".
- **Copy the other devices' logs here** (`mesh.collectLogs`): off, nothing is asked.

## Wire

On the hub's bus, between connected devices only:

```
log.get  {req, file: 'TwinDesk.log' | 'crash.log', from: byte offset | null}
log.data {req, file, size, from, data: base64, more} | {req, error}
```

`from` is a byte offset in the current file. For `null` or an offset past the end, the sender starts
at the beginning of the last 1 MiB, or at zero for a smaller file.
A piece is at most 128 KiB. Only `TwinDesk.log` continues with the next piece when `more` is true.
Unknown file names select `TwinDesk.log`. An older app ignores `log.get` (it logs the type once) and
is asked again every 2 minutes.

## Tests

`shared/test/peerlogs.test.js`: the first copy and then only what's new, a big log in pieces (a
character cut between two pieces stays whole), a rotation, crash.log, both switches, an older app,
and a request for another file.
