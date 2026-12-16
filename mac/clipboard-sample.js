// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const READ_TIMEOUT_MS = 3000;

function clipboardInfo(helper, timeout) {
  if (!helper?.running) return null;
  return helper.request('clipboardInfo', {}, timeout).catch(() => null);
}

// Metadata requests can get ahead of the watcher. Its next event may describe the item
// already read. A different observation (including one without usable metadata) revokes it.
function bindSample(clip, revision, info, remaining, refused) {
  if (!Number.isInteger(info?.changeCount) || typeof info.remote !== 'boolean') return null;
  let current = true;
  const watcherMarksPrivate = () => clip.watchedConcealedChangeCount === info.changeCount;
  let concealed = watcherMarksPrivate() ? true : info.concealed;
  const sameItem = () => current && (clip.clipboardRevision === revision ||
    (clip.watchedChangeCount === info.changeCount && clip.remote === info.remote));
  async function confirm(allowed = sameItem, budget) {
    if (!allowed() || !sameItem()) return false;
    const timeout = budget?.();
    if (timeout <= 0) return false;
    const now = await clipboardInfo(clip.helper, timeout);
    // The skip list can be saved while this reply is in flight: check it again before admitting.
    if (refused && refused(now?.changeCount ?? info.changeCount)) return false;
    if (budget?.() <= 0 || now?.changeCount !== info.changeCount || now.remote !== info.remote) current = false;
    // Once a helper reply marks this generation private, a later reply cannot clear it.
    else if (concealed !== true) concealed = now.concealed;
    return allowed() && sameItem();
  }
  return {
    info, sameItem, confirm,
    get concealed() {
      // The watcher can classify this same sampled generation during an active read.
      if (watcherMarksPrivate()) concealed = true;
      return concealed;
    },
    confirmStart: () => confirm(sameItem, remaining),
  };
}

async function readSample(clip, why, allowed, options) {
  // libuv's Darwin hrtime and the helper's CLOCK_MONOTONIC_RAW share a clock.
  const deadline = process.hrtime.bigint() + BigInt(READ_TIMEOUT_MS) * 1000000n;
  const remaining = () => Number(deadline - process.hrtime.bigint()) / 1e6;
  if (!clip.remote) {
    const revision = clip.clipboardRevision;
    const info = await clipboardInfo(clip.helper, remaining());
    if (!allowed()) return;
    if (options.refused && options.refused(info?.changeCount)) return;
    const sample = bindSample(clip, revision, info, undefined, options.refused);
    if (!sample?.sameItem()) return;
    if (!info.remote) return { sample };
  }

  // Only an explicit switch or request may fetch a Handoff copy. Keep one deadline for
  // discovery, native materialization (including its retry), and the final metadata check.
  if (why === 'instant' || !clip.helper?.running) return;
  if (remaining() <= 0) return { timedOut: true };
  const item = await clip.helper.request('clipboardText', {
    ...options, deadlineNs: String(deadline),
  }, remaining()).catch(() => null);
  if (!allowed()) return;
  if (!item || remaining() <= 0) return { timedOut: true };
  if (item.changed) return;
  const revision = clip.clipboardRevision;
  const info = await clipboardInfo(clip.helper, remaining());
  if (!allowed()) return;
  if (options.refused && options.refused(info?.changeCount)) return;
  if (remaining() <= 0) return { timedOut: true };
  const sample = bindSample(clip, revision, info, remaining, options.refused);
  if (!sample?.sameItem() || item.changeCount !== info.changeCount) return;
  return { sample, item };
}

// Electron's clipboard read has plain text and PNG pictures. The helper reads the same item's
// other forms too: RTF or HTML as text (pasteboardPlainText), TIFF or HEIC as a PNG. Only asked
// when the cheap read found neither, so an ordinary copy pays nothing. Null when the helper
// isn't there or the item changed; an older helper's reply without text or png keeps the old
// behaviour.
async function readFormats(clip, info, allowed, { picture = false, maxTextBytes } = {}) {
  if (!clip.helper?.running || !Number.isInteger(info?.changeCount)) return null;
  const args = { picture: picture === true, checkFiles: false };
  if (Number.isFinite(maxTextBytes)) args.maxTextBytes = maxTextBytes;
  const item = await clip.helper.request('clipboardText', args).catch(() => null);
  if (!allowed() || !item || item.changed || item.changeCount !== info.changeCount) return null;
  return item;
}

module.exports = { bindSample, clipboardInfo, readSample, readFormats };
