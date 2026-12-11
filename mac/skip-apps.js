// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Apps whose copies stay on this Mac (Clipboard › Skip these apps): the frontmost app's bundle
// id at the moment a copy is seen is matched against this list. The list starts empty.
'use strict';

const MAX = 100;
const MAX_ID = 255;

// A bundle id list from settings or the UI: strings only, trimmed, no blanks, no repeats.
function cleanSkipApps(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim();
    if (!id || id.length > MAX_ID || out.includes(id)) continue;
    out.push(id);
    if (out.length >= MAX) break;
  }
  return out;
}

// The exact bundle id only: no prefix or suffix match.
function isSkippedApp(list, bundleId) {
  return typeof bundleId === 'string' && bundleId !== '' && Array.isArray(list) && list.includes(bundleId);
}

module.exports = { cleanSkipApps, isSkippedApp, MAX, MAX_ID };
