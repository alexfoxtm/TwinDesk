// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { itemView } = require('../shared/clipimage.js');
const { CLIP_TEXT_LIMIT } = require('../shared/histkeeper.js');

const MAX_PINNED = 20;
const PREVIEW = 300; // Open, Email and Call require the whole target to fit in Recent.

// Recent is newest first. Pinned items have their own quota.
function trimHistory(history, size) {
  let pinned = 0;
  let recent = 0;
  return history.filter((item) => item.pinned ? pinned++ < MAX_PINNED : recent++ < size);
}

// cfg: { historyPaused, historyToTop } (mac/store.js).
// Pause Recent: copies still go across, nothing is listed meanwhile. Move a copied item to the
// top (on): the same copy again moves up with its new time; off, it stays where it was and isn't
// listed twice. A pinned item keeps its place when copied again.
function rememberHistory(history, size, item, cfg = {}) {
  if (cfg.historyPaused) return history;
  const pinned = !item.image && history.find((h) => h.pinned && h.text === item.text);
  if (pinned) {
    return history.map((h) => (h === pinned ? { ...pinned, ...item } : h));
  }
  if (!size) return history;
  if (!item.image) {
    const old = history.find((h) => !h.image && h.text === item.text && h.dir === item.dir);
    if (old && cfg.historyToTop === false) return history;
    history = history.filter((h) => h.text !== item.text || h.dir !== item.dir);
  }
  return trimHistory([item, ...history], size);
}

function pinLimitReached(history) {
  return history.filter((h) => h.pinned).length >= MAX_PINNED;
}

// Only a row exactly at the storage limit can be a saved prefix. Shorter legacy
// rows fit, and longer rows are still live. At the limit require the original byte count.
function historyTextTruncated(item) {
  return !item.image && item.text.length === CLIP_TEXT_LIMIT && item.size !== Buffer.byteLength(item.text, 'utf8');
}

// A row keeps its local ID across pin changes and re-copies, even if its index moves.
const historyId = Symbol('clipboard history id');
let nextHistoryId = 0;

function historyItemView(item) {
  item[historyId] ??= ++nextHistoryId;
  const truncated = historyTextTruncated(item);
  const clipped = !item.image && typeof item.text === 'string' && item.text.length > PREVIEW;
  return { ...itemView(item, PREVIEW), truncated, clipped, historyId: item[historyId], pinned: !!item.pinned };
}

// Only local callers can pass an index. A control-window request always names
// the row it displayed, even if a newer clip has taken its place by delivery.
function historyCopyItem(history, target) {
  let item;
  if (Number.isSafeInteger(target)) item = history[target];
  else if (Number.isSafeInteger(target?.id)) item = history.find((h) => h?.[historyId] === target.id);
  if (!item) return;
  if (item.image) return item.png ? item : undefined;
  if (typeof item.text === 'string' && !historyTextTruncated(item)) return item;
}

// Open / Email / Call comes only from the control window, so it names one row by its local ID and
// nothing else: never an index, a picture, a saved prefix or a URL the page supplies. Two rows with
// that ID are ambiguous and stay inert.
function historyOpenItem(history, target) {
  if (!target || typeof target !== 'object' || !Number.isSafeInteger(target.id)) return;
  const matches = (history || []).filter((h) => h?.[historyId] === target.id);
  if (matches.length !== 1) return;
  const item = matches[0];
  if (item.image || typeof item.text !== 'string' || item.text.length > PREVIEW || historyTextTruncated(item)) return;
  return item;
}

function pinHistoryItem(history, request) {
  if (!request || !Number.isSafeInteger(request.id) || typeof request.pinned !== 'boolean') return history;
  const { id, pinned } = request;
  const item = history.find((h) => h[historyId] === id);
  if (!item || !!item.pinned === pinned || (pinned && pinLimitReached(history))) return history;
  return history.flatMap((h) => {
    if (h === item) return [{ ...h, pinned }];
    if (pinned && !item.image && h.text === item.text) return [];
    return [h];
  });
}

// Take one row out of Recent, named by its local ID. A request that names no row leaves it alone.
function removeHistoryItem(history, request) {
  if (!request || !Number.isSafeInteger(request.id)) return history;
  const kept = history.filter((h) => h[historyId] !== request.id);
  return kept.length === history.length ? history : kept;
}

function restoreHistory(current, merged, size) {
  const pinnedText = new Set(current.filter((h) => h.pinned && !h.image).map((h) => h.text));
  return trimHistory(merged.filter((h) => h.pinned || !pinnedText.has(h.text)), size);
}

// Clear drops unpinned rows and keeps every pinned row, in the same order.
function clearUnpinned(history) {
  return history.filter((item) => item.pinned);
}

module.exports = { trimHistory, rememberHistory, historyTextTruncated, historyItemView, historyCopyItem, historyOpenItem, pinHistoryItem, removeHistoryItem, pinLimitReached, restoreHistory, clearUnpinned };
