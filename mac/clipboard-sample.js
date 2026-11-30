// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const READ_TIMEOUT_MS = 3000;

function clipboardInfo(helper, timeout) {
  if (!helper?.running) return null;
  return helper.request('clipboardInfo', {}, timeout).catch(() => null);
}

// Metadata requests can get ahead of the watcher. Its next event may describe the item
// already read. A different observation (including one without usable metadata) revokes it.
function bindSample(clip, revision, info) {
  if (!Number.isInteger(info?.changeCount) || typeof info.remote !== 'boolean') return null;
  let current = true;
  const sameItem = () => current && (clip.clipboardRevision === revision ||
    (clip.watchedChangeCount === info.changeCount && clip.remote === info.remote));
  return {
    info, sameItem,
    async confirm(allowed = sameItem) {
      if (!allowed() || !sameItem()) return false;
      const now = await clipboardInfo(clip.helper);
      if (now?.changeCount !== info.changeCount || now.remote !== info.remote) current = false;
      return allowed() && sameItem();
    },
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
    const sample = bindSample(clip, revision, info);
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
  if (remaining() <= 0) return { timedOut: true };
  const sample = bindSample(clip, revision, info);
  if (!sample?.sameItem() || item.changeCount !== info.changeCount) return;
  return { sample, item };
}

module.exports = { bindSample, clipboardInfo, readSample };
