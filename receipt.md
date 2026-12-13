# Receipt: updater download verification and .part ownership

- Branch: `t3/b47e51c9`
- Base: `77b8ac40` (coordinator)
- Head of the change: `e4622d32`
- Scope: fork only; no push, no install, no device, no version bump.

## What changed

`shared/selfupdate.js`:

1. **Published SHA-256.** `download()` and `_ok()` refuse a digest that is
   published but unreadable, instead of silently falling back to the size check.
2. **Only its own `.part`.** The whole updates folder was emptied before every
   download, so a failed or interrupted download deleted another download's
   `.part` and a finished file. Now only this update's own `.part` is removed;
   the finished file is replaced only by a verified rename.
3. **Write failures.** A write-stream error was an unhandled `error` event (the
   process crashed) or left a backpressured write waiting forever. The error is
   now kept and thrown, the close is awaited before unlinking, and the file on
   disk is checked before the `.part` is renamed into place.

`shared/test/selfupdate-download.js` (new): local fixtures only, no install.

## Each case before and after

| Case | Before | After |
|---|---|---|
| Matching digest keeps the file | pass | pass |
| Wrong body for the digest leaves no file, no `.part` | pass | pass |
| Published but unreadable digest (`sha256:beef`), same-size file present | **fail** (`Missing expected rejection`, exit 1) | pass |
| Interrupted stream (another `.part` and a finished file present) | **fail**: the folder was emptied (`after failure: []`) | pass: own `.part` gone, the others kept |
| Offline fetch (nothing started) | **fail**: the folder was emptied | pass: both files kept |
| Write failure (`.part` cannot be opened) | **fail**: unhandled `EISDIR` crashed the process | pass: rejects, other file kept |
| Older release than the installed build | pass | pass: not downloaded, not installed, `open()` goes to the release page |

The older-release case already holds at this base (the installed build is
carried from `ios/ForkBuild.xcconfig`, `a82d8563`/`727cb5e7`). It is the failure
the case guards: with the pre-fix `current` (`3.3.4`, no build) the same
`v3.3.4-171` release is `available=true`; with `3.3.4-172` it is `false`.

## Exits (read from the logs)

- `node --check shared/selfupdate.js`: 0
- `node shared/test/selfupdate-download.js`: 0 (`selfupdate-download: ok`)
- `node shared/test/selfupdate-started.js`: 0
- `node shared/test/updates.js`: 0
- `node shared/test/debuglocal-update.js`: 0
- `node shared/test/i18n-update-notifications.js`: 0

## Docs row

`docs/tests.md` was not edited (per the brief). The row to add there when this
merges:

| Use case | Rule | Expected, including the deny | Evidence | Type | Status |
|---|---|---|---|---|---|
| Update download | A release file is used only after its SHA-256 matches the published digest, and a failed download removes only its own `.part` | A matching file is kept; a mismatched body leaves neither file nor `.part`; a published digest that can't be read refuses even a same-size file and leaves it; an interrupted or offline download removes only its own `.part` and keeps another download's `.part` and a finished file; a failed write rejects instead of crashing; an older release is not downloaded or installed and opening it goes to the release page | `shared/test/selfupdate-download.js` | unit (node, local fixture) | existing |
